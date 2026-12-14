# auto-dev-fe 开发规则

> 适用于在本仓库工作的所有 AI Agent（Pi / Pi-web / Codex / Antigravity）。设计与验收以 [docs/DESIGN.md](./docs/DESIGN.md) 为准。

## 1. 架构与包边界（硬性约束）

本仓库为 pnpm monorepo，所有核心能力都在 TypeScript 库中实现，`cli` 和 `mcp` 只做参数解析、调用和输出格式，**不写业务逻辑**：

- `@adf/config`、`@adf/core`：不依赖任何其他内部包。
- `@adf/connectors`、`@adf/kb`、`@adf/ws`：只依赖 `@adf/config` 和 `@adf/core`，**三者互不依赖**。
- `@adf/match`：依赖 `@adf/config`、`@adf/core`、`@adf/connectors`、`@adf/kb`、`@adf/ws`。
- `@adf/cli`、`@adf/mcp`：薄封装入口，互不依赖；其中 `adf-kb` 入口不得引入 `@adf/connectors`、`@adf/ws`、`@adf/match`。

边界规则由 `eslint.config.mjs` 强制检查，提交前确保 `pnpm lint` 通过。

## 2. 通用优先，禁止硬编码业务仓库（D12）

- **严禁在工具代码中硬编码任何业务仓库名、具体业务路径、特定域名或内网 IP**。
- 仓库类型（Nuxt / Vite+Vue Router / 多入口 / monorepo）、路由提取、API 与可选 Swagger 对齐必须基于通用配置文件和目录特征自动探测并可组合叠加。
- 具体业务仓库名仅允许出现在验收命令、测试记录或外部配置覆盖文件（`repos.override.yaml`）中。

## 3. 安全与凭证红线

- **不要把任何凭证、Cookie、Token、密码、手机号、真实个人数据写入本仓库、日志、`runs/` 或测试夹具**。
- 凭证只通过 `@adf/config` 从环境变量或配置指定路径只读加载；所有日志经过 `@adf/core` 自动脱敏并输出到 stderr。
- 所有外部写操作（git commit、禅道 comment/resolve）在 CLI 层强制要求 `--confirm`；未带 `--confirm` 时仅做 dry-run，退出码 `3`，错误码 `CONFIRM_REQUIRED`。
- 不提供 `git push`、`git fetch`、`git pull`、`reset --hard`、`rebase` 或强制删分支。
- 不要修改业务仓库的主工作区源码，也不要未经用户同意提交本仓库或业务仓库的 git commit。

## 4. CLI 输出约定

- stdout 只输出单个 JSON 对象；传入 `--md` 时输出 Markdown；日志与进度写到 stderr。
- 退出码约定：`0` 成功，`1` 业务错误，`2` 参数错误，`3` 需要用户操作（缺凭证、缺权限、缺 `--confirm`）。
- 输出中的所有文件路径一律使用绝对路径。

## 5. 代码质量与测试

- TypeScript ESM + `strict: true`，所有外部响应、配置、索引文件均用 `zod` 校验。
- 单元测试（`pnpm test`）**严禁访问网络**，必须使用 `tests/fixtures/` 中脱敏后的夹具或临时样例目录。
- 每完成一个阶段任务后，同步在 [docs/PROGRESS.md](./docs/PROGRESS.md) 记录完成时间、验证命令与脱敏输出；设计中未覆盖或与环境冲突的决策记录在 [docs/DECISIONS.md](./docs/DECISIONS.md)。
