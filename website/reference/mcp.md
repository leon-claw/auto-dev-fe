# MCP Server 工具参考（`adf-mcp`）

`adf-mcp` 是基于 `@modelcontextprotocol/sdk` 实现的 **stdio MCP Server**，面向支持 MCP 的 Agent（如 Codex、Antigravity 等），共暴露 **24 个工具**，覆盖诊断、禅道、蓝湖、企业微信、代码知识库、语义定位、隔离工作区与任务状态机。

::: tip 统一响应与脱敏规范
所有 MCP 工具均会通过 `@adf/core` 的 `redactObject()` 自动脱敏后再返回文本 JSON。发生错误时返回 `isError: true`，内容为标准 `{ error: { code, message, hint?, details? } }` 结构。
:::

## 1. 环境诊断（1 个）

### `adf_doctor` <Badge type="tip" text="readOnly" />

并行检查 Node、禅道、蓝湖、企业微信、工作区 Git 远端、知识库索引与 Playwright 状态。

- **参数**：`timeoutMs?: number`（正整数，单项检查超时毫秒数，默认 `8000`）

---

## 2. 禅道连接器（7 个）

| 工具名 | 性质 | 参数（`inputSchema`） | 说明 |
| --- | --- | --- | --- |
| `zentao_me` | <Badge type="tip" text="readOnly" /> | 无 | 获取当前登录的禅道用户信息 |
| `zentao_products` | <Badge type="tip" text="readOnly" /> | 无 | 列出禅道全部产品 |
| `zentao_projects` | <Badge type="tip" text="readOnly" /> | 无 | 列出禅道全部项目 |
| `zentao_bugs` | <Badge type="tip" text="readOnly" /> | `mine?: boolean`, `status?: string`, `productId?: number`, `projectId?: number`, `limit?: number` | 列出并本地过滤禅道 Bug；`mine=true` 时跨全部产品和项目聚合去重 |
| `zentao_bug` | <Badge type="tip" text="readOnly" /> | `id: number`（必填）, `download?: boolean`（默认 `true`）, `outDir?: string` | 拉取单个 Bug 详情，转换 steps 为 Markdown，可选下载附件与截图 |
| `zentao_comment` | <Badge type="danger" text="confirm" /> | `id: number`（必填）, `comment: string`（必填）, `confirm: boolean = false` | 向禅道 Bug 添加备注；`confirm=false` 时仅返回 dry-run 预览与 `CONFIRM_REQUIRED` |
| `zentao_resolve` | <Badge type="danger" text="confirm" /> | `id: number`（必填）, `resolution = "fixed"`, `comment?: string`, `resolvedBuild?: string`, `duplicateBug?: number`, `assignedTo?: string`, `confirm: boolean = false` | 解决禅道 Bug；`confirm=false` 时仅返回 dry-run 预览与 `CONFIRM_REQUIRED` |

---

## 3. 蓝湖与企业微信（2 个）

| 工具名 | 性质 | 参数（`inputSchema`） | 说明 |
| --- | --- | --- | --- |
| `lanhu_design` | <Badge type="tip" text="readOnly" /> | `url: string`（必填 URL）, `mode?: "list" \| "analyze" \| "tokens" \| "slices"`, `designNames?: string` | 通过本地 `mcp-lanhu` 读取蓝湖画板或项目设计稿元数据 |
| `wecom_doc` | <Badge type="tip" text="readOnly" /> | `url: string`（必填，URL 或 docid）, `contentType?: "markdown" \| "text" \| "ooxml"` | 解析企业微信 `docid` 并调用 `wecom-cli` 导出 Markdown 路径 |

---

## 4. 代码知识库（7 个）

| 工具名 | 性质 | 参数（`inputSchema`） | 说明 |
| --- | --- | --- | --- |
| `kb_overview` | <Badge type="tip" text="readOnly" /> | `repo?: string` | 返回工作区根 `AGENTS.md` 的 L0 总览以及各仓库 L1 手册路径 |
| `kb_search` | <Badge type="tip" text="readOnly" /> | `query: string`（必填）, `repo?: string`, `limit?: number`（`<= 50`，默认 `20`） | 使用 BM25 + 中文 bigram 跨仓库检索路由页面与界面文案 |
| `kb_page` | <Badge type="tip" text="readOnly" /> | `repo: string`（必填）, `routePath: string`（必填） | 按仓库名与路由路径获取页面地图详情（组件、子组件与关联 API） |
| `kb_api` | <Badge type="tip" text="readOnly" /> | `query: string`（必填）, `repo?: string`, `limit?: number`（`<= 30`，默认 `10`）, `includeUnlinked?: boolean` | 按接口路径、函数名或中文说明查询 API 封装及关联的 Swagger/OpenAPI 局部契约（Swagger 仅作参考） |
| `kb_impact` | <Badge type="tip" text="readOnly" /> | `repo: string`（必填）, `file: string`（必填） | 分析文件反向依赖与受影响页面（优先 Graphify `graph.json`，缺失时回退 1 层反向 import 扫描） |
| `kb_stats` | <Badge type="tip" text="readOnly" /> | 无 | 输出各仓库页面数、文案数、API 封装数、Swagger 关联数与是否过期 |
| `kb_refresh` | <Badge type="warning" text="更新索引" /> | `repo?: string` | 增量刷新代码知识库索引（仅重解析变更仓库，不修改业务代码） |

---

## 5. 语义匹配与 L3 经验库（2 个）

| 工具名 | 性质 | 参数（`inputSchema`） | 说明 |
| --- | --- | --- | --- |
| `match_bug` | <Badge type="tip" text="readOnly" /> | `bugId: number`（必填）, `evidencePath?: string`, `visualEvidence?: VisualEvidence` | 结合禅道 Bug 文本与可选视觉证据定位候选仓库、页面、文件及证据缺口（`gaps`） |
| `match_confirm` | <Badge type="warning" text="写记忆库" /> | `bugId: number`（必填）, `repo: string`（必填）, `files: string[]`（必填非空）, `page?: string`, `confirmedBy: "user" \| "agent-verified" = "user"` | 写入已确认定位至 `matches.jsonl`、`module-prior.json` 与 `lanhu-repo.json` |

---

## 6. 工作区与隔离 Worktree（7 个）

| 工具名 | 性质 | 参数（`inputSchema`） | 说明 |
| --- | --- | --- | --- |
| `ws_repos` | <Badge type="tip" text="readOnly" /> | `refresh?: boolean` | 扫描或读取工作区 git 仓库自动发现信息 |
| `ws_list` | <Badge type="tip" text="readOnly" /> | 无 | 列出当前所有由 `adf` 创建的隔离 worktree、分支、改动数与 dev server 状态 |
| `ws_create` | <Badge type="warning" text="建隔离区" /> | `repo: string`（必填）, `taskId: string`（必填）, `base?: string`, `installDeps?: boolean`（默认 `true`） | 在 `.adf/worktrees/` 下创建隔离 worktree（分支 `adf/<taskId>`），不修改主工作区、不 fetch/pull |
| `ws_diff` | <Badge type="tip" text="readOnly" /> | `taskId: string`（必填）, `repo?: string`, `outPath?: string` | 导出隔离 worktree 的改动文件列表与完整 `diff.patch` 路径 |
| `ws_check` | <Badge type="tip" text="readOnly" /> | `taskId: string`（必填）, `repo?: string` | 在隔离 worktree 内运行 lint 与 type-check，区分本次改动与存量诊断 |
| `ws_commit` | <Badge type="danger" text="confirm" /> | `taskId: string`（必填）, `message: string`（必填）, `repo?: string`, `confirm: boolean = false` | 在隔离分支本地提交改动（绝不 push）；`confirm=false` 时仅返回 dry-run 与 `CONFIRM_REQUIRED` |
| `ws_clean` | <Badge type="warning" text="清理" /> | `taskId: string`（必填）, `repo?: string` | 停止关联 dev server 并移除 worktree；仅无新增提交时删除分支，有提交时保留分支 |

---

## 7. 任务状态机（2 个）

| 工具名 | 性质 | 参数（`inputSchema`） | 说明 |
| --- | --- | --- | --- |
| `run_init` | <Badge type="warning" text="初始化" /> | `type: string`（必填）, `ref: string`（必填）, `runId?: string`, `note?: string` | 创建 `.adf/runs/<runId>/` 及 `state.json`、`input/`、`shots/` |
| `run_status` | <Badge type="warning" text="读写状态" /> | `runId: string`（必填）, `stage?: RunStage`, `repo?: string`, `worktree?: string`, `branch?: string`, `note?: string` | 查询 `state.json` 或推进任务 stage |
