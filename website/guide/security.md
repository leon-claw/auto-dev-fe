# 安全红线与双闸门

自动化工具直接连接代码仓库、禅道与浏览器会话，因此 `auto-dev-fe` 在代码层与 Skill 规范层同时设置了严格的安全边界。

## 六条安全红线

所有 CLI 调用、MCP 工具与 `SKILL.md` 工作流必须无条件遵守以下约束：

::: danger 核心安全红线
1. **严禁修改业务仓库主工作区**：任何代码修改只能在 `adf ws create` 创建的隔离 worktree（`.adf/worktrees/<repo>/<taskId>/`）中进行。
2. **禁止危险 Git 写操作**：工具不提供且严禁执行 `git push`、`git fetch`、`git pull`、`git reset --hard`、`git rebase` 或强制删除分支。
3. **写操作双闸门（`--confirm`）**：本地 `git commit`、禅道 `comment` / `resolve` 必须等待用户明确同意后才能附带 `--confirm`（MCP 为 `confirm: true`）执行。
4. **凭证与隐私保护**：不得将任何 Cookie、Token、密码、手机号或真实个人数据写入仓库、日志、测试夹具或报告；禅道截图与附件仅保留在 `.adf/runs/` 中，严禁上传或提交。
5. **外部文件边界**：修改业务仓库 `.git/hooks`，或改动工作区根 `AGENTS.md` 中 `<!-- adf:overview:start -->` 与 `<!-- adf:overview:end -->` 之外的内容，必须先征得用户同意。
6. **Swagger 仅作参考**：`adf kb api` 返回的 Swagger/OpenAPI 契约（如存在）仅作重要参考，可能缺网关前缀或存在少量参数描述误差，最终以代码封装与联调结果为准。
:::

## 写操作双闸门（`--confirm` / `CONFIRM_REQUIRED`）

涉及真实副作用的操作均在底层调用 `requireConfirm()`（定义于 `@adf/core`）：

| 受保护写操作 | CLI 命令 | MCP 工具 |
| --- | --- | --- |
| 隔离分支本地提交 | `adf ws commit <taskId> --message "<msg>" --confirm` | `ws_commit`（`confirm: true`） |
| 禅道 Bug 添加备注 | `adf zentao comment <id> --file <md> --confirm` | `zentao_comment`（`confirm: true`） |
| 解决禅道 Bug | `adf zentao resolve <id> --resolution fixed --confirm` | `zentao_resolve`（`confirm: true`） |

**未传 `--confirm`（或 `confirm: false`）时的默认行为**：

- **不会执行任何写入**，仅生成预览载荷（`preview`）；
- CLI 以 **退出码 `3`** 退出，返回错误码 `CONFIRM_REQUIRED`：

```json
{
  "error": {
    "code": "CONFIRM_REQUIRED",
    "message": "写操作「git commit (zentao-1001)」需要显式传入 --confirm 才能执行（当前为 dry-run）",
    "hint": "请向用户展示将要执行的操作并获得明确同意后，再附带 --confirm 重新执行",
    "details": {
      "dryRun": true,
      "action": "git commit (zentao-1001)",
      "preview": { "...": "..." }
    }
  }
}
```

## 全链路自动脱敏

`@adf/core` 提供 `redactString()` 与 `redactObject()`，所有 stdout JSON / Markdown 输出、MCP 工具返回以及 stderr 日志都会自动执行脱敏处理：

- **敏感字段名脱敏**：对象中键名匹配 `token`、`cookie`、`password`、`passwd`、`secret`、`authorization`、`apikey`、`api_key`、`access_key`、`private_key`（不区分大小写）的值会被替换为 `[REDACTED]`。
- **请求头与 URL 参数脱敏**：自动掩码 `Authorization: Bearer/Basic ...`、`Token: ...`、`Cookie: ...`、`Set-Cookie: ...`、URL 查询参数（`?token=`、`?password=`、`?secret=`、`?cookie=`、`?access_token=`）以及常见环境变量赋值（如 `LANHU_COOKIE=`、`ADF_ZENTAO_PASSWORD=`、`ZENTAO_TOKEN=`）。
- **运行态明文密钥传入**：调用方可通过 `extraSecrets` 传入本次运行动态获取的密钥字符串，确保即使出现在意外异常栈中也会被替换。

## 浏览器登录态隔离

`adf ui login <profile> --url <url>` 保存的 Playwright `storageState` 文件存放在 `~/.config/adf/browser/<profile>.json`（或配置的 `browserDir`），写入时强制收紧文件权限为 `600`，且不进入任何业务仓库或工作区目录。若无有效登录态，系统不会尝试绕过登录或验证码，而是如实返回 `redirectedToLogin: true` 提示用户手动登录。
