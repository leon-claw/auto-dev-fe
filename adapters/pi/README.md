# Pi / Pi-web 适配说明

Pi 不使用 MCP，直接通过 Agent Skills（`SKILL.md`）调用 `adf` CLI。

## 安装

```bash
./scripts/install.sh
```

脚本会幂等地完成以下操作：
1. 将本仓库 `skills/*` 软链接到 `~/.pi/agent/skills/`。
2. 将 `node_modules/.bin/adf` 与 `adf-kb` 软链接到 `~/.local/bin/`（避免触碰无写权限的 `/usr/local`）。

## 验证

在 Pi 中新建会话，输入：
> 用 adf 列出指派给我的所有 active 禅道 Bug

## 卸载

```bash
./scripts/install.sh --uninstall
```
