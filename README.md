# Android Code Search MCP Server

[![npm version](https://img.shields.io/npm/v/cs-android-mcp)](https://www.npmjs.com/package/cs-android-mcp)
[![npm downloads](https://img.shields.io/npm/dm/cs-android-mcp)](https://www.npmjs.com/package/cs-android-mcp)
[![GitHub stars](https://img.shields.io/github/stars/steveday763/cs_android_mcp)](https://github.com/steveday763/cs_android_mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

English | [简体中文](README_zh-CN.md)

A Model Context Protocol (MCP) server for searching and browsing Android source code via cs.android.com.

## Preview

![Preview](preview.png)

## Features

- **Code Search**: Search through Android source code with regex support
- **File Content**: Retrieve source files with long licenses summarized to save tokens; full original text is available on request
- **Symbol Suggestions**: Get autocomplete suggestions for classes, methods, files
- **Multiple Projects**: Search across Android, AndroidX, Android Studio, and LLVM projects

## Installation

Requires Node.js 20.3 or later.

### Claude Code

```bash
claude mcp add cs-android -- npx -y cs-android-mcp
```

### Cursor

```json
{
  "mcpServers": {
    "cs-android": {
      "command": "npx",
      "args": ["-y", "cs-android-mcp"]
    }
  }
}
```

### Other MCP Clients

Any MCP-compatible client can use the stdio transport:

```bash
npx -y cs-android-mcp
```

Or install globally:

```bash
npm install -g cs-android-mcp
cs-android-mcp
```

## Available Tools

### search_android_code

Search for code in Android source repositories.

| Parameter | Required | Description |
|---|---|---|
| `query` | Yes | Nonempty search query (supports regex, `file:`, `class:`, `function:` operators) |
| `project` | No | Filter by project: `android`, `androidx`, `android-studio`, `android-llvm` |
| `pageSize` | No | Integer results per page, 1–50 (default: 10) |
| `pageToken` | No | Next page token returned by the previous search |
| `contextLines` | No | Nonnegative safe integer; `0` requests no surrounding context (default: 1) |
| `includeLicense` | No | Include full license text in snippets (default: `false`) |

Results include files and directories. When `Next page token:` appears, pass that token as `pageToken` with the same query and search parameters to read the next page. The result count describes the current page.

### get_file_content

Get the content of a source file, with long licenses summarized by default.

| Parameter | Required | Description |
|---|---|---|
| `project` | Yes | Project name |
| `repository` | Yes | Repository path |
| `branch` | Yes | Branch name |
| `path` | Yes | File path |
| `includeLicense` | No | Return the full original content, including licenses (default: `false`) |

Recognized license headers of at least 400 characters and standalone `LICENSE` / `COPYING` documents are replaced with a notice such as:

```text
<ignore long Apache-2.0 license; lines 1-15>
```

Short notices (including SPDX identifiers), ordinary comments, and code are preserved. Search snippets keep their original line numbers; the notice identifies the omitted source lines. File size metadata refers to the original file.

Source comments must match standard license boilerplate from SPDX license-list-data v3.27.0. Comments with extra documentation or customized terms stay visible; whitespace, comment markers, and original copyright holders may vary.

Common Apache-2.0, MIT, BSD, ISC, GPL/LGPL/AGPL, MPL-2.0, and Unlicense boilerplate is recognized. Content that cannot be identified reliably is left unchanged.

Versioned names such as `COPYING.MPL2` and `UNLICENSE` are supported. Documents are identified by their own license title or grant; documents that cannot be classified unambiguously stay visible.

This also applies to `android://source?...` resources. Append `&includeLicense=true` to a resource URI to read the full original text.

### suggest_symbols

Get symbol suggestions for partial queries.

| Parameter | Required | Description |
|---|---|---|
| `query` | Yes | Nonempty partial query |
| `maxResults` | No | Positive safe integer, maximum suggestions (default: 7) |

### list_projects

List all available Android source projects.

Invalid tool arguments and upstream HTTP/API failures return `isError: true` with an error message. Requests have a 30-second deadline and support MCP cancellation. For HTTP 429, wait before trying again; failed requests are not automatically retried. Invalid resource parameters return an MCP invalid-parameters error.

## Testing

Run `npm test` for offline regression tests, or `npm run test:live` to test against the real Android Code Search backend. The live suite covers both license modes, empty files, pagination, project filtering, suggestions, and missing-file errors. Live test files run sequentially. See the [license sample matrix and historical results](test/live/README.md) and [live contract tests](test/live/contracts.test.mjs).

## License

MIT
