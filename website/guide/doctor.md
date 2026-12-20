# 环境自检（`adf doctor`）

`adf doctor` 是排查环境与配置问题的第一入口。它并行检测本机运行环境、外部数据源凭证与连通性、工作区 Git 远端状态、知识库索引新鲜度以及 Playwright 浏览器可用性。

## 基本用法

```bash
# 输出结构化 JSON（供 Agent 解析）
adf doctor

# 输出易读的 Markdown 报告
adf doctor --md

# 自定义单项检查超时时间（单位 ms，默认 8000）
adf doctor --timeout 12000
```

在 MCP Server 中，对应工具为 [`adf_doctor`](/reference/mcp#adf-doctor)。

## 检查项说明

`adf doctor` 会并发执行以下检查任务：

| 检查域 | 检查内容 | 失败时常见原因 |
| --- | --- | --- |
| **Node 与基础运行环境** | Node.js 版本是否满足 `>= 22` | 系统默认 Node 版本过旧 |
| **禅道连接器（Zentao）** | 是否能加载凭证并连通禅道 REST v1 接口 | 缺少 `env.json` 或环境变量；内网/VPN 未连接；账号密码失效 |
| **蓝湖连接器（Lanhu）** | 本地 `mcp-lanhu` 可执行文件与 `LANHU_COOKIE` 凭证状态 | 未安装 `mcp-lanhu` 或 Cookie 已过期 |
| **企业微信（WeCom）** | 本地 `wecom-cli` 可用性 | 未安装或未登录 `wecom-cli` |
| **工作区 Git 远端** | 扫描 `<workspaceRoot>` 下所有仓库的 git 状态与远端可读性 | `workspaceRoot` 路径错误或目录内无 git 仓库 |
| **代码知识库（KB）** | 检查 `<dataDir>/index` 是否已构建以及是否相对于当前 `HEAD` 过期 | 首次使用尚未运行 `adf kb build`，或业务仓库有新提交未执行 `adf kb refresh` |
| **Playwright** | 本地 Chromium / Playwright 依赖是否就绪 | 尚未安装 Playwright 浏览器二进制 |

## 状态解读与退出码

- **退出码 `0`**：所有必需检查通过（或仅存在非阻塞告警）。
- **退出码 `3`**：存在需要人工介入的阻塞项（例如缺凭证、Cookie 失效或权限不足）。返回的 JSON 中会包含标准错误对象与可执行建议（`hint`）。

::: tip 给 Agent 的约定
任何 Skill 在调用 `adf` 命令遇到退出码 `3` 时，**禁止自行猜测或绕过**；应直接将 `error.code` 与 `error.hint` 展示给用户处理。若提示知识库索引缺失或过期，可先执行 `adf kb refresh`（或 `adf kb build`）。
:::
