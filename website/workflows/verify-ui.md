# 本地页面视觉验收（`verify-ui`）

`verify-ui` 规范了如何在隔离 worktree 中启动前端 dev server、处理业务系统登录态、通过 Playwright 无头截图收集运行时诊断，并在验收结束后安全回收端口。

::: danger 隐私与会话安全
严禁把登录后的 `storageState` 文件、Cookie 或任何个人数据复制到业务仓库、工具仓库或报告正文中；截图仅保存在 `.adf/runs/<runId>/shots/`。
:::

## 五步验收流程

### 第 1 步：启动隔离 worktree 的 dev server

```bash
# 确认目标 worktree 存在
adf ws list

# 启动 dev server（从 5300 起探测空闲端口，日志写入 <runDir>/dev.log，超时 120s）
adf ws dev zentao-1001 --run-id zentao-1001-20261218T1000
```

- 若为 monorepo 且需要启动特定子应用，可传入 `--app <app>`（匹配 `dev:<app>` 脚本）或指定期望端口 `--port <port>`（占用时自动顺延）；
- 记录返回的 `url`（例如 `http://127.0.0.1:5300/`）。

### 第 2 步：无头截图与运行时诊断

```bash
adf ui shot "http://127.0.0.1:5300/#/orders/list" \
  --out <runDir>/shots/after-01.png \
  --wait-for ".order-table" \
  --wait-ms 800
```

默认视口为 `1440x900`，会自动禁用 CSS 动画并收集以下运行态诊断字段：

| 字段 | 含义 |
| --- | --- |
| `redirectedToLogin` | 是否被前端路由守卫重定向至登录页 |
| `consoleErrors` | 浏览器控制台 `console.error` 输出 |
| `pageErrors` | 页面未捕获的运行时 JS 异常 |
| `failedRequests` | 状态码 `>= 400` 或网络中断的后端请求 |

### 第 3 步：处理业务登录态（当 `redirectedToLogin: true` 时）

1. 检查 `.adf/repos.override.yaml` 或 L1 手册是否配置了 `login.profile`。若 `~/.config/adf/browser/<profile>.json` 已存在，带上 `--profile <profile>` 重试 `adf ui shot`。
2. 若尚无登录态或已失效：
   - **禁止尝试绕过验证码或硬编码账号密码**；
   - 提示用户在本地终端执行以下命令，在弹出的可见 Chromium 窗口中手动完成登录并按回车保存（文件权限 `600`）：

```bash
adf ui login portal-test --url "http://127.0.0.1:5300/#/login"
```

### 第 4 步：视觉对比与常见问题排查

用读图工具亲自检查截图文件，重点确认问题现象已消除且未引入新的布局错位或报错：

- **端口冲突**：`adf ws dev` 会自动顺延空闲端口；若有历史残留进程，先执行 `adf ws dev-stop <taskId>`。
- **白屏 / 启动失败**：查看 `<runDir>/dev.log` 与 `consoleErrors`，排查是否缺少未入库的 `.env.local` 或依赖版本不匹配。
- **接口 `401`/`502` 或内网不可达**：记录在 `failedRequests` 中；若属于静态前端样式或纯客户端逻辑，在报告中如实界定已验证边界与未验证边界。

### 第 5 步：回收 dev server

验收完成后**务必**停止后台服务并确认 `portReleased: true`：

```bash
adf ws dev-stop zentao-1001
```
