/**
 * Android Code Search API Client
 * Reverse-engineered from cs.android.com
 */

import { getMultipartBoundary, parseMultipart } from '@mjackson/multipart-parser';
import { HTTPParser } from 'http-parser-js';
import { z } from 'zod';

const API_BASE = 'https://cs.android.com';
const API_KEY = 'AIzaSyD1ZDuAdU_IZqa3Wscr053WydRT7FoJdmQ';
const REQUEST_TIMEOUT_MS = 30_000;

export interface SearchOptions {
  query: string;
  pageSize?: number;
  pageToken?: string;
  repositoryScope?: RepositoryScope;
  numberOfContextLines?: number;
  signal?: AbortSignal;
}

export interface RepositoryScope {
  ossProject?: string;
  repositoryName?: string;
  refSpec?: string;
}

export interface FileSpec {
  sourceRoot: {
    repositoryKey: {
      repositoryName: string;
      ossProject: string;
    };
    refSpec: string;
  };
  path: string;
  type?: string;
}

export interface SearchResult {
  fileSearchResult?: {
    fileSpec: FileSpec;
    snippets?: Array<{
      snippetLines: Array<{
        lineText: string;
        lineNumber: string;
      }>;
    }>;
  };
  directorySearchResult?: {
    fileSpec: FileSpec;
    childEntries?: Array<{ path: string; type: string }>;
  };
  resultToken?: string;
}

export interface SearchResponse {
  searchResults: SearchResult[];
  nextPageToken?: string;
  totalResults?: number;
  estimatedResultCount?: string;
}

export interface SuggestResponse {
  suggestions: Array<{
    title: string;
    symbol?: {
      type?: string;
    };
    fileSpec: FileSpec;
    lineNumber: number;
    match?: {
      lineNumber: number;
      lineText: string;
    };
  }>;
}

export interface FileContentResponse {
  content: string;
  mimeType?: string;
  size?: string;
}

const fileSpecSchema = z.object({
  sourceRoot: z.object({
    repositoryKey: z.object({ repositoryName: z.string(), ossProject: z.string() }),
    refSpec: z.string(),
  }),
  path: z.string(),
  type: z.string().optional(),
});
const searchResponseSchema = z.object({
  searchResults: z.array(z.object({
    fileSearchResult: z.object({
      fileSpec: fileSpecSchema,
      snippets: z.array(z.object({
        snippetLines: z.array(z.object({
          lineText: z.string().nullish().transform(text => text ?? ''),
          lineNumber: z.string(),
        })).default([]),
      })).optional(),
    }).optional(),
    directorySearchResult: z.object({
      fileSpec: fileSpecSchema,
      childEntries: z.array(z.object({ path: z.string(), type: z.string() })).optional(),
    }).optional(),
    resultToken: z.string().optional(),
  })).default([]),
  nextPageToken: z.string().optional(),
  totalResults: z.number().optional(),
  estimatedResultCount: z.string().optional(),
});
const suggestResponseSchema = z.object({
  suggestions: z.array(z.object({
    title: z.string(),
    symbol: z.object({ type: z.string().optional() }).optional(),
    fileSpec: fileSpecSchema,
    lineNumber: z.number(),
    match: z.object({ lineNumber: z.number(), lineText: z.string() }).optional(),
  })).default([]),
});
const apiErrorSchema = z.object({ error: z.object({ message: z.string().optional(), code: z.number().optional(), status: z.string().optional() }) });

function parseJson(text: string): unknown {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error('Invalid Android Code Search response: expected JSON');
  }
  if (payload !== null && typeof payload === 'object' && Object.hasOwn(payload, 'error')) {
    const error = apiErrorSchema.safeParse(payload);
    const detail = error.success ? error.data.error : undefined;
    throw new Error(`Android Code Search API error ${detail?.code ?? detail?.status ?? 'unknown'}: ${detail?.message ?? 'Backend returned an error'}`);
  }
  return payload;
}

async function checkStatus(response: Response): Promise<Response> {
  if (!response.ok) {
    let message = response.statusText;
    const error = apiErrorSchema.safeParse(await response.json().catch(() => undefined));
    if (error.success) message = error.data.error.message ?? error.data.error.status ?? message;
    throw new Error(`Android Code Search HTTP ${response.status}${message ? `: ${message}` : ''}`);
  }
  return response;
}

async function request(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return checkStatus(await fetch(url, {
    ...init,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }));
}

function parseHttpResponse(bytes: Uint8Array): Response {
  const parser = new HTTPParser(HTTPParser.RESPONSE);
  const headers = new Headers();
  const chunks: Buffer[] = [];
  let status = 0;
  let messages = 0;
  parser[HTTPParser.kOnHeadersComplete] = info => {
    status = info.statusCode;
    for (let i = 0; i < info.headers.length; i += 2) headers.append(info.headers[i], info.headers[i + 1]);
  };
  parser[HTTPParser.kOnBody] = (chunk, offset, length) => chunks.push(chunk.subarray(offset, offset + length));
  parser[HTTPParser.kOnMessageComplete] = () => { messages++; };
  const parsed = parser.execute(Buffer.from(bytes));
  if (parsed instanceof Error || parser.finish() instanceof Error || messages !== 1 || status < 200 || status > 599) {
    throw new Error('Invalid Android Code Search batch HTTP response');
  }
  return new Response(Buffer.concat(chunks).toString('utf8'), { status, headers });
}

function generateBoundary(): string {
  return 'batch' + Math.random().toString().slice(2);
}

function generateSessionId(): string {
  return Math.random().toString(36).slice(2, 14);
}

function generateActionId(): string {
  return Math.random().toString(36).slice(2, 14);
}

const sessionId = generateSessionId();

async function batchRequest(endpoint: string, body: object, signal?: AbortSignal): Promise<unknown> {
  const boundary = generateBoundary();
  const actionId = generateActionId();

  const innerRequest = [
    `POST ${endpoint}?alt=json&key=${API_KEY}`,
    'x-dos-behavior: Embed',
    `sessionId: ${sessionId}`,
    `actionId: ${actionId}`,
    'X-JavaScript-User-Agent: google-api-javascript-client/1.1.0',
    'X-Requested-With: XMLHttpRequest',
    'Content-Type: application/json',
    'X-Goog-Encode-Response-If-Executable: base64',
    '',
    JSON.stringify(body),
  ].join('\r\n');

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/http',
    'Content-Transfer-Encoding: binary',
    `Content-ID: <${boundary}+gapiRequest@googleapis.com>`,
    '',
    innerRequest,
    `--${boundary}--`,
    '',
  ].join('\r\n');
  const contentType = encodeURIComponent(`multipart/mixed; boundary=${boundary}`);
  const response = await request(`${API_BASE}/batch?%24ct=${contentType}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain; charset=UTF-8',
      'Origin': 'https://cs.android.com',
      'Referer': 'https://cs.android.com/',
    },
    body: multipartBody,
  }, signal);

  const responseBoundary = getMultipartBoundary(response.headers.get('content-type') ?? '');
  if (!responseBoundary) throw new Error('Invalid Android Code Search batch response: missing multipart boundary');
  const bytes = new Uint8Array(await response.arrayBuffer());
  // Google prepends CRLF before the initial MIME delimiter; this parser starts
  // at the delimiter itself. Keep the actual multipart parsing in the library.
  const start = bytes[0] === 13 && bytes[1] === 10 ? 2 : 0;
  const parts = [...parseMultipart(bytes.subarray(start), {
    boundary: responseBoundary,
    maxFileSize: Infinity,
  })];
  if (parts.length !== 1 || parts[0].mediaType !== 'application/http') {
    throw new Error('Invalid Android Code Search batch response: expected one application/http part');
  }
  const inner = await checkStatus(parseHttpResponse(parts[0].bytes));
  return parseJson(await inner.text());
}

async function grpcRequest(service: string, method: string, body: unknown[], signal?: AbortSignal): Promise<unknown> {
  const url = `${API_BASE}/$rpc/${service}/${method}`;

  const response = await request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json+protobuf',
      'X-Goog-Api-Key': API_KEY,
      'X-Goog-Api-Client': 'grpc-web/1.0.0 grimoire/1.0.0',
      'X-Server-Timeout': '60',
      'X-User-Agent': 'grpc-web-javascript/0.1',
      'X-DoS-Behavior': 'Embed',
      'Origin': 'https://cs.android.com',
      'Referer': 'https://cs.android.com/',
    },
    body: JSON.stringify(body),
  }, signal);

  return parseJson(await response.text());
}

/**
 * Search for code in Android source
 */
export async function searchCode(options: SearchOptions): Promise<SearchResponse> {
  const body = {
    queryString: options.query,
    searchOptions: {
      enableDiagnostics: false,
      exhaustive: false,
      isDedupResultsEnabled: false,
      numberOfContextLines: options.numberOfContextLines ?? 1,
      pageSize: options.pageSize ?? 10,
      pageToken: options.pageToken ?? '',
      pathPrefix: '',
      repositoryScope: options.repositoryScope?.ossProject || options.repositoryScope?.repositoryName ? { root: {
        ossProject: options.repositoryScope.ossProject,
        repositoryName: options.repositoryScope.repositoryName,
      } } : {},
      retrieveMultibranchResults: true,
      savedQuery: '',
      scoringModel: '',
      showPersonalizedResults: false,
      suppressGitLegacyResults: false,
    },
    snippetOptions: {
      minSnippetLinesPerFile: 10,
      minSnippetLinesPerPage: 60,
      numberOfContextLines: options.numberOfContextLines ?? 1,
    },
  };

  return searchResponseSchema.parse(await batchRequest('/v1/contents/search', body, options.signal));
}

/**
 * Get search suggestions
 */
export async function getSuggestions(query: string, maxSuggestions = 7, signal?: AbortSignal): Promise<SuggestResponse> {
  const body = {
    queryString: query,
    suggestOptions: {
      enableDiagnostics: false,
      maxSuggestions,
      pathPrefix: '',
      repositoryScope: {},
      retrieveMultibranchResults: true,
      savedQuery: '',
      showPersonalizedResults: false,
      suppressGitLegacyResults: false,
    },
  };

  return suggestResponseSchema.parse(await batchRequest('/v1/contents/suggest', body, signal));
}

/**
 * Get file contents
 */
export async function getFileContents(
  ossProject: string,
  repositoryName: string,
  branch: string,
  filePath: string,
  signal?: AbortSignal
): Promise<FileContentResponse> {
  const body = [
    [
      [
        [null, repositoryName, null, null, ossProject],
        null,
        branch,
        branch,
      ],
      filePath,
    ],
    1,    // include content
    null,
    1,    // include metadata
  ];

  const response = await grpcRequest(
    'devtools.grimoire.FileService',
    'GetContentsStreaming',
    body,
    signal
  );

  // GetContentsStreaming: [messages], first message[1] holds the file data;
  // subsequent messages add metadata. Protobuf omits zero sizes/empty content.
  const messages = z.tuple([z.array(z.array(z.unknown())).min(1)]).rest(z.unknown()).parse(response)[0];
  const file = z.tuple([
    z.unknown(),
    z.tuple([z.string().min(1)]).rest(z.unknown()),
    z.string().nullish(),
    z.string().regex(/^\d+$/).nullish(),
  ]).rest(z.unknown()).parse(messages[0][1]);
  const content = file[2] ?? '';
  const size = file[3] ?? '0';
  if (BigInt(size) !== BigInt(Buffer.byteLength(content))) {
    throw new Error('Invalid Android Code Search file response: content size does not match metadata');
  }
  const mimeType = file[1][0];
  return { content, mimeType, size };
}

/**
 * List available projects/repositories
 */
export function getAvailableProjects(): Array<{id: string; name: string; description: string}> {
  return [
    { id: 'android', name: 'Android', description: 'Android mobile operating system' },
    { id: 'androidx', name: 'AndroidX', description: 'Libraries for Android development' },
    { id: 'android-studio', name: 'Android Studio', description: 'Android Studio IDE projects' },
    { id: 'android-llvm', name: 'Android-LLVM', description: 'Android branch of the LLVM Project' },
  ];
}
