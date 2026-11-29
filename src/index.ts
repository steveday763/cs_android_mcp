#!/usr/bin/env node
/**
 * Android Code Search MCP Server
 * Provides tools to search and browse Android source code via cs.android.com
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  ErrorCode,
  McpError,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';

import {
  searchCode,
  getSuggestions,
  getFileContents,
  getAvailableProjects,
  type SearchResponse,
} from './api.js';
import { compactLicenses, compactLicenseLines } from './license.js';

const includeLicenseParameter = {
  type: 'boolean',
  description: 'Include full license text (default: false). Otherwise, recognized long licenses are replaced with a short notice and original line range.',
  default: false,
};

const server = new Server(
  {
    name: 'cs-android-mcp',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

const tools: Tool[] = [
      {
        name: 'search_android_code',
        description: 'Search for code in Android source repositories (cs.android.com). Returns matching files and code snippets.',
        inputSchema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              minLength: 1,
              description: 'Search query. Supports regex and special operators like file:, class:, function:, etc.',
            },
            project: {
              type: 'string',
              description: 'Filter by project: android, androidx, android-studio, android-llvm',
              enum: ['android', 'androidx', 'android-studio', 'android-llvm'],
            },
            pageSize: {
              type: 'integer',
              minimum: 1,
              maximum: 50,
              description: 'Number of results per page (1-50, default: 10)',
              default: 10,
            },
            pageToken: {
              type: 'string',
              description: 'Next page token returned by a previous search. Keep the query and other search parameters unchanged.',
            },
            contextLines: {
              type: 'integer',
              minimum: 0,
              maximum: Number.MAX_SAFE_INTEGER,
              description: 'Number of context lines around matches (default: 1)',
              default: 1,
            },
            includeLicense: includeLicenseParameter,
          },
          required: ['query'],
        },
      },
      {
        name: 'get_file_content',
        description: 'Get a source file from Android repositories. Long licenses are summarized by default; set includeLicense to true for the full original content.',
        inputSchema: {
          type: 'object',
          properties: {
            project: {
              type: 'string',
              description: 'Project name: android, androidx, android-studio, android-llvm',
              enum: ['android', 'androidx', 'android-studio', 'android-llvm'],
            },
            repository: {
              type: 'string',
              minLength: 1,
              description: 'Repository name (e.g., platform/superproject/main, platform/frameworks/support)',
            },
            branch: {
              type: 'string',
              minLength: 1,
              description: 'Branch name (e.g., main, master, androidx-main)',
            },
            path: {
              type: 'string',
              minLength: 1,
              description: 'File path within the repository',
            },
            includeLicense: includeLicenseParameter,
          },
          required: ['project', 'repository', 'branch', 'path'],
        },
      },
      {
        name: 'suggest_symbols',
        description: 'Get symbol suggestions for a partial query (classes, methods, files)',
        inputSchema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              minLength: 1,
              description: 'Partial query to get suggestions for',
            },
            maxResults: {
              type: 'integer',
              minimum: 1,
              maximum: Number.MAX_SAFE_INTEGER,
              description: 'Maximum number of suggestions (default: 7)',
              default: 7,
            },
          },
          required: ['query'],
        },
      },
      {
        name: 'list_projects',
        description: 'List available Android source projects that can be searched',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
];

const schemaValidator = new AjvJsonSchemaValidator();
const argumentValidators = new Map(tools.map(tool => [
  tool.name,
  schemaValidator.getValidator<Record<string, unknown>>(tool.inputSchema),
]));

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

function validateArguments(name: string, args: Record<string, unknown>): void {
  const validate = argumentValidators.get(name);
  if (validate) {
    const result = validate(args);
    if (!result.valid) throw new Error(`Invalid arguments for ${name}: ${result.errorMessage}`);
  }
}

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request, { signal }) => {
  const { name } = request.params;
  const args = request.params.arguments ?? {};

  try {
    validateArguments(name, args);
    switch (name) {
      case 'search_android_code': {
        const query = args.query as string;
        const project = args.project as string | undefined;
        const pageSize = (args.pageSize as number | undefined) ?? 10;
        const contextLines = (args.contextLines as number | undefined) ?? 1;
        const pageToken = args.pageToken as string | undefined;

        const repositoryScope = project ? { ossProject: project } : {};

        const response: SearchResponse = await searchCode({
          query,
          pageSize,
          pageToken,
          numberOfContextLines: contextLines,
          repositoryScope,
          signal,
        });

        const results = formatSearchResults(response, args.includeLicense === true);
        return {
          content: [
            {
              type: 'text',
              text: results,
            },
          ],
        };
      }
      case 'get_file_content': {
        const project = args?.project as string;
        const repository = args?.repository as string;
        const branch = args?.branch as string;
        const path = args?.path as string;

        const response = await getFileContents(project, repository, branch, path, signal);
        const content = compactLicenses(response.content, path, args?.includeLicense === true);

        return {
          content: [
            {
              type: 'text',
              text: `# File: ${path}\n\n\`\`\`\n${content}\n\`\`\`\n\nOriginal size: ${response.size} bytes\nMIME Type: ${response.mimeType}`,
            },
          ],
        };
      }

      case 'suggest_symbols': {
        const query = args?.query as string;
        const maxResults = (args.maxResults as number | undefined) ?? 7;

        const response = await getSuggestions(query, maxResults, signal);

        const suggestions = response.suggestions.map((s, i) => {
          const symbolType = s.symbol?.type || 'FILE';
          const location = `${s.fileSpec.sourceRoot.repositoryKey.ossProject}/${s.fileSpec.sourceRoot.repositoryKey.repositoryName}`;
          return `${i + 1}. [${symbolType}] ${s.title}\n   Location: ${location}\n   Path: ${s.fileSpec.path}:${s.lineNumber}`;
        }).join('\n\n');

        return {
          content: [
            {
              type: 'text',
              text: `# Symbol Suggestions for "${query}"\n\n${suggestions || 'No suggestions found.'}`,
            },
          ],
        };
      }

      case 'list_projects': {
        const projects = getAvailableProjects();
        const projectList = projects.map(p =>
          `- **${p.name}** (${p.id}): ${p.description}`
        ).join('\n');

        return {
          content: [
            {
              type: 'text',
              text: `# Available Android Source Projects\n\n${projectList}\n\nUse the project ID when searching or fetching files.`,
            },
          ],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${errorMessage}`,
        },
      ],
      isError: true,
    };
  }
});

// List resources (predefined quick-access resources)
server.setRequestHandler(ListResourcesRequestSchema, async () => {
  return {
    resources: [
      {
        uri: androidResourceUri(
          'android',
          'platform/superproject',
          'main',
          'frameworks/base/core/java/android/app/Activity.java'
        ),
        name: 'Activity.java',
        description: 'Android Activity base class source code',
        mimeType: 'text/x-java',
      },
      {
        uri: androidResourceUri(
          'android',
          'platform/superproject',
          'main',
          'frameworks/base/core/java/android/view/View.java'
        ),
        name: 'View.java',
        description: 'Android View base class source code',
        mimeType: 'text/x-java',
      },
      {
        uri: androidResourceUri(
          'android',
          'platform/superproject',
          'main',
          'frameworks/base/core/java/android/content/Context.java'
        ),
        name: 'Context.java',
        description: 'Android Context abstract class source code',
        mimeType: 'text/x-java',
      },
    ],
  };
});

// Read resource
server.setRequestHandler(ReadResourceRequestSchema, async (request, { signal }) => {
  const uri = request.params.uri;

  const { project, repository, branch, path, includeLicense } = parseAndroidResourceUri(uri);

  const response = await getFileContents(project, repository, branch, path, signal);

  return {
    contents: [
      {
        uri,
        mimeType: response.mimeType || 'text/plain',
        text: compactLicenses(response.content, path, includeLicense),
      },
    ],
  };
});

function androidResourceUri(
  project: string,
  repository: string,
  branch: string,
  path: string
): string {
  const params = new URLSearchParams({ project, repository, branch, path });
  return `android://source?${params.toString()}`;
}

function parseAndroidResourceUri(uri: string): {
  project: string;
  repository: string;
  branch: string;
  path: string;
  includeLicense: boolean;
} {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    throw new McpError(ErrorCode.InvalidParams, `Invalid resource URI: ${uri}`);
  }

  if (url.protocol !== 'android:' || url.hostname !== 'source') {
    throw new McpError(ErrorCode.InvalidParams, `Invalid resource URI: ${uri}`);
  }

  const project = url.searchParams.get('project');
  const repository = url.searchParams.get('repository');
  const branch = url.searchParams.get('branch');
  const path = url.searchParams.get('path');

  if (!project || !repository || !branch || !path) {
    throw new McpError(ErrorCode.InvalidParams, `Invalid resource URI: ${uri}`);
  }

  const licenseParameter = url.searchParams.get('includeLicense');
  if (licenseParameter !== null && licenseParameter !== 'true' && licenseParameter !== 'false') {
    throw new McpError(ErrorCode.InvalidParams, 'includeLicense must be true or false');
  }
  const parameters = { project, repository, branch, path, includeLicense: licenseParameter === 'true' };
  try {
    validateArguments('get_file_content', parameters);
  } catch (error) {
    throw new McpError(ErrorCode.InvalidParams, error instanceof Error ? error.message : String(error));
  }
  return parameters;
}

function formatSearchResults(response: SearchResponse, includeLicense = false): string {
  const pagination = response.nextPageToken
    ? `\n\nNext page token: ${response.nextPageToken}\nCall search_android_code with this pageToken and the same query and search parameters to continue.`
    : '';

  const results = response.searchResults.map((result, index) => {
    const fileResult = result.fileSearchResult ?? result.directorySearchResult;
    if (!fileResult) return '';

    const fileSpec = fileResult.fileSpec;
    const project = fileSpec.sourceRoot.repositoryKey.ossProject;
    const repo = fileSpec.sourceRoot.repositoryKey.repositoryName;
    const branch = fileSpec.sourceRoot.refSpec.replace('refs/heads/', '');
    const path = fileSpec.path;

    const displayPath = result.directorySearchResult ? `${path.endsWith('/') ? path : path + '/'} (directory)` : path;
    let output = `## ${index + 1}. ${displayPath}\n`;
    output += `**Project:** ${project} | **Repository:** ${repo} | **Branch:** ${branch}\n`;
    output += `**URL:** https://cs.android.com/${project}/${repo}/+/${branch}:${path}\n\n`;

    if (result.fileSearchResult?.snippets?.length) {
      output += '```\n';
      for (const snippet of result.fileSearchResult.snippets) {
        for (const line of compactLicenseLines(snippet.snippetLines, path, includeLicense)) {
          output += `${line.lineNumber}: ${line.lineText}\n`;
        }
      }
      output += '```\n';
    }

    return output;
  }).filter(Boolean);

  if (results.length === 0) return 'No results found.' + pagination;
  return `# Search Results\n\nFound ${results.length} results on this page\n\n${results.join('\n---\n\n')}${pagination}`;
}

// Start the server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('Android Code Search MCP server running on stdio');
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
