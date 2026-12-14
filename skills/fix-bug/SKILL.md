---
name: fix-bug
description: 端到端排查并修复前端禅道 Bug 的标准工作流。当用户提供禅道 Bug 编号、链接或要求修复某个活跃禅道 Bug 时使用；全程在隔离 worktree 中完成定位、修改、静态检查、页面截图验证并输出审核报告，停在 awaiting_review 等用户确认后再决定是否 commit 与回写禅道。
---

# fix-bug — 禅道前端 Bug 自动化修复流程

> **安全约束**：必须严格遵守 `skills/adf/SKILL.md` 中的全部安全红线（严禁改主工作区、严禁 push/fetch/pull/reset/rebase、所有提交与禅道回写必须经用户明确同意后才能带 `--confirm`）。
> **无交互原则**：执行过程中不要中途停下来向用户提问；所有需要人工拍板的事项（低置信度候选、是否提交、是否回写禅道）统一写入 `report.md` 的「待确认」章节后停下。唯一例外是缺少凭证或本地业务系统登录态时，提示用户执行对应命令。

## 流程总览（支持按 `state.json` 断点续跑）

若本次任务已有 `runId`，先运行 `adf run status <runId>` 查看当前 `stage`，从对应步骤继续；否则从第 1 步开始。

---

## 第 1 步：读取总览与初始化任务目录

1. 读取工作区 L0 仓库总览：
   ```bash
   adf kb overview --md
   ```
   若提示索引缺失或过期，先执行 `adf kb refresh`。
2. 初始化任务目录（记录返回的 `runId` 与各产物绝对路径）：
   ```bash
   adf run init zentao <bugId>
   ```

## 第 2 步：拉取 Bug 详情并提取视觉证据

1. 拉取 Bug 详情并下载全部图片/附件到 `<runDir>/input`：
   ```bash
   adf zentao bug <bugId> --out-dir <runDir>/input
   ```
2. 读取 `<runDir>/input/bug.md` 并**亲自查看 `<runDir>/input/attachments/` 下的每一张图片**。
3. 将图片中识别到的信息整理为 `<runDir>/input/visual.json`（严格遵守 `VisualEvidence` 结构）：
   ```json
   {
     "urls": ["截图地址栏 URL（若不可见留空数组）"],
     "pageTitles": ["页面标题、面包屑、高亮菜单"],
     "uiTexts": ["截图里与问题直接相关的按钮、Tab、表头、表单标签"],
     "annotations": ["红框或箭头旁的批注原文"],
     "description": "一句话总结当前现象与期望效果"
   }
   ```

## 第 3 步：多信号定位与置信度判定

1. 结合视觉证据执行多信号语义召回，并将结果写入 `<runDir>/match.json`：
   ```bash
   adf match bug <bugId> --evidence <runDir>/input/visual.json --out <runDir>/match.json
   ```
2. 审阅返回结果中的 `repos`、`pages`、`files` 与 `gaps`：
   - 针对 `gaps` 或需要核实之处，用 `adf kb search "<关键词>" --repo <repo>`、`adf kb page <repo> <routePath>`、`adf kb api "<接口关键词>"` 及只读代码检索补充证据。
   - **亲自打开并阅读 Top 候选页面与子组件源码**，确认真实根因位置。
3. 在 `<runDir>/match.json` 中补充 `decision` 字段（包含 `repo`、`page`、`files`、`confidence`、`reason`、`excludedCandidates`），并推进状态：
   ```bash
   adf run status <runId> --stage matched --repo <repo> --note "置信度 0.xx"
   ```
4. **置信度闸门**：
   - 若综合置信度 `< 0.75`，**不要创建 worktree 或修改代码**；直接按报告模板生成 `<runDir>/report.md` 列出候选及理由，将状态置为 `awaiting_review` 并向用户汇报后**停下**。

## 第 4 步：创建隔离 worktree

1. 基于当前分支创建隔离工作区（默认 taskId 为 `zentao-<bugId>`）：
   ```bash
   adf ws create <repo> --task zentao-<bugId>
   ```
2. 更新任务状态（记录 `worktree` 与 `branch` 路径）：
   ```bash
   adf run status <runId> --stage workspace_ready --repo <repo> --worktree <worktreePath> --branch adf/zentao-<bugId>
   ```

## 第 5 步：阅读仓库规范与修改前复现

1. **必须先阅读**目标仓库内的 `<worktreePath>/AGENTS.md`（若存在）与对应的 L1 手册（`<dataDir>/handbook/<repo>.md`），遵守其编码风格、组件复用与文件行数约束。
2. 如需改前视觉基线，参照 `skills/verify-ui/SKILL.md` 启动 `adf ws dev zentao-<bugId>` 并截图保存至 `<runDir>/shots/before-*.png`；若页面需登录且无登录态，记录原因并跳过。

## 第 6 步：最小 diff 修复

1. 推进状态：
   ```bash
   adf run status <runId> --stage fixing --note "开始在隔离 worktree 修改代码"
   ```
2. **仅在 `<worktreePath>` 内修改代码**，遵循：
   - **最小 diff**：不顺手重构无关代码、不改无关格式化。
   - 优先复用仓库已有工具函数、常量、组件与 i18n 文案。
   - 若涉及后端接口契约，用 `adf kb api "<关键词>" --repo <repo>` 查阅封装与可选 Swagger 摘要（仅作参考）。
3. 对每个改动文件评估反向影响面：
   ```bash
   adf kb impact <repo> <changedRelFile>
   ```

## 第 7 步：静态检查（lint / type-check）

1. 推进状态并运行静态检查：
   ```bash
   adf run status <runId> --stage verifying
   adf ws check zentao-<bugId> --out <runDir>/checks.json
   ```
2. 若 `ok` 为 `false`（本次改动引入了新的 lint 或 type-check 报错）：
   - 只修复本次改动引入的问题，不要扩大范围去改存量历史错误；
   - 修完后重新运行 `adf ws check zentao-<bugId> --out <runDir>/checks.json` 直至通过。

## 第 8 步：页面截图与视觉验收（最多 `maxVerifyRounds` 轮）

1. 按 `skills/verify-ui/SKILL.md` 启动 dev server 并截取修复后画面到 `<runDir>/shots/after-*.png`：
   ```bash
   adf ws dev zentao-<bugId> --run-id <runId>
   adf ui shot "<url>" [--profile <profile>] --out <runDir>/shots/after-01.png
   ```
2. 亲自读取 `after-*.png` 与 Bug 原图及期望效果对比：
   - 若不符合期望，回到第 6 步修正，最多循环 `fixBug.maxVerifyRounds` 轮（默认 3 轮）。
   - 若页面跳转登录页且本地无对应 `<profile>` 登录态，**不要伪造或绕过登录**，在报告「未验证到的部分」中如实写明并给出 `adf ui login <profile> --url <url>` 命令。
3. 验证结束后停止 dev server 释放端口：
   ```bash
   adf ws dev-stop zentao-<bugId>
   ```

## 第 9 步：生成审核报告并停在 `awaiting_review`

1. 导出改动摘要与完整补丁：
   ```bash
   adf ws diff zentao-<bugId> --out <runDir>/diff.patch
   ```
2. 按 `templates/report.md` 结构写出 `<runDir>/report.md`（包含：问题理解、定位与排除候选、根因、改动文件与 `diff.patch` 绝对路径、静态检查与截图验证情况、`adf kb impact` 影响面、待确认清单及禅道备注草稿）。
3. 更新状态为待审核：
   ```bash
   adf run status <runId> --stage awaiting_review --note "报告已生成，等待人工审核"
   ```
4. 向用户展示 `<runDir>/report.md` 与 `<runDir>/diff.patch` 的路径及核心摘要，**停下等待用户确认**。

## 第 10 步：仅在用户明确同意后执行收尾写操作

用户审核通过并**明确同意**具体动作后，才依次执行对应带 `--confirm` 的命令：

1. 本地提交（绝不 push，提交信息统一采用 `fix(zentao#<bugId>): <简述>` 便于后续评测集回溯）：
   ```bash
   adf ws commit zentao-<bugId> --message "fix(zentao#<bugId>): <简述>" --confirm
   adf run status <runId> --stage committed
   ```
2. 沉淀 L3 经验库（仅在用户确认定位正确或验收通过后写入）：
   ```bash
   adf match confirm <bugId> --repo <repo> --page "<routePath>" --files "<file1,file2>" --confirmed-by user
   ```
3. 若用户明确同意回写禅道，将备注草稿写入 `<runDir>/comment.md` 后再执行：
   ```bash
   adf zentao comment <bugId> --file <runDir>/comment.md --confirm
   # 或直接解决 Bug：
   adf zentao resolve <bugId> --resolution fixed --comment-file <runDir>/comment.md --confirm
   adf run status <runId> --stage written_back
   ```
4. 清理隔离 worktree（已有 commit 的分支会被自动保留以便用户自行合并）：
   ```bash
   adf ws clean zentao-<bugId>
   ```
