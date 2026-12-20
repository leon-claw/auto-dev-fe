---
name: update-docs
description: 维护并同步 auto-dev-fe 的 VitePress 文档站（website/）。当修改了 CLI 命令、MCP 工具、配置 Schema、错误码、核心模块、Skills 或多 Agent 适配器，或需要新增文档页面时使用。
---

# update-docs — auto-dev-fe 文档站维护流程

> **安全与边界约束**：
> 1. 严格遵守 `skills/adf/SKILL.md` 中的全部安全红线。
> 2. **严禁**从被 `.gitignore` 忽略的内部文档（`docs/DESIGN.md`、`docs/PROGRESS.md`、`docs/link-integrations.md`）复制任何内部网址、业务仓库名、内网 IP、真实 Bug 编号或个人数据到 `website/`。
> 3. 未经用户明确同意，**不得**执行 `git commit` 或 `git push`。

---

## 场景 A：代码变更后增量同步文档

1. **检查代码改动范围**（只读）：
   ```bash
   git status --short
   git diff --stat
   ```
   若在受限环境运行，注意使用系统可用 `git` 查看变更文件列表与具体 diff。

2. **对照「源码路径 ↔ `website/` 文档页」映射表定位受影响页面**：

   | 源码改动路径 | 对应需同步的文档页 |
   | --- | --- |
   | `packages/cli/src/adf.ts` / `adf-kb.ts` / `commands/*.ts` | `website/reference/cli.md` 及对应功能指南页 |
   | `packages/mcp/src/server.ts` | `website/reference/mcp.md` |
   | `packages/config/src/*.ts` | `website/reference/config-schema.md`、`website/guide/configuration.md` |
   | `packages/core/src/errors.ts` / `output.ts` / `redact.ts` / `runs.ts` | `website/reference/exit-codes.md`、`website/guide/security.md`、`website/guide/worktree-and-runs.md` |
   | `packages/kb/src/**` | `website/guide/knowledge-base.md`、`website/architecture/extractors.md` |
   | `packages/match/src/**` | `website/guide/semantic-matching.md`、`website/architecture/testing-and-eval.md` |
   | `packages/ws/src/**` | `website/guide/worktree-and-runs.md` |
   | `skills/*/SKILL.md` | `website/workflows/*.md`（对应工作流页面） |
   | `adapters/**` / `scripts/install.sh` | `website/guide/getting-started.md`、`website/guide/agents.md` |
   | `eslint.config.mjs` / `packages/*/package.json` | `website/architecture/overview.md` |

3. **交叉核实真实源码与 CLI 输出**：
   - CLI 命令与参数变更需通过 `./node_modules/.bin/adf <cmd> --help`（或 `pnpm adf <cmd> --help`）核对参数名、默认值与描述；
   - MCP 工具变更需严格核对 `packages/mcp/src/server.ts` 中的工具名、`inputSchema` 与 `annotations.readOnlyHint`；
   - 做最小精确编辑，保持 VitePress 排版风格（`::: tip/warning/danger`、`::: code-group`、`<Badge>`、Mermaid 图）。

4. **脱敏自检与构建验证**：
   ```bash
   pnpm docs:build
   pnpm lint
   ```
   - `pnpm docs:build` 必须退出码 `0`（因 `ignoreDeadLinks: false`，可自动拦截所有站内死链）；
   - `pnpm lint` 必须退出码 `0`（验证 `website/.vitepress/` 与 monorepo 边界规则）。

---

## 场景 B：新增文档页面或调整导航结构

1. 根据 Diátaxis 四板块归属在对应目录创建 `.md` 文件：
   - 概念与入门：`website/guide/`
   - 标准操作流：`website/workflows/`
   - 命令/工具/Schema 手册：`website/reference/`
   - 内部架构与研发规范：`website/architecture/`
2. 同步更新 `website/.vitepress/config.mts` 中的 `themeConfig.sidebar`（必要时更新 `nav`）。
3. 所有站内链接遵循 `cleanUrls: true` 规范（例如 `/guide/getting-started`），不要使用占位外链。
4. 运行 `pnpm docs:build` 与 `pnpm lint` 验证通过后，向用户汇报改动文件与验证结果。
