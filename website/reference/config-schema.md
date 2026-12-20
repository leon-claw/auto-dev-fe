# 配置文件与环境变量

本页列出 `@adf/config` 中所有由 `zod` 严格校验的配置 Schema 与支持的环境变量。

## 环境变量一览

| 环境变量 | 覆盖对象 | 默认值（未设置时） |
| --- | --- | --- |
| `ADF_CONFIG_PATH` | 主配置文件路径 | `~/.config/adf/config.yaml` |
| `ADF_WORKSPACE_ROOT` | 业务仓库工作区根目录 | `~/workspace` |
| `ADF_DATA_DIR` | 运行时数据目录（索引、手册、runs、worktrees） | `<workspaceRoot>/.adf` |
| `ADF_CACHE_DIR` | Token 缓存目录 | `~/.cache/adf` |
| `ADF_BROWSER_DIR` | Playwright 登录态 `storageState` 目录 | `~/.config/adf/browser` |
| `ADF_ENV_JSON` | 禅道凭证 JSON 文件路径 | `~/Documents/env.json` |
| `ADF_LANHU_ENV` | 蓝湖 `.env` 文件路径 | `~/Documents/common/.env` |
| `ADF_ZENTAO_URL` | 禅道站点 URL（直接提供凭证，跳过文件读取） | - |
| `ADF_ZENTAO_USERNAME` | 禅道登录账号 | - |
| `ADF_ZENTAO_PASSWORD` | 禅道登录密码 | - |
| `LANHU_COOKIE` | 蓝湖登录 Cookie（优先于 `lanhuEnv` 文件） | - |

::: tip 路径中的 `~` 展开
`expandHome()` 会自动将路径开头的 `~` 或 `~/` 展开为当前用户主目录的绝对路径。
:::

## 主配置文件 Schema（`config.yaml`）

`AdfConfigFileSchema` 使用 `.strict()` 模式，**不允许存在未定义的顶层字段**。

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `workspaceRoot` | `string` | 否 | `~/workspace` | 前端仓库工作区根目录 |
| `dataDir` | `string` | 否 | `<workspaceRoot>/.adf` | 索引、手册、runs、worktrees 存放目录 |
| `cacheDir` | `string` | 否 | `~/.cache/adf` | 缓存目录（含 `zentao-token.json`） |
| `browserDir` | `string` | 否 | `~/.config/adf/browser` | 浏览器登录态目录 |
| `credentials.envJson` | `string` | 否 | `~/Documents/env.json` | 禅道凭证 JSON 路径 |
| `credentials.lanhuEnv` | `string` | 否 | `~/Documents/common/.env` | 蓝湖 `.env` 文件路径 |
| `zentao.me` | `string \| null` | 否 | `null` | 默认禅道账号覆盖 |
| `fixBug.maxVerifyRounds` | `integer (1..20)` | 否 | `3` | `fix-bug` 视觉验收最大重试轮次 |

## 仓库覆盖文件 Schema（`repos.override.yaml`）

位于 `<dataDir>/repos.override.yaml`，顶层键为工作区下的仓库名，每项由 `RepoOverrideEntrySchema`（`.strict()`）校验：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `aliases` | `string[]` | 业务中文别名（参与语义定位 S2 信号匹配） |
| `domains` | `string[]` | 业务部署域名列表（参与 S1 URL 匹配） |
| `dev.cmd` | `string` | 自定义开发服务启动命令 |
| `dev.port` | `integer (1..65535)` | 默认启动端口（若被占用仍会自动顺延） |
| `dev.mode` | `string` | 启动模式标记 |
| `login.profile` | `string` | 推荐使用的 `adf ui login <profile>` 名称 |
| `checks` | `string[]` | 自定义静态检查命令列表（替代或补充自动探测的 lint / type-check） |

## 外部凭证文件格式

::: code-group

```json [~/Documents/env.json（禅道）]
{
  "zentao": {
    "url": "https://zentao.example.com",
    "username": "your-account",
    "password": "your-password"
  }
}
```

```ini [~/Documents/common/.env（蓝湖）]
LANHU_COOKIE="session=your-cookie-value"
```

:::
