# CLI 命令参考（`adf` / `adf-kb`）

`auto-dev-fe` 提供两个命令行入口：

- **`adf`**：完整 CLI，涵盖诊断、禅道、蓝湖、企业微信、知识库、语义匹配、评测、隔离工作区、UI 截图与任务状态机。
- **`adf-kb`**：轻量级知识库入口（**不加载** `@adf/connectors`、`@adf/ws`、`@adf/match`、`@adf/mcp`），适合在 git hook 中快速执行增量索引刷新。

## 全局选项

```bash
adf [options] [command]
adf-kb [options] <subcommand>
```

| 选项 | 说明 | 默认值 |
| --- | --- | --- |
| `-V, --version` | 输出版本号（`0.1.0`） | - |
| `--md` | 以人类可读的 Markdown 格式输出（默认输出单个 JSON 对象） | `false` |
| `--config <path>` | 指定自定义配置文件路径 | `~/.config/adf/config.yaml` |
| `-h, --help` | 显示命令帮助 | - |

---

## `adf doctor` <Badge type="tip" text="只读" />

并行检查 Node、禅道、蓝湖、企业微信、Git 远端、知识索引与 Playwright 环境状态。

```bash
adf doctor [--timeout <ms>]
```

| 选项 | 说明 | 默认值 |
| --- | --- | --- |
| `--timeout <ms>` | 单项检查超时毫秒数 | `8000` |

---

## `adf zentao`

禅道 REST v1 接口封装。

| 子命令 | 性质 | 说明与参数 |
| --- | --- | --- |
| `adf zentao me` | <Badge type="tip" text="只读" /> | 获取当前登录的禅道用户信息 |
| `adf zentao products` | <Badge type="tip" text="只读" /> | 列出禅道全部产品 |
| `adf zentao projects` | <Badge type="tip" text="只读" /> | 列出禅道全部项目 |
| `adf zentao bugs` | <Badge type="tip" text="只读" /> | 列出并本地过滤 Bug：`--mine`（跨全部产品与项目聚合去重）、`--status <status>`（如 `active` / `resolved` / `closed`）、`--product <id>`、`--project <id>`、`--limit <n>` |
| `adf zentao bug <id>` | <Badge type="tip" text="只读" /> | 获取单个 Bug 详情，转换 steps 为 Markdown 并下载图片/附件；支持 `--no-download`、`--out-dir <dir>`（默认 `<dataDir>/runs/zentao-<id>/`） |
| `adf zentao comment <id>` | <Badge type="danger" text="需 --confirm" /> | 向 Bug 添加备注：`--file <md>`（必填，备注正文文件路径）、`--confirm` |
| `adf zentao resolve <id>` | <Badge type="danger" text="需 --confirm" /> | 解决 Bug：`--resolution <resolution>`（`fixed` \| `bydesign` \| `duplicate` \| `external` \| `notrepro` \| `postponed` \| `willnotfix` \| `tostory`，默认 `fixed`）、`--comment-file <md>`、`--resolved-build <build>`（默认 `trunk`）、`--duplicate-bug <id>`、`--assigned-to <account>`、`--confirm` |

---

## `adf lanhu` 与 `adf wecom`

| 子命令 | 性质 | 说明与参数 |
| --- | --- | --- |
| `adf lanhu design <url>` | <Badge type="tip" text="只读" /> | 通过本地 `mcp-lanhu` 读取蓝湖设计稿/画板基本信息；支持 `--mode <mode>`（`list` \| `analyze` \| `tokens` \| `slices`，默认 `list`）、`--design-names <names>`（默认 `all`） |
| `adf wecom doc <urlOrDocId>` | <Badge type="tip" text="只读" /> | 解析企业微信文档链接中的完整 `docid` 并调用本地 `wecom-cli` 导出正文路径；支持 `--content-type <type>`（`markdown` \| `text` \| `ooxml`，默认 `markdown`） |

---

## `adf kb`（同时支持 `adf-kb`）

代码知识库：构建索引、混合检索、页面详情、API 契约与覆盖率统计。

| 子命令 | 说明与参数 |
| --- | --- |
| `adf kb build [repo]` | 全量构建全部或指定仓库的代码知识索引（页面地图、文案、API 与可选 Swagger 关联） |
| `adf kb refresh [repo]` | 增量刷新全部或指定仓库的代码知识索引（无变更则跳过） |
| `adf kb overview [repo]` | 输出 L0 仓库总览（`AGENTS.md` 标记区间）以及 L1 仓库手册绝对路径 |
| `adf kb search <query>` | 混合检索页面地图与中文文案索引（BM25 + 中文 bigram）；支持 `--repo <repo>`、`--limit <n>`（默认 `20`） |
| `adf kb page <repo> <routePath>` | 查看指定仓库中某个路由（或页面 ID）的完整组件、2 层子组件与 API 详情 |
| `adf kb api <query>` | 按路径、函数名或中文说明查询 API 封装及关联的 Swagger 契约局部展开；支持 `--repo <repo>`、`--limit <n>`（默认 `10`）、`--include-unlinked` |
| `adf kb impact <repo> <file>` | 分析谁引用了指定文件及受影响页面（优先读取 `graphify-out/graph.json`，无则单层 import 反向扫描） |
| `adf kb stats` | 输出每个仓库的索引覆盖率（页面数、标题覆盖率、文案数、API 与 Swagger 关联数与是否过期） |

---

## `adf match`

语义匹配与 L3 经验库：综合 S1～S6 信号定位仓库、页面与文件。

| 子命令 | 性质 | 说明与参数 |
| --- | --- | --- |
| `adf match bug <id>` | <Badge type="tip" text="只读" /> | 对指定禅道 Bug 结合文本与可选视觉证据 JSON 做多信号召回打分；支持 `--evidence <jsonPath>`、`--out <path>` |
| `adf match confirm <id>` | <Badge type="warning" text="写记忆库" /> | 将已确认或验收通过的 Bug 定位结果写入 L3 经验库并更新 `module-prior.json`；必填 `--repo <repo>`、`--files <files>`（逗号分隔），可选 `--page <route>`、`--confirmed-by <by>`（`user` \| `agent-verified`，默认 `user`） |

---

## `adf eval`

评测基准构建与文本召回指标评估（P1.5）。

| 子命令 | 说明与参数 |
| --- | --- |
| `adf eval build` | 拉取近 12 个月已解决/已关闭禅道 Bug 并关联各仓库候选提交，生成 `candidates.jsonl` 与 `authors.json` 草稿；支持 `--months <n>`（默认 `12`）、`--limit <n>`、`--out <path>`、`--authors <path>` |
| `adf eval match` | 对 `gold.jsonl` 运行纯文本语义匹配，计算 `Repo Top-1` / `Page Top-3` / `File Top-5` 命中率并存档对比；支持 `--gold <path>`、`--results-dir <dir>` |

---

## `adf ws`

工作区管理：仓库自动发现与隔离 worktree 操作。

| 子命令 | 性质 | 说明与参数 |
| --- | --- | --- |
| `adf ws repos` | <Badge type="tip" text="只读" /> | 扫描工作区下所有 git 仓库，自动推断类型、包管理器、脚本、域名与子应用结构；支持 `--refresh` |
| `adf ws create <repo>` | <Badge type="warning" text="建隔离区" /> | 创建隔离 git worktree（分支 `adf/<taskId>`），不修改主工作区、不 fetch/pull；必填 `--task <taskId>`，可选 `--base <branch>`、`--no-install` |
| `adf ws list` | <Badge type="tip" text="只读" /> | 列出当前由 `adf` 创建的全部隔离 worktree 及状态 |
| `adf ws clean <taskId>` | <Badge type="warning" text="清理" /> | 停止服务并移除指定任务的 worktree（仅无新提交时删除分支，有提交时保留分支）；支持 `--repo <repo>` |
| `adf ws diff <taskId>` | <Badge type="tip" text="只读" /> | 生成隔离 worktree 的改动摘要与完整 `diff.patch` 文件；支持 `--repo <repo>`、`--out <path>` |
| `adf ws check <taskId>` | <Badge type="tip" text="只读" /> | 在隔离 worktree 内运行 lint 与 type-check，区分新增问题与存量问题；支持 `--repo <repo>`、`--out <path>` |
| `adf ws dev <taskId>` | <Badge type="warning" text="启服务" /> | 后台启动隔离 worktree 的 dev server（从 5300 起分配空闲端口）；支持 `--repo <repo>`、`--port <port>`、`--app <app>`、`--run-id <runId>`、`--timeout <ms>`（默认 `120000`） |
| `adf ws dev-stop <taskId>` | <Badge type="warning" text="停服务" /> | 停止隔离 worktree 正在运行的 dev server 并确认释放端口；支持 `--repo <repo>` |
| `adf ws commit <taskId>` | <Badge type="danger" text="需 --confirm" /> | 在隔离分支本地提交改动（不 push）；必填 `--message <msg>`，可选 `--repo <repo>`、`--confirm` |

---

## `adf ui`

Playwright 浏览器登录态管理与页面无头截图（针对被测业务前端）。

| 子命令 | 说明与参数 |
| --- | --- |
| `adf ui login <profile>` | 打开可见 Chromium 浏览器，手动完成业务系统登录后按回车保存 `storageState`（文件权限 `600`）；必填 `--url <url>` |
| `adf ui shot <url>` | 无头截取页面或局部元素 PNG（自动关闭 CSS 动画）；支持 `--profile <profile>`、`--viewport <WxH>`（默认 `1440x900`）、`--selector <css>`、`--wait-for <css>`、`--wait-ms <ms>`、`--out <path>`、`--full-page` |

---

## `adf run`

任务目录与断点续跑状态机（`.adf/runs/<runId>/`）。

| 子命令 | 说明与参数 |
| --- | --- |
| `adf run init <type> <ref>` | 初始化单次任务目录结构（`state.json`、`input/`、`shots/`），返回 `runId` 与产物路径；支持 `--run-id <runId>`、`--note <note>` |
| `adf run status <runId>` | 查询或推进任务状态；支持 `--stage <stage>`（`fetched` \| `matched` \| `workspace_ready` \| `fixing` \| `verifying` \| `awaiting_review` \| `committed` \| `written_back` \| `failed`）、`--repo <repo>`、`--worktree <path>`、`--branch <branch>`、`--note <note>` |
