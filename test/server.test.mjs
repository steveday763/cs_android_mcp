import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { apacheHeader, source, mitLicense } from './fixtures/source.mjs';

test('MCP tools and resources compact by default and can return original licenses', { timeout: 15000 }, async (t) => {
  const client = new Client({ name: 'license-test', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      '--import', fileURLToPath(new URL('./fixtures/grimoire.mjs', import.meta.url)),
      fileURLToPath(new URL('../dist/index.js', import.meta.url)),
    ],
    stderr: 'pipe',
  });
  t.after(() => client.close());
  await client.connect(transport);

  const { tools } = await client.listTools();
  for (const name of ['get_file_content', 'search_android_code']) {
    const parameter = tools.find(tool => tool.name === name).inputSchema.properties.includeLicense;
    assert.equal(parameter.type, 'boolean');
    assert.equal(parameter.default, false);
  }

  const fileArgs = { project: 'android', repository: 'platform/superproject', branch: 'main', path: 'Activity.java' };
  const compactFile = await client.callTool({ name: 'get_file_content', arguments: fileArgs });
  assert.equal(compactFile.isError, undefined);
  assert.match(compactFile.content[0].text, /<ignore long Apache-2\.0 license; lines 1-15>/);
  assert.match(compactFile.content[0].text, /public class Activity \{\}/);
  assert.match(compactFile.content[0].text, new RegExp(`Original size: ${Buffer.byteLength(source)} bytes`));
  assert.doesNotMatch(compactFile.content[0].text, /Licensed under the Apache/);

  const originalFile = await client.callTool({ name: 'get_file_content', arguments: { ...fileArgs, includeLicense: true } });
  assert.ok(originalFile.content[0].text.includes(source));
  assert.doesNotMatch(originalFile.content[0].text, /<ignore long/);

  const licenseFile = await client.callTool({ name: 'get_file_content', arguments: { ...fileArgs, path: 'LICENSE' } });
  assert.match(licenseFile.content[0].text, /<ignore long MIT license; lines 1-21>/);
  const originalLicense = await client.callTool({ name: 'get_file_content', arguments: { ...fileArgs, path: 'LICENSE', includeLicense: true } });
  assert.ok(originalLicense.content[0].text.includes(mitLicense));

  const search = await client.callTool({ name: 'search_android_code', arguments: { query: 'Activity' } });
  assert.match(search.content[0].text, /1: <ignore long Apache-2\.0 license; lines 1-15>/);
  assert.match(search.content[0].text, /16: package android.app;/);
  assert.match(search.content[0].text, /19: public class Activity \{\}/);
  assert.match(search.content[0].text, /<ignore long MIT license; lines 1-21>/);
  assert.match(search.content[0].text, /\n17: \n/);
  assert.doesNotMatch(search.content[0].text, /undefined/);
  const originalSearch = await client.callTool({ name: 'search_android_code', arguments: { query: 'Activity', includeLicense: true } });
  assert.match(originalSearch.content[0].text, /4:  \* Licensed under the Apache License/);
  assert.doesNotMatch(originalSearch.content[0].text, /<ignore long/);
  assert.match(originalSearch.content[0].text, /\n17: \n/);
  assert.doesNotMatch(originalSearch.content[0].text, /undefined/);

  const { resources } = await client.listResources();
  const resource = await client.readResource({ uri: resources[0].uri });
  assert.equal(resource.contents[0].text, source.replace(apacheHeader, '<ignore long Apache-2.0 license; lines 1-15>'));
  const originalResource = await client.readResource({ uri: resources[0].uri + '&includeLicense=true' });
  assert.equal(originalResource.contents[0].text, source);
});

test('MCP validates inputs, surfaces errors, and traverses search pages', { timeout: 15000 }, async t => {
  const client = new Client({ name: 'contract-test', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', fileURLToPath(new URL('./fixtures/grimoire.mjs', import.meta.url)), fileURLToPath(new URL('../dist/index.js', import.meta.url))],
    stderr: 'pipe',
  });
  t.after(() => client.close());
  await client.connect(transport);

  const invalidSearches = [
    {}, { query: '' }, { query: 123 }, { query: 'x', project: 'unsupported' },
    ...[0, -1, 1.5, 51, '10', null].map(pageSize => ({ query: 'x', pageSize })),
    ...[-1, 0.5, '1', Number.MAX_SAFE_INTEGER + 1].map(contextLines => ({ query: 'x', contextLines })),
    { query: 'x', includeLicense: 'true' }, { query: 'x', pageToken: 123 },
  ];
  for (const args of invalidSearches) {
    const result = await client.callTool({ name: 'search_android_code', arguments: args });
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /Invalid arguments for search_android_code/);
  }
  for (const args of [{}, { query: '' }, { query: 'x', maxResults: 0 }, { query: 'x', maxResults: -1 }, { query: 'x', maxResults: 0.5 }]) {
    const result = await client.callTool({ name: 'suggest_symbols', arguments: args });
    assert.equal(result.isError, true, JSON.stringify(args));
  }
  const fileArgs = { project: 'android', repository: 'platform/superproject', branch: 'main', path: 'example.txt' };
  for (const args of [{}, { ...fileArgs, path: '' }, { ...fileArgs, branch: null }, { ...fileArgs, project: 'unsupported' }]) {
    const result = await client.callTool({ name: 'get_file_content', arguments: args });
    assert.equal(result.isError, true, JSON.stringify(args));
  }

  for (const pageSize of [1, 50]) {
    const echo = await client.callTool({ name: 'search_android_code', arguments: { query: '__echo__', project: 'androidx', pageSize, contextLines: 0 } });
    assert.notEqual(echo.isError, true);
    assert.ok(echo.content[0].text.includes('"numberOfContextLines":0'));
    assert.ok(echo.content[0].text.includes(`"pageSize":${pageSize}`));
    assert.ok(echo.content[0].text.includes('"repositoryScope":{"root":{"ossProject":"androidx"}}'));
  }

  const quota = await client.callTool({ name: 'search_android_code', arguments: { query: '__error429__' } });
  assert.equal(quota.isError, true);
  assert.match(quota.content[0].text, /HTTP 429: Quota exceeded/);
  const missing = await client.callTool({ name: 'get_file_content', arguments: { ...fileArgs, path: '__missing__' } });
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /HTTP 404/);

  const empty = await client.callTool({ name: 'search_android_code', arguments: { query: '__empty__' } });
  assert.equal(empty.content[0].text, 'No results found.');
  const emptySuggestions = await client.callTool({ name: 'suggest_symbols', arguments: { query: '__empty__' } });
  assert.match(emptySuggestions.content[0].text, /No suggestions found/);
  const suggestions = await client.callTool({ name: 'suggest_symbols', arguments: { query: 'performLaunchActivity', maxResults: 3 } });
  assert.notEqual(suggestions.isError, true, suggestions.content[0].text);
  assert.match(suggestions.content[0].text, /\[METHOD\] performLaunchActivity/);
  assert.match(suggestions.content[0].text, /\[FILE\] LogcatFilter\.kt/);
  assert.match(suggestions.content[0].text, /\[FILE\] sample\.txt/);

  const first = await client.callTool({ name: 'search_android_code', arguments: { query: '__page__' } });
  assert.match(first.content[0].text, /PageOne.java/);
  assert.match(first.content[0].text, /Next page token: page-two/);
  const second = await client.callTool({ name: 'search_android_code', arguments: { query: '__page__', pageToken: 'page-two' } });
  assert.match(second.content[0].text, /PageTwo.java/);
  assert.match(second.content[0].text, /directory\/ \(directory\)/);
  assert.match(second.content[0].text, /Found 2 results on this page/);
  assert.doesNotMatch(second.content[0].text, /Next page token:|PageOne.java/);

  const uri = 'android://source?' + new URLSearchParams(fileArgs);
  for (const badUri of [uri + '&includeLicense=invalid', uri.replace('project=android', 'project=unsupported'), 'android://source?project=android']) {
    await assert.rejects(client.readResource({ uri: badUri }), error => error.code === -32602);
  }
  const unknown = await client.callTool({ name: 'unknown_tool', arguments: {} });
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[0].text, /Unknown tool/);
  const projects = await client.callTool({ name: 'list_projects' });
  assert.notEqual(projects.isError, true);
});
