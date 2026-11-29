# 真实后端验证

`npm run test:live` 顺序运行两个测试文件，共 31 项：4 项覆盖空文件、项目过滤与分页、符号建议和文件不存在的错误，27 项覆盖下面的 license 样本。测试使用命名分支，后端源码变化可能需要同步更新样本预期。遇到 HTTP 429 时应等待后重试，不能将限流结果计为功能通过。

## 2026-11-29 实际使用复核

使用用户重连后的真实 MCP，模拟“查明 Activity 的 `onCreate()` 由谁调用”。源码范围为 Android `platform/superproject` 的 `android-latest-release` 分支。

1. 列出项目后搜索 `performLaunchActivity`，第一页定位到 `ActivityThread.java`，使用返回的令牌读取第二页。
2. 第二页包含历史堆栈样本，因此继续限定源码路径，确认当前实现的调用链：
   - [ActivityThread.java:4559](https://cs.android.com/android/platform/superproject/+/android-latest-release:frameworks/base/core/java/android/app/ActivityThread.java) 调用 `Instrumentation.callActivityOnCreate()`。
   - [Instrumentation.java:1543](https://cs.android.com/android/platform/superproject/+/android-latest-release:frameworks/base/core/java/android/app/Instrumentation.java) 调用 `Activity.performCreate()`。
   - [Activity.java:9340](https://cs.android.com/android/platform/superproject/+/android-latest-release:frameworks/base/core/java/android/app/Activity.java) 在普通分支中调用 `onCreate(icicle)`。
3. `contextLines: 0` 的定向搜索只返回匹配行；`includeLicense: true` 返回原文。

| 对比项 | 实测结果 |
|---|---|
| `ActivityThread.java` 正文 | 431950 → 431375 字符；仅省略第 1–15 行 Apache 头，区间外逐字一致 |
| GPL-3.0 license 的完整工具输出 | 32604 → 171 字符，减少 99.48%；正文从 32472 → 39 字符 |

大文件的完整读取仍然较长，实际查调用链时应先用搜索上下文定位。

模拟同时发现：`performLaunchActivity` 的三条建议包含一个方法和两个文件文本命中，后两项的 `symbol` 为 `{}`。此前 schema 错误要求 `symbol.type` 必须存在，导致整次建议失败。现已将该字段改为可选，保留“存在时必须为字符串”的校验；缺失类别的文件命中继续使用显示层已有的 `[FILE]` 标签。[脱敏响应 fixture](../fixtures/upstream/mixed-suggestions.json)用于 API 和 MCP 回归。

修补后 `npm test` 为 71 项通过，Node 20.3.0 下同样 71 项通过；新启动的真实 MCP 已通过该混合建议的定向 live 回归。用户再次重连后，当前 MCP 连接也已返回 `[METHOD] performLaunchActivity`、`[FILE] LogcatFilter.kt` 和 `[FILE] sample.txt`，并走通搜索、翻页与文件读取。本轮实际调用未遇到 HTTP 429。

## 2026-11-29 首次修复验收

- `npm test`：69 项离线回归通过，Node 20.3.0 下也通过；包含真实 streaming 层级、空/短/单行文件、内外层 HTTP 错误、缺失错误说明、multipart 前导 CRLF、参数边界、项目 scope、分页及同源传输协议。
- 真实后端验收：31 项全部通过。`node --test test/live/contracts.test.mjs` 的 4 项覆盖空文件的工具与资源读取、项目过滤与两页搜索、符号建议和预期 HTTP 404；`node --test test/live/licenses.test.mjs` 的 27 项覆盖 19 个文件样本与 8 个搜索场景。两组测试均无失败、跳过或取消。
- [27 项 license 样本的本次报告](results-2026-11-29.json)保存字符数、被省略行范围和运行时间；19 个文件样本另存原文 SHA-256 和 MIME。
- 官网当前前端使用 `cs.android.com` 同源入口：搜索和建议为 batch，文件为直接传 HTTP headers 的 RPC。客户端已按真实浏览器请求更新，旧 clients6 地址和跨域 `$httpHeaders` 查询封装不再使用。
- 早前曾出现 Google 验证页的 302/429；网络恢复后的本次验收未再出现。Windows 与 WSL 的公网 IPv4 对照一致，现有证据不能确定此前拦截的具体触发原因。

以下保留上游 2026-09-14 的样本、结果和复现命令，数值属于该次历史运行。

## 2026-09-14 上游实测

This run connected the compiled MCP server over stdio to the real Android Code Search backend at `grimoireoss-pa.clients6.google.com`.

Run: 2026-09-14T07:52:04.928Z to 2026-09-14T07:52:27.491Z. All **27 live tests passed**: 19 file samples and 8 search scenarios, making 92 MCP data requests. The offline suite also passed all 30 tests after the fixes.

### Reproduce

```sh
npm ci
npm run test:live
```

To save a fresh JSON report:

```sh
CS_ANDROID_LIVE_REPORT=/tmp/cs-android-live-results.json npm run test:live
```

[Exact queries, branches, paths, and expectations](cases.json) are defined in the sample configuration. They track named upstream branches; source changes can require updating the sample expectations. The [recorded JSON results](results-2026-09-14.json) include original SHA-256 hashes, resource URIs, MIME types, omission ranges, and timings.

### File tools and resources

Every sample was read through `get_file_content` and `resources/read`, each with default compaction and with `includeLicense=true`. The tests verify matching tool/resource bodies, exact original content in both original modes, unchanged text outside the declared omission ranges, and matching original byte size and MIME metadata.

The samples cover Java, Kotlin, XML, Python, shell, C, C/C++ headers, and plain license documents. Counts below are source characters, not tokenizer estimates.

| Sample | Content | Returned MIME type | Original characters | Displayed characters | Expected behavior |
|---|---|---|---:|---:|---|
| [apache-java](https://cs.android.com/android-studio/platform/tools/base/+/mirror-goog-studio-main:fakeandroid/srcs/android/app/Activity.java) | Apache-2.0 | text/x-java | 1898 | 1323 | Omit lines 1-15 |
| [apache-kotlin](https://cs.android.com/android-studio/platform/tools/adt/idea/+/mirror-goog-studio-main:rendering/src/com/android/tools/rendering/RenderingBundle.kt) | Apache-2.0 | text/plain | 1738 | 1163 | Omit lines 1-15 |
| [apache-xml](https://cs.android.com/android/platform/superproject/+/android-latest-release:frameworks/base/core/res/res/layout/simple_list_item_1.xml) | Apache-2.0 | text/plain | 1177 | 587 | Omit lines 2-15 |
| [apache-python](https://cs.android.com/android/platform/superproject/+/android-latest-release:build/make/tools/check_elf_file.py) | Apache-2.0 | text/x-python | 19711 | 19154 | Omit lines 2-15 |
| [apache-shell](https://cs.android.com/android/platform/superproject/+/android-latest-release:build/make/envsetup.sh) | Apache-2.0 | text/plain | 38355 | 37800 | Omit lines 1-13 |
| [mit-document](https://cs.android.com/android/platform/superproject/+/android-latest-release:external/armnn/LICENSE) | MIT | text/plain | 1069 | 38 | Omit lines 1-21 |
| [bsd-c](https://cs.android.com/android/platform/superproject/+/android-latest-release:bionic/libc/arch-arm/bionic/exidx_static.c) | BSD | text/x-csrc | 2153 | 793 | Omit lines 1-27 |
| [bsd-header](https://cs.android.com/android/platform/superproject/+/android-latest-release:bionic/libc/include/bits/fortify/string.h) | BSD | text/x-chdr | 10828 | 9468 | Omit lines 1-27 |
| [isc-document](https://cs.android.com/android/platform/superproject/+/android-latest-release:external/licenseclassifier/v2/assets/License/ISC/license.txt) | ISC | text/plain | 684 | 39 | Omit lines 1-11 |
| [gpl-document](https://cs.android.com/android/platform/superproject/+/android-latest-release:external/licenseclassifier/v2/assets/License/GPL-3.0/license.txt) | GPL | text/plain | 32472 | 39 | Omit lines 1-621 |
| [lgpl-document](https://cs.android.com/android/platform/superproject/+/android-latest-release:external/licenseclassifier/v2/assets/License/LGPL-2.1/license.txt) | LGPL | text/plain | 24426 | 40 | Omit lines 1-457 |
| [agpl-document](https://cs.android.com/android/platform/superproject/+/android-latest-release:external/licenseclassifier/v2/assets/License/AGPL-3.0/license.txt) | AGPL | text/plain | 32386 | 40 | Omit lines 1-619 |
| [mpl-document](https://cs.android.com/android/platform/superproject/+/android-latest-release:external/eigen/COPYING.MPL2) | MPL-2.0 | text/plain | 16726 | 43 | Omit lines 1-373 |
| [mpl-short-header](https://cs.android.com/android/platform/superproject/+/android-latest-release:external/eigen/Eigen/src/Core/util/Macros.h) | MPL short notice | text/x-chdr | 52909 | 52909 | Preserve original |
| [unlicense-document](https://cs.android.com/android/platform/superproject/+/android-latest-release:external/licenseclassifier/v2/assets/License/Unlicense/license.txt) | Unlicense | text/plain | 1213 | 45 | Omit lines 1-23 |
| [unknown-cecill](https://cs.android.com/android/platform/superproject/+/android-latest-release:external/licenseclassifier/v2/assets/License/CECILL-2.1/license.txt) | Unknown CeCILL | text/plain | 21341 | 21341 | Preserve original |
| [mixed-document](https://cs.android.com/android/platform/superproject/+/android-latest-release:external/coreboot/LICENSE) | License inventory | text/plain | 237476 | 237476 | Preserve original |
| [short-spdx](https://cs.android.com/android/kernel/superproject/+/common-android-mainline:common/kernel/bounds.c) | Short SPDX notice | text/x-csrc | 974 | 974 | Preserve original |
| [mixed-lgpl-header](https://cs.android.com/android/kernel/superproject/+/common-android-mainline:common/certs/extract-cert.c) | LGPL with documentation | text/x-csrc | 4293 | 4293 | Preserve original |

Unknown licenses, multi-license inventories, short SPDX/MPL notices, and comments mixing documentation with licensing are deliberately retained in these samples.

### Search responses

Both modes are checked against each other. Tests verify that source snippets actually exist, blank lines never render as `undefined`, omitted ranges match original line numbers, and every displayed line outside an omission is unchanged.

One explicit case allows file matches without snippets: the backend returned that shape for the broad GPL query with 80 context lines. That case verifies unchanged file metadata; it is not counted as evidence of license snippet compaction. The separate GPL version query returned a real 22-line preamble and exercised compaction.

| Scenario | Returned content | Original response characters | Displayed response characters | Omissions |
|---|---|---:|---:|---:|
| search-apache | Source lines | 1292 | 669 | 1 |
| search-mit-blank-lines | Source lines | 1855 | 752 | 1 |
| search-gpl | Source lines | 1458 | 406 | 1 |
| search-mpl-blank-lines | Source lines | 2076 | 1328 | 1 |
| search-unknown-cecill | Source lines | 1275 | 1275 | 0 |
| search-short-spdx | Source lines | 379 | 379 | 0 |
| search-code-lines | Source lines | 760 | 760 | 0 |
| search-files-without-snippets | File matches only | 357 | 357 | 0 |

### Issues found and fixed by the live run

- Blank search lines omit the protobuf `lineText` field. The API client now normalizes it to an empty string, preventing both `undefined` output and crashes during compaction.
- CeCILL and the coreboot license inventory were being labeled as a referenced license. Classification now prefers a document's own title or opening grant and preserves unknown or ambiguous documents.
- `COPYING.MPL2` was missed by the filename rules. Versioned license names are now supported, and the MPL document title takes precedence over its references to GNU licenses.
- The GPL preamble lacked the terms matched by the original rule. Recognition now includes the actual permission to copy the license document, covering the real search excerpt.

Captured source excerpts for classification regressions are stored in [the upstream fixtures](../fixtures/upstream/license-documents.json), with source links and excerpt ranges.
