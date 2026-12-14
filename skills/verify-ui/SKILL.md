---
name: verify-ui
description: 前端隔离 worktree 的本地页面启动、登录态复用、Playwright 截图与视觉验收流程。当需要在本地启动前端 dev server、处理业务登录态、对修改前后页面截图并对比界面状态或排查白屏/接口报错时使用。
---

# verify-ui — 前端页面启动与视觉截图验收流程

> **安全约束**：遵守 `skills/adf/SKILL.md`。严禁把登录后的 `storageState` 文件、Cookie 或任何个人数据复制到业务仓库、工具仓库或报告正文中；截图文件仅保存在 `.adf/runs/<runId>/shots/`。

## 第 1 步：启动隔离 worktree 的 dev server

1. 确认目标 worktree 存在：
   ```bash
   adf ws list
   ```
2. 启动开发服务（自动从 5300 起探测空闲端口，日志写入指定任务目录的 `dev.log`，超时 120 秒）：
   ```bash
   adf ws dev <taskId> --run-id <runId>
   ```
   - monorepo 场景下需要指定子应用时，可补充 `--app <app>` 或 `--port <port>`。
   - 记录返回的 `url`（如 `http://127.0.0.1:5300/`）。

## 第 2 步：无头截图与运行态诊断

1. 对目标页面执行 Playwright 截图（默认视口 `1440x900`，自动禁用 CSS 动画并收集 console 错误与失败请求）：
   ```bash
   adf ui shot "<targetUrl>" --out <runDir>/shots/<name>.png [--profile <profile>] [--selector "<css>"] [--wait-for "<css>"] [--wait-ms 800]
   ```
2. 检查返回 JSON 中的诊断字段：
   - `redirectedToLogin`: 是否被前端路由守卫重定向至登录页。
   - `consoleErrors` / `pageErrors`: 运行时 JS 报错。
   - `failedRequests`: 失败或超时的后端请求（状态码 ≥ 400 或网络中断）。

## 第 3 步：处理业务登录态（仅在 `redirectedToLogin: true` 时）

1. 检查 `.adf/repos.override.yaml` 或仓库 L1 手册是否配置了推荐的 `<profile>` 名称；若本地已有 `~/.config/adf/browser/<profile>.json`（或 `<dataDir>/auth/<profile>.json`），带上 `--profile <profile>` 重试 `adf ui shot`。
2. 若仍被重定向至登录页或尚无登录态文件：
   - **不要尝试自动化破解验证码或硬编码账号密码**。
   - 告知用户在本地终端执行以下命令，在弹出的 Chromium 窗口中手动完成登录并按回车保存会话态：
     ```bash
     adf ui login <profile> --url "<loginOrEntryUrl>"
     ```
   - 若当前处于无交互的 `fix-bug` 流程中，跳过截图步骤并在 `report.md` 的「未验证到的部分」中写明缺失 `<profile>` 登录态及上述登录命令。

## 第 4 步：视觉对比与常见问题排查

亲自用读图工具打开 `<runDir>/shots/<name>.png`，逐项核对：
1. **现象是否消除、期望元素是否就位**（如默认激活 Tab、文案、间距、数据渲染）。
2. **是否引入新的布局错位或控制台报错**。
3. **常见异常排查**：
   - **端口冲突**：`adf ws dev` 会自动顺延空闲端口；若上次异常退出残留进程，先执行 `adf ws dev-stop <taskId>` 再重启。
   - **白屏 / Vite 启动失败**：查看 `<runDir>/dev.log` 与 `consoleErrors`，常见原因为缺少 `.env.local` 或未入库本地配置文件，或 Node / 依赖版本不匹配。
   - **接口 401/502 或内网不可达**：记录在 `failedRequests` 中；若仅为纯前端静态状态/UI 逻辑，可结合组件源码与静态检查综合说明已验证边界与未验证边界。

## 第 5 步：回收 dev server

验收完成后**务必**停止后台开发服务并确认 `portReleased: true`：
```bash
adf ws dev-stop <taskId>
```
