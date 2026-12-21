import { type CaseSummary, type LoadedCase } from "./loader.js";
import { type GradeReport } from "./schemas.js";
import { type GradeCaseOutput, type VerifyCaseResult } from "./runner.js";

function formatVerdict(verdict: GradeReport["verdict"], pendingCount: number): string {
  if (verdict === "PASS") return "PASS";
  if (verdict === "PASS_PENDING") return `PASS（待确认 ${pendingCount} 项）`;
  return "FAIL";
}

export function formatCaseListMarkdown(cases: CaseSummary[], casesDir: string): string {
  const lines = [`# 测试用例列表（共 ${cases.length} 个）`, "", `- **用例目录**：\`${casesDir}\``, ""];
  if (cases.length === 0) {
    lines.push("暂无用例。");
    return lines.join("\n");
  }
  lines.push("| ID | 标题 | 类型 | 仓库 | expect.yaml |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const c of cases) {
    lines.push(
      `| \`${c.id}\` | ${c.title} | ${c.kind} | ${c.repos.join(", ")} | ${c.hasExpect ? "✓" : "缺失"} |`,
    );
  }
  return lines.join("\n");
}

export function formatCaseDetailMarkdown(loaded: LoadedCase): string {
  const { caseFile, expectFile } = loaded;
  const lines = [
    `# 用例：${caseFile.title}（\`${caseFile.id}\`）`,
    "",
    `- **目录**：\`${loaded.dir}\``,
    `- **类型**：${caseFile.kind}`,
    ...(loaded.requirementFile ? [`- **需求快照**：\`${loaded.requirementFile}\``] : []),
    "",
    "## 仓库基线与参考提交",
    "",
    "| 仓库 | 基线 SHA | 参考 SHA | 参考补丁 | 断言数 |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const r of caseFile.repos) {
    const count = expectFile.repos[r.name]?.length ?? 0;
    lines.push(
      `| \`${r.name}\` | \`${r.base.slice(0, 10)}\` | ${r.reference ? `\`${r.reference.slice(0, 10)}\`` : "-"} | ${r.referencePatch ?? "-"} | ${count} |`,
    );
  }
  if (loaded.assetFiles.length > 0) {
    lines.push("", "## 素材文件", "");
    for (const f of loaded.assetFiles) {
      lines.push(`- \`${f}\``);
    }
  }
  return lines.join("\n");
}

export function formatGradeReportMarkdown(report: GradeReport): string {
  const mustPending = report.summary.must.unverified + report.summary.must_not.unverified;
  const verdictLabel = formatVerdict(report.verdict, mustPending);
  const scoreText = report.score === null ? "-" : report.score.toFixed(3);

  const lines = [
    `# 判分报告：\`${report.caseId}\``,
    "",
    `- **结论**：**${verdictLabel}**`,
    `- **得分**：**${scoreText}**`,
    `- **判分时间**：${report.gradedAt}`,
    "",
    "## 汇总",
    "",
    "| 级别 | pass | fail | unverified |",
    "| --- | --- | --- | --- |",
    `| must | ${report.summary.must.pass} | ${report.summary.must.fail} | ${report.summary.must.unverified} |`,
    `| must_not | ${report.summary.must_not.pass} | ${report.summary.must_not.fail} | ${report.summary.must_not.unverified} |`,
    `| prefer | ${report.summary.prefer.pass} | ${report.summary.prefer.fail} | ${report.summary.prefer.unverified} |`,
    `| nice | ${report.summary.nice.pass} | ${report.summary.nice.fail} | ${report.summary.nice.unverified} |`,
    "",
    "## 仓库改动文件",
    "",
  ];

  for (const r of report.repos) {
    lines.push(
      `- **\`${r.repo}\`**（基线 \`${r.base.slice(0, 10)}\`，目标 \`${r.target}\`，改动 ${r.changedFiles.length} 个文件）`,
    );
    if (r.changedFiles.length > 0) {
      lines.push(`  - ${r.changedFiles.map((f) => `\`${f}\``).join("、")}`);
    }
  }

  lines.push("", "## 断言明细", "", "| ID | 级别 | 结果 | 得分 | 探针 | 说明 |");
  lines.push("| --- | --- | --- | --- | --- | --- |");
  for (const item of report.results) {
    const s = item.score === undefined ? "-" : item.score.toFixed(2);
    lines.push(
      `| \`${item.id}\` | ${item.level} | ${item.status} | ${s} | ${item.probe} | ${item.detail.replace(/\|/g, "\\|")} |`,
    );
  }

  return lines.join("\n");
}

export function formatGradeOutputMarkdown(output: GradeCaseOutput): string {
  const base = formatGradeReportMarkdown(output.report);
  if (!output.outDir) return base;
  const extra = [
    "",
    "## 存档文件",
    "",
    `- **目录**：\`${output.outDir}\``,
    ...(output.reportFile ? [`- **报告**：\`${output.reportFile}\``] : []),
    ...(output.diffFiles ?? []).map((f) => `- **Diff**：\`${f}\``),
  ];
  return `${base}\n${extra.join("\n")}`;
}

export function formatVerifyResultMarkdown(result: VerifyCaseResult): string {
  const lines = [
    `# L0 判定器自检：\`${result.caseId}\` — ${result.ok ? "通过 (OK)" : "失败 (FAILED)"}`,
    "",
    `- **用例目录**：\`${result.caseDir}\``,
    `- **参考答案检查**：${result.referencePassed ? "✓ 通过" : "✗ 失败"}（结论：\`${result.referenceReport.verdict}\`，得分：${result.referenceReport.score === null ? "-" : result.referenceReport.score.toFixed(3)}）`,
    `- **原始基线检查**：${result.baseRejected ? "✓ 正确拒绝（FAIL）" : "✗ 未能拒绝基线"}（基线结论：\`${result.baseReport.verdict}\`，失败 must/must_not 项：${result.baseReport.summary.must.fail + result.baseReport.summary.must_not.fail}）`,
  ];

  if (result.problems.length > 0) {
    lines.push("", "## 发现的问题", "");
    for (const p of result.problems) {
      lines.push(`- ${p}`);
    }
  }

  lines.push("", "---", "", "## 参考答案详细结果", "", formatGradeReportMarkdown(result.referenceReport));
  return lines.join("\n");
}
