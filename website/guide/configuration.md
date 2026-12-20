# 凭证与配置文件

`@adf/config` 统一管理所有路径解析、主配置文件读取、仓库覆盖配置与外部凭证加载。所有凭证**只读加载**，绝不回写到任何仓库源码或测试夹具中。

## 配置优先级

`loadConfig()` 按以下优先级解析运行时配置（高优先级覆盖低优先级）：

1. **CLI 显式参数**：`--config <path>`
2. **环境变量**：`ADF_CONFIG_PATH`、`ADF_WORKSPACE_ROOT`、`ADF_DATA_DIR` 等
3. **主配置文件**：`~/.config/adf/config.yaml`
4. **内置默认值**

## 默认路径总览

| 用途 | 默认路径 | 对应环境变量 |
| --- | --- | --- |
| 主配置文件 | `~/.config/adf/config.yaml` | `ADF_CONFIG_PATH` |
| 业务仓库工作区根目录 | `~/workspace` | `ADF_WORKSPACE_ROOT` |
| 运行时数据目录（`dataDir`） | `<workspaceRoot>/.adf` | `ADF_DATA_DIR` |
| Token 缓存目录 | `~/.cache/adf` | `ADF_CACHE_DIR` |
| Playwright 登录态目录 | `~/.config/adf/browser` | `ADF_BROWSER_DIR` |
| 禅道凭证 JSON | `~/Documents/env.json` | `ADF_ENV_JSON` |
| 蓝湖 `.env` 文件 | `~/Documents/common/.env` | `ADF_LANHU_ENV` |

## `<dataDir>` 数据目录结构

所有索引、手册、经验库、任务产物与隔离 worktree 都集中存放在 `<dataDir>`（默认为 `<workspaceRoot>/.adf`）下，**不会污染任何业务仓库的工作区**：

```text
<workspaceRoot>/
├── AGENTS.md                   # L0 多仓库总览（仅管理 <!-- adf:overview:start/end --> 区间）
└── .adf/
    ├── repos.override.yaml     # 可选：业务别名、域名、自定义 dev/login/checks 覆盖
    ├── index/
    │   ├── repos.json          # 工作区仓库清单缓存
    │   └── <repo>/             # 各仓库 L2 机器索引（pages / terms / apis / meta）
    ├── handbook/
    │   └── <repo>.md           # L1 仓库开发手册
    ├── memory/
    │   ├── matches.jsonl       # L3 历史已确认定位记录
    │   ├── module-prior.json   # 按产品/项目/模块的仓库先验概率
    │   └── lanhu-repo.json     # 蓝湖项目 PID 与仓库映射
    ├── runs/
    │   └── <runId>/            # 单次任务状态机与产物（state.json / report.md / shots/）
    ├── worktrees/
    │   └── <repo>/<taskId>/    # 隔离 git worktree
    └── eval/                   # P1.5 评测候选集、gold.jsonl 与指标存档
```

## 主配置文件（`~/.config/adf/config.yaml`）

支持字段由 `AdfConfigFileSchema`（`strict()` 模式）严格校验，未知字段会触发退出码 `2`（`CONFIG_INVALID`）：

```yaml
# 业务前端仓库所在的工作区根目录
workspaceRoot: ~/workspace

# 可选：自定义数据目录（默认 <workspaceRoot>/.adf）
# dataDir: ~/workspace/.adf

# 可选：Token 缓存与浏览器登录态目录
cacheDir: ~/.cache/adf
browserDir: ~/.config/adf/browser

# 外部凭证文件路径
credentials:
  envJson: ~/Documents/env.json
  lanhuEnv: ~/Documents/common/.env

# 可选：指定禅道默认账号（未配置时自动从当前登录用户获取）
zentao:
  me: null

# fix-bug 工作流视觉验收最大重试轮次（1 ~ 20，默认 3）
fixBug:
  maxVerifyRounds: 3
```

## 外部凭证配置

### 1. 禅道凭证（Zentao）

优先读取环境变量 `ADF_ZENTAO_URL`、`ADF_ZENTAO_USERNAME`、`ADF_ZENTAO_PASSWORD`；若未全部设置，则从 `credentials.envJson`（默认 `~/Documents/env.json`）读取 `zentao` 对象：

```json
{
  "zentao": {
    "url": "https://zentao.example.com",
    "username": "your-account",
    "password": "your-password"
  }
}
```

缺失任意字段或 URL 不合法时，CLI 会退出码 `3` 并返回 `ZENTAO_CREDENTIALS_MISSING` 或 `ZENTAO_CREDENTIALS_INVALID`。

### 2. 蓝湖凭证（Lanhu）

优先读取环境变量 `LANHU_COOKIE`；若未设置，则从 `credentials.lanhuEnv`（默认 `~/Documents/common/.env`）解析 `LANHU_COOKIE=...`。缺失时返回退出码 `3`（`LANHU_CREDENTIALS_MISSING`）。

## 仓库覆盖配置（`repos.override.yaml`）

当自动探测无法覆盖某些个性化信息（例如中文业务别名、生产/测试域名、特定启动脚本或登录态 profile）时，可在 `<dataDir>/repos.override.yaml` 中按仓库名补充覆盖（**切勿写入工具源码**）：

```yaml
demo-web:
  aliases:
    - 运营管理后台
    - 订单中心
  domains:
    - portal.example.com
  dev:
    cmd: "pnpm dev --port 5300"
    port: 5300
  login:
    profile: portal-test
  checks:
    - "pnpm lint"
    - "pnpm typecheck"
```

完整字段定义与 Zod 校验规则见 [配置文件与环境变量参考](/reference/config-schema)。
