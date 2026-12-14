import fs from "node:fs";
import path from "node:path";
import { type ResolvedAdfConfig } from "@adf/config";
import { AdfError, ensureDir, EXIT_USER_ACTION, readJsonFile, writeJsonFile } from "@adf/core";
import { matchBugEvidence } from "../matcher.js";
import {
  type EvalCaseResult,
  type EvalGoldRecord,
  EvalGoldRecordSchema,
  type EvalMatchReport,
  EvalMatchReportSchema,
  type EvalMetricSummary,
} from "./schemas.js";

export interface EvalMatchOptions {
  goldPath?: string;
  resultsDir?: string;
}

export interface EvalComparison {
  previousFile: string;
  previousTimestamp: string;
  delta: {
    repoTop1: number;
    pageTop3: number;
    fileTop5: number;
  };
}

export interface EvalMatchResult {
  resultFile: string;
  report: EvalMatchReport;
  comparison: EvalComparison | null;
  embeddingAdvice: string;
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "").toLowerCase();
}

function makeMetric(hits: number, total: number): EvalMetricSummary {
  return {
    hits,
    total,
    rate: total > 0 ? Number((hits / total).toFixed(4)) : 0,
  };
}

function formatResultStamp(now: Date): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `T${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${pad(now.getMilliseconds(), 3)}`
  );
}

function loadPreviousReport(resultsDir: string): { file: string; report: EvalMatchReport } | null {
  if (!fs.existsSync(resultsDir)) return null;
  const files = fs
    .readdirSync(resultsDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse();

  for (const name of files) {
    const abs = path.join(resultsDir, name);
    try {
      const report = readJsonFile(abs, EvalMatchReportSchema);
      return { file: abs, report };
    } catch {
      continue;
    }
  }
  return null;
}

export function loadGoldRecords(goldFile: string): EvalGoldRecord[] {
  const abs = path.resolve(goldFile);
  if (!fs.existsSync(abs)) {
    throw new AdfError("GOLD_DATASET_NOT_FOUND", `评测基准文件不存在: ${abs}`, {
      exitCode: EXIT_USER_ACTION,
      hint: "请先运行 adf eval build 生成 candidates.jsonl，经审核抽检后写入 gold.jsonl",
    });
  }

  const records: EvalGoldRecord[] = [];
  const raw = fs.readFileSync(abs, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parsed = EvalGoldRecordSchema.safeParse(JSON.parse(trimmed));
    if (parsed.success) {
      records.push(parsed.data);
    }
  }

  if (records.length === 0) {
    throw new AdfError("GOLD_DATASET_EMPTY", `评测基准文件为空或无合法记录: ${abs}`, {
      exitCode: EXIT_USER_ACTION,
      hint: "请向 gold.jsonl 写入至少一条已确认的 Bug 定位记录后再运行 adf eval match",
    });
  }
  return records;
}

export function evaluateGoldMatch(
  config: ResolvedAdfConfig,
  options: EvalMatchOptions = {},
): EvalMatchResult {
  const goldFile = path.resolve(options.goldPath ?? path.join(config.paths.evalDir, "gold.jsonl"));
  const resultsDir = path.resolve(options.resultsDir ?? path.join(config.paths.evalDir, "results"));
  const records = loadGoldRecords(goldFile);
  const previous = loadPreviousReport(resultsDir);

  let repoHits = 0;
  let pageHits = 0;
  let pageTotal = 0;
  let fileHits = 0;
  let fileTotal = 0;

  const cases: EvalCaseResult[] = [];

  for (const rec of records) {
    // Text-only recall evaluation (explicitly without visualEvidence per DESIGN.md §11.5)
    const matchRes = matchBugEvidence(config, {
      bugId: rec.bugId,
      title: rec.title,
      stepsText: rec.stepsText,
      product: rec.product,
      productName: rec.productName,
      project: rec.project,
      projectName: rec.projectName,
      module: rec.module,
      moduleName: rec.moduleName,
      urls: rec.urls,
    });

    const predictedTop1Repo = matchRes.repos[0]?.repo ?? null;
    const repoTop1Hit = predictedTop1Repo === rec.repo;
    if (repoTop1Hit) repoHits += 1;

    const expectedPages = Array.from(
      new Set([...(rec.pages ?? []), ...(rec.page ? [rec.page] : [])].filter(Boolean)),
    );
    const top3Pages = matchRes.pages.slice(0, 3);
    const predictedTop3Pages = top3Pages.map((p) => p.id);

    let pageTop3Hit: boolean | null = null;
    if (expectedPages.length > 0) {
      pageTotal += 1;
      const expectedNorms = new Set(expectedPages.map((p) => p.toLowerCase()));
      const expectedFileNorms = new Set(rec.files.map(normalizePath));
      pageTop3Hit = top3Pages.some(
        (p) =>
          expectedNorms.has(p.id.toLowerCase()) ||
          expectedNorms.has(p.fullPath.toLowerCase()) ||
          (p.repo === rec.repo && expectedFileNorms.has(normalizePath(p.component))),
      );
      if (pageTop3Hit) pageHits += 1;
    }

    const expectedFiles = rec.files;
    const top5Files = matchRes.files.slice(0, 5);
    const predictedTop5Files = top5Files.map((f) => `${f.repo}:${f.file}`);

    let fileTop5Hit: boolean | null = null;
    if (expectedFiles.length > 0) {
      fileTotal += 1;
      const expectedFileNorms = new Set(expectedFiles.map(normalizePath));
      fileTop5Hit = top5Files.some(
        (f) => f.repo === rec.repo && expectedFileNorms.has(normalizePath(f.file)),
      );
      if (fileTop5Hit) fileHits += 1;
    }

    cases.push({
      bugId: rec.bugId,
      title: rec.title,
      expectedRepo: rec.repo,
      predictedTop1Repo,
      repoTop1Hit,
      expectedPages,
      predictedTop3Pages,
      pageTop3Hit,
      expectedFiles,
      predictedTop5Files,
      fileTop5Hit,
    });
  }

  const now = new Date();
  const report: EvalMatchReport = {
    timestamp: now.toISOString(),
    goldFile,
    totalCases: records.length,
    metrics: {
      repoTop1: makeMetric(repoHits, records.length),
      pageTop3: makeMetric(pageHits, pageTotal),
      fileTop5: makeMetric(fileHits, fileTotal),
    },
    cases,
  };

  ensureDir(resultsDir);
  const resultFile = path.join(resultsDir, `${formatResultStamp(now)}.json`);
  writeJsonFile(resultFile, report);

  const comparison: EvalComparison | null = previous
    ? {
        previousFile: previous.file,
        previousTimestamp: previous.report.timestamp,
        delta: {
          repoTop1: Number(
            (report.metrics.repoTop1.rate - previous.report.metrics.repoTop1.rate).toFixed(4),
          ),
          pageTop3: Number(
            (report.metrics.pageTop3.rate - previous.report.metrics.pageTop3.rate).toFixed(4),
          ),
          fileTop5: Number(
            (report.metrics.fileTop5.rate - previous.report.metrics.fileTop5.rate).toFixed(4),
          ),
        },
      }
    : null;

  const embeddingAdvice =
    report.metrics.fileTop5.total > 0 && report.metrics.fileTop5.rate < 0.6
      ? "文件 Top-5 命中率低于 60%，建议先检查失败样例是否因缺证据/索引覆盖不全；若主要原因为同义词或表述差异，再考虑引入 embedding。"
      : "当前纯文本检索指标达标或样本尚在积累中，暂无需引入 embedding。";

  return {
    resultFile,
    report,
    comparison,
    embeddingAdvice,
  };
}
