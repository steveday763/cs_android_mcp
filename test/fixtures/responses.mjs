export function batchResponse(payload, status = 200) {
  const json = JSON.stringify(payload);
  const inner = `HTTP/1.1 ${status} Response\r\nContent-Type: application/json; charset=UTF-8\r\nContent-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`;
  return new Response(`\r\n--test-boundary\r\nContent-Type: application/http\r\nContent-Transfer-Encoding: binary\r\n\r\n${inner}\r\n--test-boundary--\r\n`, {
    headers: { 'content-type': 'multipart/mixed; boundary="test-boundary"' },
  });
}

// Structure captured from GetContentsStreaming; later messages add metadata.
export function fileResponse(content, mimeType = 'text/plain') {
  return new Response(JSON.stringify([[
    [null, [null, [mimeType], content, String(Buffer.byteLength(content))]],
    [null, [null, [null, null, null, null, [['metadata, not source'], 999]]]],
  ]]), { headers: { 'content-type': 'application/json' } });
}

export function fileSpec(path) {
  return {
    sourceRoot: {
      repositoryKey: { ossProject: 'android', repositoryName: 'platform/superproject' },
      refSpec: 'refs/heads/main',
    },
    path,
  };
}
