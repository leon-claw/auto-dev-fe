import type { Command } from "commander";
import {
  getOrUpdateRunStatus,
  initRun,
  RUN_STAGES,
  type RunDetailResult,
} from "@adf/core";
import { loadCliConfig, runCommandAction } from "../helpers.js";

function formatRunMarkdown(data: RunDetailResult): string {
  const { state } = data;
  const lines = [
    `# 任务状态：\`${state.runId}\``,
    "",
    `- **类型 / 编号**：${state.type} / \`${state.ref}\``,
    `- **当前阶段**：\`${state.stage}\``,
    `- **任务目录**：\`${state.runDir}\``,
    ...(state.repo ? [`- **仓库**：\`${state.repo}\``] : []),
    ...(state.branch ? [`- **分支**：\`${state.branch}\``] : []),
    ...(state.worktree ? [`- **worktree**：\`${state.worktree}\``] : []),
    `- **开始 / 更新时间**：${state.startedAt} / ${state.updatedAt}`,
    "",
    "## 状态流转历史",
    "",
  ];
  for (const h of state.history) {
    lines.push(`- \`${h.at}\` → **${h.stage}**${h.note ? `（${h.note}）` : ""}`);
  }
  return lines.join("\n");
}

export function registerRunCommands(program: Command): void {
  const run = program
    .command("run")
    .description("任务目录与断点续跑状态机（.adf/runs/<runId>/）");

  run
    .command("init <type> <ref>")
    .description("初始化单次任务目录结构（state.json、input/、shots/），返回 runId 与产物路径")
    .option("--run-id <runId>", "自定义 runId（默认 <type>-<ref>-<YYYYMMDDTHHMM>）")
    .option("--note <note>", "初始备注")
    .action(async function (
      this: Command,
      type: string,
      ref: string,
      opts: { runId?: string; note?: string },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return initRun(config.paths.runsDir, type, ref, {
            runId: opts.runId,
            note: opts.note,
          });
        },
        formatRunMarkdown,
      );
    });

  run
    .command("status <runId>")
    .description(`查询或推进任务状态（stage 可选值：${RUN_STAGES.join(" | ")}）`)
    .option("--stage <stage>", "推进到的新阶段，同时追加 history 记录")
    .option("--repo <repo>", "记录目标仓库名")
    .option("--worktree <path>", "记录隔离 worktree 路径")
    .option("--branch <branch>", "记录隔离分支名")
    .option("--note <note>", "附加到 history 的说明文字")
    .action(async function (
      this: Command,
      runId: string,
      opts: { stage?: string; repo?: string; worktree?: string; branch?: string; note?: string },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return getOrUpdateRunStatus(config.paths.runsDir, runId, {
            stage: opts.stage,
            repo: opts.repo,
            worktree: opts.worktree,
            branch: opts.branch,
            note: opts.note,
          });
        },
        formatRunMarkdown,
      );
    });
}
