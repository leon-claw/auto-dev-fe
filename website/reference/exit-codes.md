# 退出码、错误码与输出约定

`adf` 与 `adf-kb` 严格遵守跨 Agent 的结构化输出契约，确保任何调用方都能可靠区分成功结果、业务报错、参数错误与需要人工介入的动作。

## 流分离约定

- **stdout**：默认只输出**单个合法 JSON 对象**；传入 `--md` 时输出 Markdown。
- **stderr**：仅输出自动脱敏后的运行日志与进度提示。
- **文件路径**：输出中的所有文件路径一律为**绝对路径**。

## 退出码定义

定义于 `@adf/core/src/errors.ts`：

| 退出码 | 常量名 | 含义 | 典型场景 |
| --- | --- | --- | --- |
| `0` | `EXIT_OK` | 成功 | 查询或操作正常完成 |
| `1` | `EXIT_ERROR` | 业务或执行错误 | 任务状态文件不存在、外部接口返回异常、命令执行失败 |
| `2` | `EXIT_ARG_ERROR` | 参数或配置格式错误 | 缺少必填参数、`config.yaml` / `repos.override.yaml` 校验失败、无效 `stage`、仓库不存在 |
| `3` | `EXIT_USER_ACTION` | 需要用户操作 | 缺少凭证/权限、Cookie 失效、写操作未传入 `--confirm` |

## 错误响应信封（Error Envelope）

当退出码非 `0` 时，stdout 会输出如下统一结构（`--md` 模式下渲染为带有 `## 错误：<code>` 与 `> **提示**` 的 Markdown）：

```json
{
  "error": {
    "code": "CONFIRM_REQUIRED",
    "message": "写操作「...」需要显式传入 --confirm 才能执行（当前为 dry-run）",
    "hint": "请向用户展示将要执行的操作并获得明确同意后，再附带 --confirm 重新执行",
    "details": {
      "dryRun": true
    }
  }
}
```

## 常见错误码速查

| 错误码（`error.code`） | 退出码 | 含义与处理方式 |
| --- | --- | --- |
| `CONFIRM_REQUIRED` | `3` | 受保护的写操作未传 `--confirm`（当前仅返回 dry-run 预览），需用户明确同意后重试 |
| `CONFIG_READ_FAILED` | `3` | 无法读取 `config.yaml`，检查文件权限或 `ADF_CONFIG_PATH` |
| `CONFIG_INVALID` | `2` | `config.yaml` YAML 语法错误或 `AdfConfigFileSchema` 字段校验失败 |
| `REPOS_OVERRIDE_READ_FAILED` | `3` | 无法读取 `<dataDir>/repos.override.yaml` |
| `REPOS_OVERRIDE_INVALID` | `2` | `repos.override.yaml` 语法错误或 `ReposOverrideSchema` 校验失败 |
| `ZENTAO_CREDENTIALS_MISSING` | `3` | 缺少 `ADF_ZENTAO_*` 环境变量或 `env.json` 中的 `zentao` 字段 |
| `ZENTAO_CREDENTIALS_INVALID` | `3` | 禅道凭证格式不合法（常见为 `url` 格式错误） |
| `ZENTAO_CREDENTIALS_READ_FAILED` | `3` | 无法读取 `envJson` 文件 |
| `LANHU_CREDENTIALS_MISSING` | `3` | 未找到 `LANHU_COOKIE` 环境变量或 `lanhuEnv` 文件中的配置 |
| `REPO_NOT_FOUND` | `2` | 指定仓库名不在工作区索引中，需检查仓库名或先运行 `adf ws repos --refresh` |
| `RUN_NOT_FOUND` | `1` | 未找到 `.adf/runs/<runId>/state.json`，需先运行 `adf run init` |
| `INVALID_RUN_STAGE` | `2` | `adf run status --stage` 传入了不在 `RUN_STAGES` 列表中的阶段名 |
| `INVALID_ARGUMENT` | `2` | 传入了包含非法字符或 `..` 的标识符参数 |
