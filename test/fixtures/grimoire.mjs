import { source, mitLicense } from './source.mjs';
import { readFileSync } from 'node:fs';
import { batchResponse, fileResponse, fileSpec } from './responses.mjs';

const mixedSuggestions = JSON.parse(readFileSync(new URL('./upstream/mixed-suggestions.json', import.meta.url), 'utf8'));

// Exercise the real MCP handlers and API parsing without relying on the network.
globalThis.fetch = async (url, options) => {
  if (String(url).includes('/batch?')) {
    const body = JSON.parse(options.body.slice(options.body.lastIndexOf('\r\n\r\n') + 4, options.body.lastIndexOf('\r\n--')));
    if (body.queryString === '__error429__') return batchResponse({ error: { code: 429, message: 'Quota exceeded' } }, 429);
    if (body.queryString === '__empty__') return batchResponse({});
    if (body.queryString === 'performLaunchActivity') return batchResponse(mixedSuggestions);
    if (body.queryString === '__echo__') return batchResponse({ searchResults: [{ fileSearchResult: {
      fileSpec: fileSpec('request.json'),
      snippets: [{ snippetLines: [{ lineNumber: '1', lineText: JSON.stringify(body.searchOptions) }] }],
    } }] });
    if (body.queryString === '__page__') return batchResponse(body.searchOptions.pageToken ? {
      searchResults: [
        { directorySearchResult: { fileSpec: { ...fileSpec('directory/'), type: 'DIRECTORY' } } },
        { fileSearchResult: { fileSpec: fileSpec('PageTwo.java') } },
      ],
    } : { searchResults: [{ fileSearchResult: { fileSpec: fileSpec('PageOne.java') } }], nextPageToken: 'page-two' });
    return batchResponse({
      searchResults: [['Activity.java', source], ['LICENSE', mitLicense]].map(([path, content]) => ({
        fileSearchResult: {
          fileSpec: fileSpec(path),
          snippets: [{
            snippetLines: content.trimEnd().split('\n').map((lineText, index) => ({
              ...(lineText ? { lineText } : {}),
              lineNumber: String(index + 1),
            })),
          }],
        },
      })),
    });
  }
  if (String(url).endsWith('/GetContentsStreaming')) {
    const path = JSON.parse(options.body)[0][1];
    if (path === '__missing__') return new Response('[,[5,"Requested entity was not found."]]', { status: 404 });
    const content = path === 'LICENSE' ? mitLicense : source;
    return fileResponse(content, 'text/x-java');
  }
  throw new Error(`Unexpected request: ${url}`);
};
