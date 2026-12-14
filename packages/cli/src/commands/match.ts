import type { Command } from "commander";
import { writeJsonFile } from "@adf/core";
import {
  type ConfirmMatchResult,
  confirmZentaoBugMatch,
  type MatchResult,
  matchZentaoBug,
} from "@adf/match";
import { loadCliConfig, parsePositiveInt, runCommandAction } from "../helpers.js";

function formatMatchMarkdown(data: MatchResult): string {
  const lines = [
    `# 语义匹配结果${data.bugId ? `：禅道 #${data.bugId}` : ""} ${data.title}`,
    "",
    "## 候选仓库",
    "",
  ];
  if (data.repos.length === 0) {
    lines.push("（无候选仓库）");
  } else {
    for (const r of data.repos) {
      const ev = r.evidence
        .slice(0, 3)
        .map((e) => `[${e.signal}] ${e.detail}`)
        .join("；");
      lines.push(`- **\`${r.repo}\`**（score=${r.score}，raw=${r.rawScore}）：${ev}`);
    }
  }

  lines.push("", "## 候选页面", "");
  if (data.pages.length === 0) {
    lines.push("（无候选页面）");
  } else {
    for (const p of data.pages.slice(0, 6)) {
      lines.push(
        `- **${p.score}** \`${p.id}\`（${p.titles.join(" / ") || "-"}）→ \`${p.component}\``,
      );
    }
  }

  lines.push("", "## 候选文件", "");
  if (data.files.length === 0) {
    lines.push("（无候选文件）");
  } else {
    for (const f of data.files.slice(0, 8)) {
      const lineStr = f.lines.length > 0 ? `:${f.lines.slice(0, 3).join(",")}` : "";
      lines.push(`- **${f.score}** \`${f.absPath}${lineStr}\``);
    }
  }

  if (data.gaps.length > 0) {
    lines.push("", "## 证据缺口（gaps）", "");
    for (const g of data.gaps) {
      lines.push(`- ${g}`);
    }
  }

  return lines.join("\n");
}

function formatConfirmMarkdown(data: ConfirmMatchResult): string {
  return [
    `# 已写入 L3 经验库：Bug #${data.record.bugId}`,
    "",
    `- **仓库**：\`${data.record.repo}\``,
    ...(data.record.page ? [`- **页面**：\`${data.record.page}\``] : []),
    `- **文件**：${data.record.files.join(", ")}`,
    `- **确认来源**：${data.record.confirmedBy}`,
    `- **累计经验记录**：${data.totalRecords} 条`,
    `- **经验库文件**：\`${data.matchesFile}\` / \`${data.modulePriorFile}\``,
  ].join("\n");
}

export function registerMatchCommands(program: Command): void {
  const match = program
    .command("match")
    .description("语义匹配与 L3 经验库：综合 S1～S6 信号定位仓库、页面与文件");

  match
    .command("bug <id>")
    .description("对指定禅道 Bug 结合文本与可选视觉证据 JSON 做多信号召回打分")
    .option("--evidence <jsonPath>", "Agent 看图产出的 VisualEvidence JSON 文件路径")
    .option("--out <path>", "可选：将匹配结果同时写入指定 JSON 文件（如 match.json）")
    .action(async function (
      this: Command,
      idArg: string,
      opts: { evidence?: string; out?: string },
    ) {
      await runCommandAction(
        this,
        async () => {
          const bugId = parsePositiveInt(idArg, "Bug ID");
          const config = loadCliConfig(this);
          const result = await matchZentaoBug(config, bugId, {
            evidencePath: opts.evidence,
          });
          if (opts.out) {
            writeJsonFile(opts.out, result);
          }
          return result;
        },
        formatMatchMarkdown,
      );
    });

  match
    .command("confirm <id>")
    .description("将已确认或验收通过的 Bug 定位结果写入 L3 经验库并更新 module-prior.json")
    .requiredOption("--repo <repo>", "确认归属的仓库名")
    .requiredOption("--files <files>", "确认涉及的文件列表（逗号分隔）")
    .option("--page <route>", "确认归属的页面路由或页面 ID")
    .option("--confirmed-by <by>", "确认来源：user | agent-verified", "user")
    .action(async function (
      this: Command,
      idArg: string,
      opts: { repo: string; files: string; page?: string; confirmedBy?: "user" | "agent-verified" },
    ) {
      await runCommandAction(
        this,
        async () => {
          const bugId = parsePositiveInt(idArg, "Bug ID");
          const config = loadCliConfig(this);
          const files = opts.files
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          return confirmZentaoBugMatch(config, {
            bugId,
            repo: opts.repo,
            files,
            page: opts.page,
            confirmedBy: opts.confirmedBy === "agent-verified" ? "agent-verified" : "user",
          });
        },
        formatConfirmMarkdown,
      );
    });
}
