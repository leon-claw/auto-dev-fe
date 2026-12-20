# 端到端修复禅道 Bug（`fix-bug`）

`fix-bug`（对应仓库 `skills/fix-bug/SKILL.md` 规范）是处理活跃禅道前端 Bug 的标准自动化工作流：从拉取 Bug 与截图开始，到定位、隔离修改、静态检查、页面截图验证，最后停在 `awaiting_review` 等待人工审核。

## 流程总览

```mermaid
flowchart TD
  S1["1. adf kb overview & adf run init"] --> S2["2. adf zentao bug & 读图写 visual.json"]
  S2 --> S3["3. adf match bug & 源码核实"]
  S3 --> G{"置信度 >= 0.75 ?"}
  G -- 否 --> STOP1["写出候选 report.md\n置为 awaiting_review 并停下"]
  G -- 是 --> S4["4. adf ws create 创建隔离 worktree"]
  S4 --> S5["5. 读仓库规范 & 改前复现截图"]
  S5 --> S6["6. 最小 diff 修复 & adf kb impact"]
  S6 --> S7["7. adf ws check 静态检查"]
  S7 --> S8["8. adf ws dev & adf ui shot 视觉验收"]
  S8 --> V{"验收通过 ?"}
  V -- "未通过（<= maxVerifyRounds）" --> S6
  V -- 通过 / 达上限 --> S9["9. adf ws diff & 输出 report.md\n置为 awaiting_review 等待审核"]
  S9 --> U{"用户明确同意 ?"}
  U -- 同意 --> S10["10. --confirm 提交 / match confirm / 回写禅道 / ws clean"]
```

## 核心执行原则

::: warning 无交互原则
执行过程中**不要中途停下来向用户提问**；所有需要人工拍板的事项（低置信度候选、是否提交、是否回写禅道）统一写入 `<runDir>/report.md` 的「待确认」章节后停下。唯一例外是缺少外部凭证或本地业务登录态时，提示用户执行对应登录命令。
:::

- **支持断点续跑**：如果任务已有 `runId`，先执行 `adf run status <runId>` 查看当前 `stage`，直接从对应步骤接续。
- **置信度闸门**：综合置信度 `< 0.75` 时严禁创建 worktree 或改代码，直接输出候选分析供人工决策。
- **最多验证轮次**：默认 `fixBug.maxVerifyRounds = 3`（可在 `config.yaml` 调整，范围 `1 ~ 20`）。

## 分步说明

### 第 1～3 步：初始化、读图与定位

1. **读取总览并初始化**：运行 `adf kb overview --md`（若过期先执行 `adf kb refresh`），再执行 `adf run init zentao <bugId>`。
2. **拉取 Bug 与视觉证据**：运行 `adf zentao bug <bugId> --out-dir <runDir>/input`，阅读 `bug.md` 与 `attachments/` 下全部图片，整理为 `<runDir>/input/visual.json`。
3. **多信号定位与核实**：运行 `adf match bug <bugId> --evidence <runDir>/input/visual.json --out <runDir>/match.json`，针对 `gaps` 用 `adf kb search` / `adf kb page` / `adf kb api` 补充核实并亲自打开候选组件源码，随后推进状态 `--stage matched`。

### 第 4～6 步：隔离工作区与最小 diff 修复

4. **创建隔离 worktree**：运行 `adf ws create <repo> --task zentao-<bugId>`，更新状态为 `workspace_ready`。
5. **遵守仓库规范**：先读 `<worktreePath>/AGENTS.md`（若存在）与 `<dataDir>/handbook/<repo>.md`；如需改前基线，按 [verify-ui](/workflows/verify-ui) 截取 `before-*.png`。
6. **最小改动与影响面评估**：推进至 `fixing`，仅在 `<worktreePath>` 内做最小 diff 修复，并对每个改动文件运行 `adf kb impact <repo> <changedRelFile>`。

### 第 7～9 步：静态检查、截图验收与审核报告

7. **静态检查**：推进至 `verifying` 并运行 `adf ws check zentao-<bugId> --out <runDir>/checks.json`；仅修复本次改动引入的 lint / type-check 报错。
8. **视觉验收**：启动 `adf ws dev zentao-<bugId> --run-id <runId>`，运行 `adf ui shot` 截取 `after-*.png` 并亲自对比原图；无论通过与否都要执行 `adf ws dev-stop zentao-<bugId>` 释放端口。
9. **输出报告并停下**：运行 `adf ws diff zentao-<bugId> --out <runDir>/diff.patch`，写出 `<runDir>/report.md`，推进状态至 `awaiting_review`，向用户展示报告与补丁路径后停下。

### 第 10 步：仅在用户明确同意后执行收尾写操作

```bash
# 1. 本地提交（绝不 push）
adf ws commit zentao-<bugId> --message "fix(zentao#<bugId>): <简述>" --confirm
adf run status <runId> --stage committed

# 2. 沉淀 L3 经验库
adf match confirm <bugId> --repo <repo> --page "<routePath>" --files "<file1,file2>" --confirmed-by user

# 3. 回写禅道（二选一，需 --confirm）
adf zentao comment <bugId> --file <runDir>/comment.md --confirm
adf zentao resolve <bugId> --resolution fixed --comment-file <runDir>/comment.md --confirm
adf run status <runId> --stage written_back

# 4. 清理 worktree（已提交分支会自动保留）
adf ws clean zentao-<bugId>
```
