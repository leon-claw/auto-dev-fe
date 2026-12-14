---
name: adf
description: 前端自动化开发工具 adf CLI 的总入口与安全规范。当需要查询禅道 Bug/需求、读取蓝湖设计稿、读取企业微信文档、检索前端代码知识库（页面地图/文案/API 与 Swagger 契约）、管理隔离 worktree 或排查集成环境状态时使用。
---

# adf — 前端自动化开发 CLI 总入口

`adf` 是面向多 Agent（Pi / Pi-web / Codex / Antigravity）的确定性命令行工具，只输出结构化数据与绝对文件路径；**看图、推理、决策与改代码均由 Agent 完成**。

> **调用方式**：优先直接运行 `adf`（由 `install.sh` 链接至 `~/.local/bin/adf`）；若不在 PATH 中，可使用本工具仓库内的 `<auto-dev-fe>/node_modules/.bin/adf`（或轻量知识库入口 `adf-kb`）。

## 1. 输出与退出码约定

- **stdout**：默认只输出单个 JSON 对象；需要给人阅读时传 `--md` 输出 Markdown。
- **stderr**：仅输出自动脱敏后的日志与进度。
- **文件路径**：输出中的所有路径均为绝对路径。
- **退出码**：
  - `0`：成功
  - `1`：业务或执行错误
  - `2`：参数或配置格式错误
  - `3`：需要用户操作（缺凭证、缺权限、Cookie 失效、写操作未传 `--confirm`）

## 2. 常用命令速查

| 场景 | 命令 |
| --- | --- |
| 环境自检（出错时第一步） | `adf doctor` |
| 查看 L0 仓库总览与 L1 手册路径 | `adf kb overview [repo]` |
| 构建 / 增量刷新代码知识索引 | `adf kb build [repo]` / `adf kb refresh [repo]` |
| 检索页面与中文 UI 文案 | `adf kb search "<query>" [--repo <r>] [--limit 20]` |
| 查看页面组件、子组件与接口 | `adf kb page <repo> <routePath>` |
| 查询前端 API 封装与可选 Swagger 契约 | `adf kb api "<query>" [--repo <r>] [--include-unlinked]` |
| 查看索引覆盖率与过期状态 | `adf kb stats` |
| 分析文件反向依赖与受影响页面 | `adf kb impact <repo> <file>` |
| 语义匹配定位（结合可选视觉证据） | `adf match bug <id> [--evidence <json>] [--out <path>]` |
| 将确认的定位写入 L3 经验库 | `adf match confirm <id> --repo <r> --files a,b [--page <route>]` |
| 评测集构建与文本召回评测 | `adf eval build` / `adf eval match` |
| 初始化与推进任务状态机 | `adf run init <type> <ref>` / `adf run status <runId> [--stage <s>]` |
| 发现工作区仓库与推断配置 | `adf ws repos [--refresh]` |
| 隔离 worktree 全生命周期 | `adf ws create <repo> --task <id>` / `list` / `diff` / `check` / `clean` |
| 启停隔离 dev server | `adf ws dev <taskId>` / `adf ws dev-stop <taskId>` |
| 本地提交（需用户同意后加 `--confirm`） | `adf ws commit <taskId> --message "<msg>" --confirm` |
| 本地页面登录态与截图 | `adf ui login <profile> --url <url>` / `adf ui shot <url> [--profile <p>]` |
| 禅道当前用户 / 产品 / 项目 | `adf zentao me` / `products` / `projects` |
| 列出指派给我的活跃 Bug | `adf zentao bugs --mine --status active` |
| 拉取单个 Bug（转 Markdown 并下载截图） | `adf zentao bug <id> [--no-download] [--out-dir <dir>]` |
| 回写禅道（需用户同意后加 `--confirm`） | `adf zentao comment <id> --file <md> --confirm` / `resolve <id> --resolution fixed --confirm` |
| 读取蓝湖设计稿信息 | `adf lanhu design "<url>"` |
| 读取企业微信文档 | `adf wecom doc "<url>"` |

任何子命令均可附加 `--help` 查看完整参数说明。

## 3. 安全红线（所有 Skill 必须遵守）

1. **严禁修改业务仓库主工作区**：任何代码修改只能在隔离的 worktree（`adf ws create` 创建）中进行。
2. **禁止危险 Git 写操作**：不执行 `git push`、`git fetch`、`git pull`、`git reset --hard`、`git rebase` 或强制删分支。
3. **写操作双闸门（`--confirm`）**：本地 `commit`、禅道回写（comment / resolve）必须等待用户明确同意后才能附带 `--confirm` 执行；未带 `--confirm` 时仅做 dry-run（退出码 `3`，`CONFIRM_REQUIRED`）。
4. **凭证与隐私保护**：不得打印、复制或向任何仓库/测试夹具/报告写入 Cookie、Token、密码或真实个人数据；禅道截图与附件仅保留在 `.adf/runs/` 中，严禁上传。
5. **外部文件边界**：修改业务仓库 `.git/hooks`，或改动工作区根 `AGENTS.md` 中 `<!-- adf:overview:start -->` 与 `<!-- adf:overview:end -->` 之外的内容，必须先征得用户同意。
6. **Swagger 仅作参考**：`adf kb api` 返回的 Swagger/OpenAPI 契约（如存在）仅作重要参考，可能缺网关前缀或有少量描述偏差，最终以代码封装与联调结果为准。

## 4. 出错排查流程

1. 先运行 `adf doctor` 检查各项依赖、凭证与远端连通性。
2. 若退出码为 `3`：按返回 JSON 中的 `error.code` 与 `error.hint` 提示用户补齐凭证、刷新 Cookie、申请权限或确认写操作，**不要自行绕过或猜测**。
3. 若提示知识库索引过期或缺失：运行 `adf kb refresh`（或 `adf kb build`）。
