# auto-dev-fe (`adf`)

多 Agent 通用（Pi、Pi-web、Codex、Antigravity）的前端自动化开发 CLI 与 Skills 套件，打通禅道、蓝湖、企业微信文档与本地前端代码仓库。

详细设计见 [docs/DESIGN.md](./docs/DESIGN.md)，外部系统接入调研见 [docs/link-integrations.md](./docs/link-integrations.md)。

## 环境要求

- Node.js >= 22
- pnpm >= 10
- macOS / Linux（不要使用需要 `/usr/local` 写权限的全局安装，直接使用本仓库 `node_modules/.bin`）

## 安装与构建

```bash
pnpm install
pnpm build
pnpm test
pnpm lint
```

构建完成后可通过本仓库的二进制入口运行：

```bash
./node_modules/.bin/adf --help
./node_modules/.bin/adf-kb --help
./node_modules/.bin/adf-mcp
```

开发模式也可通过 `tsx` 直接运行：

```bash
pnpm adf --help
pnpm adf-kb --help
```

## 包结构

| 包 | 说明 |
| --- | --- |
| `@adf/config` | 凭证与配置加载、路径常量 |
| `@adf/core` | 错误类型、退出码、JSON/Markdown 输出、脱敏日志、子进程封装 |
| `@adf/connectors` | 禅道 REST v1、蓝湖（`mcp-lanhu` 客户端）、企业微信（`wecom-cli` 封装） |
| `@adf/kb` | 通用代码知识提取（页面地图、文案索引、API 契约与可选 Swagger 对齐）、混合检索与增量更新 |
| `@adf/ws` | 仓库自动发现、隔离 worktree、dev server、检查与本地提交 |
| `@adf/match` | 语义匹配召回、经验库与评测 |
| `@adf/cli` | `adf` 与轻量级 `adf-kb` CLI 入口 |
| `@adf/mcp` | `adf-mcp` stdio MCP server |

## 常用脚本

- `pnpm build`：全量构建所有包及单文件 CLI 入口
- `pnpm test`：运行离线单元测试（不访问网络）
- `pnpm lint`：检查代码规范与包依赖边界规则
- `pnpm typecheck`：全量 TypeScript 类型检查
- `pnpm smoke`：手动联网冒烟检查（需要本机凭证）
