import type { Command } from "commander";
import {
  buildEvalCandidates,
  type BuildEvalResult,
  evaluateGoldMatch,
  type EvalMatchResult,
} from "@adf/match";
import { loadCliConfig, parsePositiveInt, runCommandAction } from "../helpers.js";

function formatEvalBuildMarkdown(data: BuildEvalResult): string {
  const lines = [
    "# 评测候选集构建完成（adf eval build）",
    "",
    `- **时间范围**：近 ${data.months} 个月（自 ${data.sinceDate.slice(0, 10)} 起）`,
    `- **扫描仓库 / 提交**：${data.reposScanned} 个仓库 / ${data.commitsScanned} 条提交`,
    `- **已解决或已关闭 Bug**：总计 ${data.totalResolvedOrClosed} 条，窗口内 ${data.inDateWindow} 条`,
    `- **命中候选提交的 Bug**：${data.candidateBugCount} 条`,
    `- **候选集路径**：\`${data.candidatesFile}\``,
    `- **作者映射文件**：\`${data.authorsFile}\`（${data.authorsCount} 个禅道账号，状态：${data.authorsConfirmed ? "已确认" : "草稿待确认"}）`,
    `- **Gold 基准集**：\`${data.goldFile}\`（当前 ${data.goldCount} 条）`,
    "",
    "## 下一步",
    "",
  ];
  for (const step of data.nextSteps) {
    lines.push(`- ${step}`);
  }
  return lines.join("\n");
}

function pct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

function fmtDelta(delta: number): string {
  const sign = delta > 0 ? "+" : "";
  return `${sign}${(delta * 100).toFixed(1)}%`;
}

function formatEvalMatchMarkdown(data: EvalMatchResult): string {
  const { report, comparison } = data;
  const lines = [
    "# 语义匹配文本召回评测报告（adf eval match）",
    "",
    `- **基准集**：\`${report.goldFile}\`（共 ${report.totalCases} 条）`,
    `- **结果存档**：\`${data.resultFile}\``,
    "",
    "| 指标 | 命中 / 样本数 | 命中率 | 较上次变化 |",
    "| --- | --- | --- | --- |",
    `| Repo Top-1 | ${report.metrics.repoTop1.hits} / ${report.metrics.repoTop1.total} | **${pct(report.metrics.repoTop1.rate)}** | ${comparison ? fmtDelta(comparison.delta.repoTop1) : "-"} |`,
    `| Page Top-3 | ${report.metrics.pageTop3.hits} / ${report.metrics.pageTop3.total} | **${pct(report.metrics.pageTop3.rate)}** | ${comparison ? fmtDelta(comparison.delta.pageTop3) : "-"} |`,
    `| File Top-5 | ${report.metrics.fileTop5.hits} / ${report.metrics.fileTop5.total} | **${pct(report.metrics.fileTop5.rate)}** | ${comparison ? fmtDelta(comparison.delta.fileTop5) : "-"} |`,
    "",
    `> ${data.embeddingAdvice}`,
  ];

  const missed = report.cases.filter(
    (c) => !c.repoTop1Hit || c.pageTop3Hit === false || c.fileTop5Hit === false,
  );
  if (missed.length > 0) {
    lines.push("", `## 未完全命中样例（${missed.length}）`, "");
    for (const m of missed.slice(0, 15)) {
      lines.push(
        `- **#${m.bugId}** ${m.title}（期望 \`${m.expectedRepo}\`，预测 \`${m.predictedTop1Repo ?? "无"}\`；Repo=${m.repoTop1Hit ? "✓" : "✗"} / Page=${m.pageTop3Hit === null ? "-" : m.pageTop3Hit ? "✓" : "✗"} / File=${m.fileTop5Hit === null ? "-" : m.fileTop5Hit ? "✓" : "✗"}）`,
      );
    }
  }
  return lines.join("\n");
}

export function registerEvalCommands(program: Command): void {
  const evalCmd = program
    .command("eval")
    .description("评测基准构建与文本召回指标评估（P1.5）");

  evalCmd
    .command("build")
    .description("拉取近 12 个月已解决/已关闭禅道 Bug 并关联各仓库候选提交，生成 candidates.jsonl 与作者映射草稿")
    .option("--months <n>", "回溯月数（默认 12）", "12")
    .option("--limit <n>", "限制处理的 Bug 数量")
    .option("--out <path>", "自定义 candidates.jsonl 输出路径")
    .option("--authors <path>", "自定义 authors.json 路径")
    .action(async function (
      this: Command,
      opts: { months?: string; limit?: string; out?: string; authors?: string },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return buildEvalCandidates(config, {
            months: opts.months ? parsePositiveInt(opts.months, "--months") : 12,
            limit: opts.limit ? parsePositiveInt(opts.limit, "--limit") : undefined,
            outPath: opts.out,
            authorsPath: opts.authors,
          });
        },
        formatEvalBuildMarkdown,
      );
    });

  evalCmd
    .command("match")
    .description("对 gold.jsonl 运行纯文本语义匹配，计算 Repo Top-1 / Page Top-3 / File Top-5 命中率并存档对比")
    .option("--gold <path>", "自定义 gold.jsonl 路径（默认 <dataDir>/eval/gold.jsonl）")
    .option("--results-dir <dir>", "自定义结果存档目录（默认 <dataDir>/eval/results/）")
    .action(async function (
      this: Command,
      opts: { gold?: string; resultsDir?: string },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return evaluateGoldMatch(config, {
            goldPath: opts.gold,
            resultsDir: opts.resultsDir,
          });
        },
        formatEvalMatchMarkdown,
      );
    });
}
