# 实施决策记录

本页汇总 `auto-dev-fe` 架构与工程实施过程中的公开关键决策。

## DEC-001：`@adf/config` 与 `@adf/core` 保持互相无依赖

- **背景**：架构边界要求 `@adf/config` 与 `@adf/core` 都不依赖任何其他内部包，但配置加载异常需要复用 `@adf/core` 的统一错误格式化与退出码 `3` 规范。
- **决策**：`@adf/config` 内部定义轻量 `ConfigError`（携带 `code`、`message`、`hint`、`exitCode: 3` 字段），`@adf/core` 的 `toAdfError()` / `isAdfErrorLike()` 通过结构化鸭子类型识别任何包含 `{ code, message, exitCode }` 的错误对象。双方无需互相引入，严格保持零内部依赖。

## DEC-002：ESLint 9 Flat Config 强制包依赖边界

- **决策**：在根目录 `eslint.config.mjs` 中使用 `@typescript-eslint/no-restricted-imports`，按 `packages/<pkg>/src/**/*.ts` 精确禁止越权 `@adf/*` 导入及 `../` 跨包相对路径导入；同时对 `packages/cli/src/adf-kb.ts` 与 `packages/cli/src/commands/kb.ts` 单独禁止引入 `@adf/connectors`、`@adf/ws`、`@adf/match`、`@adf/mcp`，保证 `adf-kb` 轻量化运行。

## DEC-003：只读 API 契约与可选 Swagger 对齐

- **决策**：不改动任何业务仓库源码。`adf kb` 扫描 `**/api/**/*.{ts,js}` 与可选的 `*swagger*.json` / `*openapi*.json`，按路径后缀对齐网关前缀，支持 `adf kb api` 按需展开查询；未被引用的 Swagger 接口与常规页面检索隔离，避免污染页面召回。

## DEC-004：VitePress 文档站独立置于 `website/`

- **背景**：仓库根目录 `docs/` 下的 `DESIGN.md`、`PROGRESS.md`、`link-integrations.md` 包含内部研发上下文并被 `.gitignore` 忽略。
- **决策**：将面向使用者与开发者的 VitePress 文档站独立放置于 `website/` 目录，既与内部草稿完全隔离（防止误泄露），也不与 `pnpm-workspace.yaml`（`packages/*`）冲突；文档中所有仓库名、域名、Bug 编号与凭证均使用脱敏示例。
