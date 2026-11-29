import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'live-contract-validation', version: '1.0.0' });
before(async () => {
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../../dist/index.js', import.meta.url))],
    stderr: 'pipe',
  }));
});
after(() => client.close());

function text(result) {
  assert.ok(!result.isError, result.content?.[0]?.text);
  return result.content[0].text;
}

test('real empty files retain content, size, and MIME in tools and resources', { timeout: 45000 }, async () => {
  const args = { project: 'android', repository: 'kernel/superproject', branch: 'common-android-mainline', path: 'build/kernel/init/__init__.py', includeLicense: true };
  const file = text(await client.callTool({ name: 'get_file_content', arguments: args }));
  assert.ok(file.includes('\n```\n\n```\n\nOriginal size: 0 bytes\nMIME Type: text/x-python'));
  const uri = 'android://source?' + new URLSearchParams(args);
  const resource = await client.readResource({ uri });
  assert.equal(resource.contents[0].text, '');
  assert.equal(resource.contents[0].mimeType, 'text/x-python');
});

test('real pagination stays inside the selected project', { timeout: 45000 }, async () => {
  const args = { query: 'Activity', project: 'android-studio', pageSize: 2, contextLines: 0 };
  const first = text(await client.callTool({ name: 'search_android_code', arguments: args }));
  const token = first.match(/^Next page token: (.+)$/m)?.[1];
  assert.ok(token, 'The broad search must return a next page token');
  const second = text(await client.callTool({ name: 'search_android_code', arguments: { ...args, pageToken: token } }));
  for (const page of [first, second]) {
    const projects = [...page.matchAll(/^\*\*Project:\*\* ([^ |]+)/gm)].map(match => match[1]);
    assert.ok(projects.length > 0);
    assert.ok(projects.every(project => project === 'android-studio'), page);
  }
  const identities = page => [...page.matchAll(/^## \d+\. (.+)\n(\*\*Project:.+)$/gm)].map(match => match[1] + match[2]);
  assert.notDeepEqual(identities(first), identities(second));
});

test('real symbol suggestions retain their location', { timeout: 45000 }, async () => {
  const result = text(await client.callTool({ name: 'suggest_symbols', arguments: { query: 'performLaunchActivity', maxResults: 3 } }));
  assert.match(result, /performLaunchActivity/);
  assert.match(result, /Location: (?:android|androidx|android-studio|android-llvm)\//);
  assert.match(result, /Path: .+:\d+/);
});

test('a real missing file reports its HTTP status', { timeout: 45000 }, async () => {
  const result = await client.callTool({ name: 'get_file_content', arguments: {
    project: 'android-studio', repository: 'platform/tools/base', branch: 'mirror-goog-studio-main',
    path: 'fakeandroid/srcs/android/app/Activity.java.no-such-file-contract-test',
  } });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /HTTP 404/);
});
