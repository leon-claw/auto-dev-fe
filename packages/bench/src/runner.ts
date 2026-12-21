import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type ResolvedAdfConfig } from "@adf/config";
import { AdfError, ensureDir, EXIT_ARG_ERROR, EXIT_USER_ACTION, writeJsonFile } from "@adf/core";
import { formatGradeReportMarkdown } from "./format.js";
import { gradeCase, type GradeTarget } from "./grader.js";
import { loadCase } from "./loader.js";
import { type GradeReport } from "./schemas.js";
import { commitExists, git, revSource, type TreeSource, worktreeSource } from "./source.js";

export interface VerifyCaseOptions {
  casesDir?: string;
}

export interface VerifyCaseResult {
  caseId: string;
  caseDir: string;
  ok: boolean;
  baseRejected: boolean;
  referencePassed: boolean;
  problems: string[];
  baseReport: GradeReport;
  referenceReport: GradeReport;
}

export interface GradeCaseOptions {
  casesDir?: string;
  worktrees?: Record<string, string>;
  revs?: Record<string, string>;
  outDir?: string;
  saveDiff?: boolean;
}

export interface GradeCaseOutput {
  caseDir: string;
  report: GradeReport;
  outDir?: string;
  reportFile?: string;
  reportMarkdownFile?: string;
  diffFiles?: string[];
}

function assertBaseCommit(repoName: string, repoDir: string, baseSha: string): void {
  if (!fs.existsSync(repoDir)) {
    throw new AdfError("CASE_REPO_MISSING", `工作区中找不到仓库 ${repoName}: ${repoDir}`, {
      exitCode: EXIT_USER_ACTION,
      hint: "请确认 ADF_WORKSPACE_ROOT 指向包含该业务仓库的目录",
    });
  }
  if (!commitExists(repoDir, baseSha)) {
    throw new AdfError(
      "CASE_BASE_MISSING",
      `仓库 ${repoName} 缺少用例基线提交 ${baseSha}`,
      {
        exitCode: EXIT_USER_ACTION,
        hint: `请确保本地仓库 ${repoDir} 包含提交 ${baseSha}（不要修改用例去追最新分支）`,
      },
    );
  }
}

function materializeFromPatch(
  repoDir: string,
  baseSha: string,
  patchPath: string,
): { tmpDir: string; source: TreeSource } {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adf-bench-ref-"));
  try {
    git(repoDir, ["clone", "--local", "--no-hardlinks", "--no-checkout", repoDir, tmpDir]);
    git(tmpDir, ["checkout", "--detach", baseSha]);
    git(tmpDir, ["apply", "--whitespace=nowarn", patchPath]);
    return { tmpDir, source: worktreeSource(tmpDir) };
  } catch (err) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }
}

export function verifyCase(
  config: ResolvedAdfConfig,
  caseIdOrDir: string,
  options: VerifyCaseOptions = {},
): VerifyCaseResult {
  const casesDir = options.casesDir ?? config.paths.casesDir;
  const loaded = loadCase(casesDir, caseIdOrDir);
  const { caseFile, expectFile } = loaded;

  const baseTargets: GradeTarget[] = [];
  const refTargets: GradeTarget[] = [];
  const tmpDirs: string[] = [];
  const problems: string[] = [];

  try {
    for (const repo of caseFile.repos) {
      const repoDir = path.join(config.workspaceRoot, repo.name);
      assertBaseCommit(repo.name, repoDir, repo.base);

      const baseSrc = revSource(repoDir, repo.base);
      baseTargets.push({
        repo: repo.name,
        base: repo.base,
        source: baseSrc,
        baseSource: baseSrc,
      });

      const patchAbs = repo.referencePatch ? path.resolve(loaded.dir, repo.referencePatch) : undefined;
      if (patchAbs && !fs.existsSync(patchAbs)) {
        problems.push(`参考补丁文件缺失: ${patchAbs}`);
      }

      if (repo.reference && commitExists(repoDir, repo.reference)) {
        refTargets.push({
          repo: repo.name,
          base: repo.base,
          source: revSource(repoDir, repo.reference),
          baseSource: baseSrc,
        });
      } else if (patchAbs && fs.existsSync(patchAbs)) {
        const mat = materializeFromPatch(repoDir, repo.base, patchAbs);
        tmpDirs.push(mat.tmpDir);
        refTargets.push({
          repo: repo.name,
          base: repo.base,
          source: mat.source,
          baseSource: baseSrc,
        });
      } else {
        throw new AdfError(
          "CASE_REFERENCE_MISSING",
          `仓库 ${repo.name} 既缺少本地参考提交，也缺少可用的 referencePatch`,
          {
            exitCode: EXIT_ARG_ERROR,
            hint: "请在 case.yaml 中提供有效的 reference 提交 SHA 或 referencePatch 补丁文件",
          },
        );
      }
    }

    const baseReport = gradeCase(caseFile.id, expectFile, baseTargets);
    const referenceReport = gradeCase(caseFile.id, expectFile, refTargets);

    const baseRejected = baseReport.verdict === "FAIL";
    const referencePassed =
      referenceReport.verdict === "PASS" || referenceReport.verdict === "PASS_PENDING";

    if (!baseRejected) {
      problems.push(`原始基线未被判 FAIL（实际为 ${baseReport.verdict}），说明 must 断言过松`);
    }
    if (!referencePassed) {
      const failedIds = referenceReport.results
        .filter((r) => (r.level === "must" || r.level === "must_not") && r.status === "fail")
        .map((r) => `${r.id}: ${r.detail}`);
      problems.push(`参考答案未通过（${failedIds.join("；")}）`);
    }

    return {
      caseId: caseFile.id,
      caseDir: loaded.dir,
      ok: baseRejected && referencePassed && problems.length === 0,
      baseRejected,
      referencePassed,
      problems,
      baseReport,
      referenceReport,
    };
  } finally {
    for (const dir of tmpDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

export function gradeCaseTargets(
  config: ResolvedAdfConfig,
  caseIdOrDir: string,
  options: GradeCaseOptions,
): GradeCaseOutput {
  const casesDir = options.casesDir ?? config.paths.casesDir;
  const loaded = loadCase(casesDir, caseIdOrDir);
  const { caseFile, expectFile } = loaded;
  const worktrees = options.worktrees ?? {};
  const revs = options.revs ?? {};

  const targets: GradeTarget[] = [];
  for (const repo of caseFile.repos) {
    const wt = worktrees[repo.name];
    const rev = revs[repo.name];
    if (wt && rev) {
      throw new AdfError("INVALID_ARGUMENT", `仓库 ${repo.name} 不能同时指定 --worktree 和 --rev`, {
        exitCode: EXIT_ARG_ERROR,
      });
    }
    if (!wt && !rev) {
      throw new AdfError(
        "INVALID_ARGUMENT",
        `缺少仓库 ${repo.name} 的目标（请传入 --worktree ${repo.name}=<dir> 或 --rev ${repo.name}=<sha>）`,
        { exitCode: EXIT_ARG_ERROR },
      );
    }

    if (wt) {
      const wtAbs = path.resolve(wt);
      if (!fs.existsSync(wtAbs)) {
        throw new AdfError("INVALID_ARGUMENT", `worktree 目录不存在: ${wtAbs}`, {
          exitCode: EXIT_ARG_ERROR,
        });
      }
      const baseRepoDir = commitExists(wtAbs, repo.base)
        ? wtAbs
        : path.join(config.workspaceRoot, repo.name);
      assertBaseCommit(repo.name, baseRepoDir, repo.base);
      targets.push({
        repo: repo.name,
        base: repo.base,
        source: worktreeSource(wtAbs),
        baseSource: revSource(baseRepoDir, repo.base),
      });
    } else if (rev) {
      const repoDir = path.join(config.workspaceRoot, repo.name);
      assertBaseCommit(repo.name, repoDir, repo.base);
      if (!commitExists(repoDir, rev)) {
        throw new AdfError("INVALID_ARGUMENT", `仓库 ${repo.name} 找不到提交: ${rev}`, {
          exitCode: EXIT_ARG_ERROR,
        });
      }
      targets.push({
        repo: repo.name,
        base: repo.base,
        source: revSource(repoDir, rev),
        baseSource: revSource(repoDir, repo.base),
      });
    }
  }

  const report = gradeCase(caseFile.id, expectFile, targets);

  if (!options.outDir) {
    return { caseDir: loaded.dir, report };
  }

  const outAbs = path.resolve(options.outDir);
  ensureDir(outAbs);
  const reportFile = path.join(outAbs, "report.json");
  const reportMarkdownFile = path.join(outAbs, "report.md");
  writeJsonFile(reportFile, report);
  fs.writeFileSync(reportMarkdownFile, formatGradeReportMarkdown(report), "utf8");

  const diffFiles: string[] = [];
  if (options.saveDiff !== false) {
    for (const t of targets) {
      const diffPath = path.join(outAbs, `${t.repo}.diff`);
      fs.writeFileSync(diffPath, t.source.diffFrom(t.base), "utf8");
      diffFiles.push(diffPath);
    }
  }

  return {
    caseDir: loaded.dir,
    report,
    outDir: outAbs,
    reportFile,
    reportMarkdownFile,
    diffFiles,
  };
}
