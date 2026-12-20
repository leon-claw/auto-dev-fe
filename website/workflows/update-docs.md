# 文档同步维护（`update-docs`）

::: tip 已封装为内置 Skill
本维护流程已沉淀为仓库内置 Skill `skills/update-docs/SKILL.md`，运行 `./scripts/install.sh` 即可自动安装到 Antigravity、Codex 与 Pi。
:::

`website/` 文档站独立于 `docs/` 目录（`docs/DESIGN.md`、`docs/PROGRESS.md`、`docs/link-integrations.md` 为 gitignored 内部笔记），专门面向使用者与贡献者对外/对内提供清晰可读的工程文档。每次修改代码、CLI 参数、MCP 工具或 Skills 时，请按本规范同步更新文档站，避免文档腐化。

## 代码变更与文档映射表

当 `git diff` 涉及以下源码路径时，检查并同步对应的 VitePress 页面：

| 源码改动路径 | 需同步更新的文档页面 |
| --- | --- |
| `packages/cli/src/adf.ts` / `adf-kb.ts` / `commands/*.ts` | [CLI 命令参考](/reference/cli) 及相关指南页 |
| `packages/mcp/src/server.ts` | [MCP Server 工具参考](/reference/mcp) |
| `packages/config/src/*.ts` | [配置文件与环境变量参考](/reference/config-schema)、[凭证与配置文件](/guide/configuration) |
| `packages/core/src/errors.ts` / `output.ts` / `redact.ts` / `runs.ts` | [退出码、错误码与输出约定](/reference/exit-codes)、[安全红线与双闸门](/guide/security)、[隔离 Worktree 与任务状态机](/guide/worktree-and-runs) |
| `packages/kb/src/**` | [四层代码知识库（L0–L3）](/guide/knowledge-base)、[仓库探测与知识提取器](/architecture/extractors) |
| `packages/match/src/**` | [多信号语义定位（S1–S6）](/guide/semantic-matching)、[离线测试与评测基准](/architecture/testing-and-eval) |
| `packages/ws/src/**` | [隔离 Worktree 与任务状态机](/guide/worktree-and-runs) |
| `skills/*/SKILL.md` | [工作流目录（`website/workflows/*.md`）](/workflows/fix-bug) |
| `adapters/**` / `scripts/install.sh` | [快速开始](/guide/getting-started)、[多 Agent 接入](/guide/agents) |
| `eslint.config.mjs` / `packages/*/package.json` | [Monorepo 架构与包边界](/architecture/overview) |

## 文档编写与脱敏检查清单

每次更新文档后，必须核对以下条目：

1. **严禁引入敏感数据或内部硬编码**：
   - 不包含任何真实业务仓库名、内网 IP、内部测试域名、真实禅道 Bug 编号、Token、Cookie、密码或个人数据；
   - 不直接从 gitignored 的 `docs/DESIGN.md` / `docs/PROGRESS.md` / `docs/link-integrations.md` 复制内部网址或业务细节。
2. **所有命令与参数名必须源自真实源码**：
   - 新增或修改的 CLI 参数可用 `./node_modules/.bin/adf <cmd> --help` 交叉核实；
   - MCP 工具名、参数名与 `readOnlyHint` 严格对应 `packages/mcp/src/server.ts`。
3. **验证构建、死链与代码规范**：

```bash
# 1. 构建静态文档站并校验所有内部链接（ignoreDeadLinks: false）
pnpm docs:build

# 2. 检查 ESLint 规范（涵盖 website/.vitepress/）
pnpm lint
```
