import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { getMultipartBoundary } from '@mjackson/multipart-parser';
import { getFileContents, getSuggestions, searchCode } from '../dist/api.js';
import { batchResponse, fileResponse, fileSpec } from './fixtures/responses.mjs';

const fileArgs = ['android', 'platform/superproject', 'main', 'example.txt'];
const mixedSuggestions = JSON.parse(readFileSync(new URL('./fixtures/upstream/mixed-suggestions.json', import.meta.url), 'utf8'));

test('file suggestions with empty symbol metadata remain valid', async t => {
  t.mock.method(globalThis, 'fetch', async () => batchResponse(mixedSuggestions));
  const result = await getSuggestions('performLaunchActivity', 3);
  assert.deepEqual(result.suggestions.map(suggestion => suggestion.title), ['performLaunchActivity', 'LogcatFilter.kt', 'sample.txt']);
  assert.deepEqual(result.suggestions.map(suggestion => suggestion.symbol), [{ type: 'METHOD' }, {}, {}]);
});

test('suggestions still reject a non-string symbol type', async t => {
  const invalid = structuredClone(mixedSuggestions);
  invalid.suggestions[1].symbol.type = 42;
  t.mock.method(globalThis, 'fetch', async () => batchResponse(invalid));
  await assert.rejects(getSuggestions('performLaunchActivity', 3));
});

for (const content of ['', 'hello\n', 'x'.repeat(120), '123', '<div>source</div>', 'https://example.com\n', '中文\n']) {
  test(`file contents are exact for ${JSON.stringify(content.slice(0, 20))}`, async t => {
    t.mock.method(globalThis, 'fetch', async () => fileResponse(content, 'application/octet-stream'));
    assert.deepEqual(await getFileContents(...fileArgs), {
      content, size: String(Buffer.byteLength(content)), mimeType: 'application/octet-stream',
    });
  });
}

test('protobuf default content and size can be omitted for an empty file', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify([[[null, [null, ['text/plain']]]]])));
  assert.deepEqual(await getFileContents(...fileArgs), { content: '', size: '0', mimeType: 'text/plain' });
});

for (const payload of [[], [[]], [[[null]]], [[[null, [null, null, 'source', '6']]]], [[[null, [null, ['text/plain'], null, '6']]]], [[[null, [null, ['text/plain'], 'source', 'garbage']]]]]) {
  test(`rejects malformed or incomplete file envelope ${JSON.stringify(payload)}`, async t => {
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(payload)));
    await assert.rejects(getFileContents(...fileArgs));
  });
}

test('metadata and rendered HTML cannot replace source or file size', async t => {
  const payload = [[[null, [null, ['text/plain', '987654321', 'metadata\n'.repeat(30)], 'ok', '2', null, [['html\n'.repeat(30)]]]]]];
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(payload)));
  assert.deepEqual(await getFileContents(...fileArgs), { content: 'ok', size: '2', mimeType: 'text/plain' });
});

for (const [label, run] of [['file', () => getFileContents(...fileArgs)], ['search', () => searchCode({ query: 'x' })], ['suggest', () => getSuggestions('x')]]) {
  test(`${label} surfaces outer HTTP errors without requiring JSON`, async t => {
    t.mock.method(globalThis, 'fetch', async () => new Response('[,[5,"Requested entity was not found."]]', { status: 404 }));
    await assert.rejects(run(), /HTTP 404/);
  });
}

test('search surfaces an embedded HTTP error in a successful batch envelope', async t => {
  t.mock.method(globalThis, 'fetch', async () => batchResponse({ error: { code: 429, message: 'Quota exceeded' } }, 429));
  await assert.rejects(searchCode({ query: 'x' }), /HTTP 429: Quota exceeded/);
});

test('a JSON API error with HTTP 200 cannot become empty search results', async t => {
  t.mock.method(globalThis, 'fetch', async () => batchResponse({ error: { code: 400, message: 'Invalid query' } }));
  await assert.rejects(searchCode({ query: 'x' }), /API error 400: Invalid query/);
});

for (const error of [{ code: 429, status: 'RESOURCE_EXHAUSTED' }, {}, null, 'failure']) {
  test(`an API error without a message is still an error: ${JSON.stringify(error)}`, async t => {
    t.mock.method(globalThis, 'fetch', async () => batchResponse({ error }));
    await assert.rejects(searchCode({ query: 'x' }), /API error/);
    await assert.rejects(getSuggestions('x'), /API error/);
  });
}

test('batch accepts both the observed leading CRLF and a delimiter at byte zero', async t => {
  const response = batchResponse({ searchResults: [] });
  const body = await response.text();
  assert.ok(body.startsWith('\r\n--'));
  for (const framing of [body, body.slice(2)]) {
    t.mock.method(globalThis, 'fetch', async () => new Response(framing, { headers: response.headers }));
    assert.deepEqual(await searchCode({ query: 'x' }), { searchResults: [] });
  }
});

test('a valid empty protobuf search or suggestion collection becomes an empty array', async t => {
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.ok(options.body.includes('"repositoryScope":{}'));
    return batchResponse({ exhaustive: true, requestToken: 'request-id' });
  });
  assert.deepEqual(await searchCode({ query: 'no-match' }), { searchResults: [] });
  assert.deepEqual(await getSuggestions('no-match'), { suggestions: [] });
});

test('search preserves braces in snippets, blank lines, scope, and pagination', async t => {
  const spec = fileSpec('Example.java');
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.ok(options.body.includes('"repositoryScope":{"root":{"ossProject":"androidx","repositoryName":"platform/frameworks/support"}}'));
    assert.ok(options.body.includes('"pageToken":"page-two"'));
    assert.ok(options.body.includes('"numberOfContextLines":0'));
    return batchResponse({ searchResults: [{ fileSearchResult: { fileSpec: spec, snippets: [{ snippetLines: [
      { lineNumber: '1', lineText: '} { "quoted": true }' }, { lineNumber: '2' },
    ] }] } }], nextPageToken: 'page-three', estimatedResultCount: '200' });
  });
  const result = await searchCode({ query: 'x', repositoryScope: { ossProject: 'androidx', repositoryName: 'platform/frameworks/support' }, pageToken: 'page-two', numberOfContextLines: 0 });
  assert.equal(result.nextPageToken, 'page-three');
  assert.equal(result.estimatedResultCount, '200');
  assert.equal(result.searchResults[0].fileSearchResult.snippets[0].snippetLines[1].lineText, '');
});

test('malformed search data is reported as a schema error', async t => {
  t.mock.method(globalThis, 'fetch', async () => batchResponse({ searchResults: [{ fileSearchResult: { fileSpec: { path: 'missing-root.java' } } }] }));
  await assert.rejects(searchCode({ query: 'x' }));
});

test('malformed JSON does not become empty file content', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('<html>not JSON</html>'));
  await assert.rejects(getFileContents(...fileArgs), /expected JSON/);
});

test('missing or truncated multipart boundaries are rejected', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  await assert.rejects(searchCode({ query: 'x' }), /multipart boundary/);
  const valid = batchResponse({ searchResults: [] });
  const truncated = (await valid.text()).replace('--test-boundary--\r\n', '');
  t.mock.method(globalThis, 'fetch', async () => new Response(truncated, { headers: valid.headers }));
  await assert.rejects(searchCode({ query: 'x' }));
});

test('a batch must contain exactly the one expected HTTP response', async t => {
  const valid = batchResponse({ searchResults: [] });
  const raw = await valid.text();
  const doubled = raw.replace('--test-boundary--\r\n', '') + raw;
  t.mock.method(globalThis, 'fetch', async () => new Response(doubled, { headers: valid.headers }));
  await assert.rejects(searchCode({ query: 'x' }), /one application\/http part/);
});

test('a truncated inner HTTP body is rejected', async t => {
  const valid = batchResponse({ searchResults: [] });
  const raw = (await valid.text()).replace('Content-Length: 20', 'Content-Length: 9999');
  assert.ok(raw.includes('Content-Length: 9999'));
  t.mock.method(globalThis, 'fetch', async () => new Response(raw, { headers: valid.headers }));
  await assert.rejects(searchCode({ query: 'x' }), /batch HTTP response/);
});

test('requests propagate caller cancellation', async t => {
  const reason = new Error('caller cancelled');
  t.mock.method(globalThis, 'fetch', async (_url, options) => { options.signal.throwIfAborted(); });
  await assert.rejects(searchCode({ query: 'x', signal: AbortSignal.abort(reason) }), error => error === reason);
});

test('requests enforce a 30 second deadline', async t => {
  t.mock.method(AbortSignal, 'timeout', milliseconds => {
    assert.equal(milliseconds, 30_000);
    return AbortSignal.abort(new DOMException('request deadline', 'TimeoutError'));
  });
  t.mock.method(globalThis, 'fetch', async (_url, options) => { options.signal.throwIfAborted(); });
  await assert.rejects(getSuggestions('x'), { name: 'TimeoutError' });
});

test('batch requests follow the current same-origin browser transport', async t => {
  const sessions = [];
  const actions = [];
  const originalRandom = Math.random;
  let firstRandom = true;
  t.mock.method(Math, 'random', () => {
    if (!firstRandom) return originalRandom();
    firstRandom = false;
    return 1e-7;
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    assert.equal(target.origin, 'https://cs.android.com');
    assert.equal(target.pathname, '/batch');
    const boundary = getMultipartBoundary(target.searchParams.get('$ct'));
    assert.ok(boundary?.startsWith('batch'));
    assert.ok(options.body.startsWith(`--${boundary}\r\n`));
    assert.match(options.body, /\r\nx-dos-behavior: Embed\r\n/);
    assert.ok(!/(?<!\r)\n/.test(options.body), 'Multipart framing must use CRLF');
    sessions.push(options.body.match(/\r\nsessionId: (.+)\r\n/)[1]);
    actions.push(options.body.match(/\r\nactionId: (.+)\r\n/)[1]);
    return batchResponse({});
  });
  await searchCode({ query: 'x' });
  await getSuggestions('x');
  assert.equal(sessions[0], sessions[1]);
  assert.notEqual(actions[0], actions[1]);
});

test('file RPC uses direct same-origin headers instead of tunneled query headers', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    assert.equal(target.origin, 'https://cs.android.com');
    assert.equal(target.pathname, '/$rpc/devtools.grimoire.FileService/GetContentsStreaming');
    assert.equal(target.search, '');
    assert.equal(options.headers['Content-Type'], 'application/json+protobuf');
    assert.equal(options.headers['X-DoS-Behavior'], 'Embed');
    assert.ok(options.headers['X-Goog-Api-Key']);
    return fileResponse('ok');
  });
  assert.equal((await getFileContents(...fileArgs)).content, 'ok');
});
