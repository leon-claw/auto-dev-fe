# 隔离 Worktree 与任务状态机

为了做到**多任务并行不互踩、主工作区零污染、中断后可断点续跑**，`@adf/ws` 与 `@adf/core` 分别管理隔离 Git Worktree 生命周期与 `.adf/runs/<runId>/` 任务状态机。

## 隔离 Worktree 生命周期

### 1. 创建与分支规则

```bash
adf ws create demo-web --task zentao-1001
```

- 在 `.adf/worktrees/demo-web/zentao-1001/` 创建独立 git worktree；
- 分支名固定为 `adf/<taskId>`（如 `adf/zentao-1001`），基于仓库当前分支切出；
- **绝不执行** `git fetch` / `git pull`，也**绝不修改**主工作区任何文件；
- 默认自动安装依赖（传入 `--no-install` 可跳过）。

### 2. 开发服务与静态检查

- **启动隔离 dev server**：`adf ws dev zentao-1001 --run-id <runId>` 从端口 `5300` 起自动探测空闲端口，支持 `--app <app>` 匹配 monorepo 子应用 `dev:<app>` 脚本，就绪超时默认 `120000` ms，日志写入 `<runDir>/dev.log`。
- **停止服务**：`adf ws dev-stop zentao-1001` 会回收后台进程并确认 `portReleased: true`。
- **静态检查**：`adf ws check zentao-1001 --out <runDir>/checks.json` 在隔离 worktree 内执行 lint 与 type-check，并区分**本次改动引入的问题**与**仓库存量历史诊断**。

### 3. 本地提交与安全清理

- **本地提交**：`adf ws commit zentao-1001 --message "fix(zentao#1001): 修复 Tab 切换未刷新" --confirm`（仅本地 commit，绝不 push）。
- **清理规则**：`adf ws clean zentao-1001` 会先停止关联 dev server 再移除 worktree。**仅当分支上没有新增提交时才自动删除 `adf/<taskId>` 分支；若已有本地提交，则保留分支以便用户后续 review 与合并。**

## 任务状态机（`adf run`）

每次任务通过 `adf run init <type> <ref>` 初始化，生成唯一 `runId`（默认 `<type>-<ref>-<YYYYMMDDTHHMM>`）及标准产物目录：

```text
.adf/runs/<runId>/
├── state.json            # 状态机与历史记录（stage / history / repo / worktree / branch）
├── input/
│   ├── bug.json          # 禅道原始结构化 Bug 数据
│   ├── bug.md            # 转换后的 Markdown Bug 详情
│   ├── visual.json       # Agent 看图整理的 VisualEvidence
│   └── attachments/      # 下载的 Bug 截图与附件
├── match.json            # 多信号匹配结果与 decision 决策记录
├── diff.patch            # 隔离 worktree 完整补丁
├── checks.json           # lint 与 type-check 结果
├── dev.log               # 隔离 dev server 运行日志
├── shots/                # Playwright 改前/改后截图（before-*.png / after-*.png）
└── report.md             # 供人工审核的完整报告
```

### 状态流转（`RUN_STAGES`）

```mermaid
stateDiagram-v2
  [*] --> fetched : adf run init
  fetched --> matched : 定位完成
  matched --> awaiting_review : 置信度 < 0.75
  matched --> workspace_ready : adf ws create
  workspace_ready --> fixing : 开始修改代码
  fixing --> verifying : adf ws check & verify-ui
  verifying --> fixing : 验收未通过（<= maxVerifyRounds）
  verifying --> awaiting_review : 生成 report.md 并停下
  awaiting_review --> committed : 用户同意后 ws commit --confirm
  committed --> written_back : 用户同意后 zentao comment/resolve --confirm
  fetched --> failed
  matched --> failed
  fixing --> failed
  verifying --> failed
```

::: tip 断点续跑
只要任务已经有 `runId`，Agent 可以随时调用 `adf run status <runId>` 读取 `state.json` 的当前 `stage` 与已有产物列表，从中断的步骤继续执行而无需从头拉取数据。
:::
