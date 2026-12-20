# 多 Agent 接入

`auto-dev-fe` 在仓库 `adapters/` 目录下提供主流编码 Agent 的开箱配置，并通过 `scripts/install.sh` 一键完成跨平台安装。

## 一键安装与卸载

```bash
# 查看将创建的软链接（不修改文件系统）
./scripts/install.sh --dry-run

# 幂等安装全部 Skills、Antigravity 插件及 ~/.local/bin CLI 入口
./scripts/install.sh

# 仅移除由本脚本创建的软链接
./scripts/install.sh --uninstall
```

## 各 Agent 适配方式

::: code-group

```toml [Codex (~/.codex/config.toml)]
# Skills 由 ./scripts/install.sh 自动软链接到 ~/.codex/skills/
# 启用 adf-mcp（暴露 24 个工具，写操作默认 confirm=false 仅 dry-run）：
[mcp_servers.adf]
command = "adf-mcp"
args = []

# 若 Codex 未继承 ~/.local/bin 的 PATH，可改用仓库内的绝对路径：
# [mcp_servers.adf]
# command = "/path/to/auto-dev-fe/node_modules/.bin/adf-mcp"
# args = []
```

```text [Antigravity]
./scripts/install.sh 会自动在以下目录装配插件：
~/.gemini/config/plugins/auto-dev-fe/
├── plugin.json   -> <repo>/adapters/antigravity/plugin.json
├── README.md     -> <repo>/adapters/antigravity/README.md
└── skills/
    ├── adf         -> <repo>/skills/adf
    ├── fix-bug     -> <repo>/skills/fix-bug
    ├── kb-learn    -> <repo>/skills/kb-learn
    ├── kb-maintain -> <repo>/skills/kb-maintain
    ├── locate-code -> <repo>/skills/locate-code
    ├── update-docs -> <repo>/skills/update-docs
    └── verify-ui   -> <repo>/skills/verify-ui

无需修改 ~/.gemini/config/config.json；
如需同时以 MCP 工具调用，也可在客户端 MCP 配置中添加 adf-mcp。
```

```text [Pi / Pi-web]
Pi 不使用 MCP，直接通过 Agent Skills（SKILL.md）调用 adf / adf-kb CLI：
1. ./scripts/install.sh 将 skills/* 软链接至 ~/.pi/agent/skills/
2. 将 adf / adf-kb 软链接至 ~/.local/bin/

验证方式（在 Pi 新建会话中输入）：
> 用 adf 列出指派给我的所有 active 禅道 Bug
```

:::

## Antigravity 插件内置引导提示词

`adapters/antigravity/plugin.json` 中内置了以下 `suggestedPrompts`，方便直接触发常用能力：

- `用 adf 列出指派给我的所有 active 禅道 Bug`
- `用 adf kb search 定位某个业务页面与关联接口`
- `用 kb-maintain 刷新工作区代码知识索引并检查覆盖率`

## 如何在多 Agent 间保持一致行为

无论底层 Agent 通过 **CLI（`adf`）** 还是 **MCP（`adf-mcp`）** 调用工具，核心逻辑都来自相同的底层 TypeScript 包：

- 退出码与错误信封格式完全一致；
- 写操作在 CLI（`--confirm`）和 MCP（`confirm: true`）均受到同等双闸门保护；
- 所有输出都会先经过 `@adf/core` 的 `redactObject` / `redactString` 脱敏再返回给 Agent。
