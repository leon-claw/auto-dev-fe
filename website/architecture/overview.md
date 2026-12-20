# Monorepo 架构与包边界

`auto-dev-fe` 是一个采用 `pnpm` workspace 管理的 TypeScript ESM（`strict: true`）monorepo。所有核心能力都在底层库包中实现，上层 `@adf/cli` 与 `@adf/mcp` 只做参数解析、调度与格式化输出，**不写业务逻辑**。

## 内部包依赖有向图

```mermaid
flowchart TB
  CLI["@adf/cli\n(adf / adf-kb)"]
  MCP["@adf/mcp\n(adf-mcp)"]
  MATCH["@adf/match\n(S1-S6 语义匹配 & L3 & 评测)"]
  CONN["@adf/connectors\n(禅道 / 蓝湖 / 企微)"]
  KB["@adf/kb\n(页面 / 文案 / API / Swagger)"]
  WS["@adf/ws\n(仓库发现 / Worktree / Dev / UI)"]
  CFG["@adf/config\n(配置 / 路径 / 凭证)"]
  CORE["@adf/core\n(错误 / 输出 / 脱敏 / Runs)"]

  CLI --> MATCH
  CLI --> CONN
  CLI --> KB
  CLI --> WS
  CLI --> CFG
  CLI --> CORE

  MCP --> MATCH
  MCP --> CONN
  MCP --> KB
  MCP --> WS
  MCP --> CFG
  MCP --> CORE

  MATCH --> CONN
  MATCH --> KB
  MATCH --> WS
  MATCH --> CFG
  MATCH --> CORE

  CONN --> CFG
  CONN --> CORE
  KB --> CFG
  KB --> CORE
  WS --> CFG
  WS --> CORE
```

## 包职责与硬性边界

| 包名 | 职责 | 允许依赖的内部包 |
| --- | --- | --- |
| `@adf/config` | `config.yaml`、`repos.override.yaml`、凭证加载与路径常量 | **无** |
| `@adf/core` | 错误基类、退出码、JSON/Markdown 输出、全链路脱敏、`runs` 状态机、子进程封装、`doctor` 并行调度 | **无** |
| `@adf/connectors` | 禅道 REST v1、蓝湖（`mcp-lanhu` 客户端）、企业微信（`wecom-cli` 封装） | `@adf/config`, `@adf/core` |
| `@adf/kb` | 通用代码知识提取、BM25 + 中文 bigram 检索、Swagger 局部对齐、增量更新与反向影响面 | `@adf/config`, `@adf/core` |
| `@adf/ws` | 仓库自动发现、隔离 worktree、dev server、静态检查、Playwright UI 截图与本地提交 | `@adf/config`, `@adf/core` |
| `@adf/match` | S1～S6 多信号匹配召回、L3 经验记忆（`matches.jsonl` / `module-prior.json`）与 P1.5 评测 | `@adf/config`, `@adf/core`, `@adf/connectors`, `@adf/kb`, `@adf/ws` |
| `@adf/cli` | `adf` 与轻量级 `adf-kb` CLI 入口 | 除 `@adf/mcp` 外的所有基础包 |
| `@adf/mcp` | `adf-mcp` stdio MCP server | 除 `@adf/cli` 外的所有基础包 |

## ESLint 9 自动守卫规则

仓库根目录 `eslint.config.mjs` 通过 `@typescript-eslint/no-restricted-imports` 强制执行上述边界：

1. **禁止越权导入内部包**：例如 `@adf/connectors`、`@adf/kb`、`@adf/ws` 三者之间严禁互相导入；`@adf/config` 与 `@adf/core` 严禁互相导入；`@adf/cli` 与 `@adf/mcp` 互不依赖。
2. **禁止跨包相对路径逃逸**：禁止使用 `../../<other-pkg>/...` 绕过包边界。
3. **`adf-kb` 轻量入口隔离**：`packages/cli/src/adf-kb.ts` 与 `packages/cli/src/commands/kb.ts` 严禁导入 `@adf/connectors`、`@adf/ws`、`@adf/match`、`@adf/mcp`，确保在 git hook 中毫秒级启动且不加载重型连接器。

提交或修改包依赖前，务必运行：

```bash
pnpm lint
pnpm typecheck
```
