# 快速开始

本节介绍如何构建 `auto-dev-fe`、安装多 Agent Skills 与本地命令软链接，并完成第一次代码知识库初始化。

## 环境要求

| 依赖 | 版本 / 说明 |
| --- | --- |
| **Node.js** | `>= 22` |
| **pnpm** | `>= 10`（当前工作区声明为 `pnpm@10.16.1`） |
| **操作系统** | macOS / Linux |
| **Git** | 本地可用 `git` 命令（支持 `git worktree`） |

::: tip 无需全局写入权限
本仓库约定**不使用**需要 `/usr/local` 写权限的全局安装方式。构建产物链接在本仓库 `node_modules/.bin` 下，`install.sh` 也只软链接到用户目录 `~/.local/bin/`。
:::

## 第一步：安装依赖并构建

在 `auto-dev-fe` 仓库根目录执行：

```bash
pnpm install
pnpm build
```

`pnpm build` 会按工作区拓扑顺序构建全部 8 个内部包，并执行 `scripts/link-bins.mjs` 将 `adf`、`adf-kb`、`adf-mcp` 链接至 `./node_modules/.bin/`。

可以通过以下命令验证本地测试与静态检查状态：

```bash
pnpm test
pnpm lint
pnpm typecheck
```

## 第二步：安装 Skills 与 CLI 软链接（推荐）

执行幂等安装脚本 `scripts/install.sh`：

::: code-group

```bash [预览安装操作（dry-run）]
./scripts/install.sh --dry-run
```

```bash [正式安装]
./scripts/install.sh
```

```bash [干净卸载]
./scripts/install.sh --uninstall
```

:::

`install.sh` 会自动完成三件事（全部使用符号链接，不复制源码）：

1. 将 `skills/*` 软链接到 `~/.pi/agent/skills/` 与 `~/.codex/skills/`；
2. 在 `~/.gemini/config/plugins/auto-dev-fe/` 装配 Antigravity 插件目录（`plugin.json`、`README.md` 与 `skills/*`）；
3. 将 `adf`、`adf-kb`、`adf-mcp` 软链接到 `~/.local/bin/`（请确保 `~/.local/bin` 已加入你的 `PATH`）。

## 第三步：验证 CLI 可用性

::: code-group

```bash [全局 PATH（推荐）]
adf --help
adf-kb --help
```

```bash [仓库本地二进制]
./node_modules/.bin/adf --help
./node_modules/.bin/adf-kb --help
```

```bash [开发模式（tsx）]
pnpm adf --help
pnpm adf-kb --help
```

:::

## 第四步：环境自检与首次构建知识索引

在工作区接入业务前端仓库后，按以下顺序完成首次冷启动：

```bash
# 1. 检查外部环境、凭证与工作区仓库状态
adf doctor --md

# 2. 扫描工作区 git 仓库，自动推断框架、包管理器、脚本与子应用结构
adf ws repos --refresh --md

# 3. 全量构建 L2 代码知识索引（页面地图、UI 文案、API 封装与可选 Swagger 契约）
adf kb build --md

# 4. 查看各仓库索引覆盖率统计
adf kb stats --md
```

::: warning 若 `adf doctor` 退出码为 `3`
退出码 `3` 表示**需要用户补齐凭证或权限**（例如尚未配置禅道登录凭证或蓝湖 Cookie）。请先阅读返回的 `error.hint` 并对照 [凭证与配置文件](/guide/configuration) 完成配置，再重新运行 `adf doctor`。
:::

## 下一步

- 查看 [凭证与配置文件](/guide/configuration) 配置 `~/.config/adf/config.yaml` 与外部数据源凭证。
- 查看 [多 Agent 接入](/guide/agents) 配置 Antigravity / Codex / Pi。
- 查看 [代码知识库维护（kb-maintain）](/workflows/kb-maintain) 为团队生成 L0 总览与 L1 仓库手册。
