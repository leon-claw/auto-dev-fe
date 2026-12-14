import fs from "node:fs";
import path from "node:path";
import { type ResolvedAdfConfig } from "@adf/config";
import { createZentaoClient, type ZentaoBugSummary } from "@adf/connectors";
import { ensureDir, execCommand, readJsonFile, writeJsonFile } from "@adf/core";
import { discoverRepos } from "@adf/ws";
import {
  type AuthorMappingEntry,
  type AuthorsMapFile,
  AuthorsMapFileSchema,
  type EvalCandidateBug,
  type EvalCandidateCommit,
} from "./schemas.js";

export interface GitCommitRecord {
  repo: string;
  sha: string;
  shortSha: string;
  authorName: string;
  authorEmail: string;
  date: string;
  timestampMs: number;
  subject: string;
  files: string[];
}

export interface BuildEvalOptions {
  months?: number;
  limit?: number;
  outPath?: string;
  authorsPath?: string;
  /** Optional injected bugs for offline tests */
  bugs?: ZentaoBugSummary[];
}

export interface BuildEvalResult {
  months: number;
  sinceDate: string;
  reposScanned: number;
  commitsScanned: number;
  totalResolvedOrClosed: number;
  inDateWindow: number;
  candidateBugCount: number;
  candidatesFile: string;
  authorsFile: string;
  authorsConfirmed: boolean;
  authorsCount: number;
  goldFile: string;
  goldCount: number;
  nextSteps: string[];
}

const COMMIT_MARKER = "__ADF_EVAL_COMMIT__";

export async function scanRepoCommits(
  repoName: string,
  repoDir: string,
  sinceIso: string,
): Promise<GitCommitRecord[]> {
  const res = await execCommand(
    "git",
    [
      "log",
      `--since=${sinceIso}`,
      "--no-merges",
      `--format=${COMMIT_MARKER}%n%H%x1f%an%x1f%ae%x1f%aI%x1f%s`,
      "--name-only",
    ],
    { cwd: repoDir, timeoutMs: 30_000, maxOutputBytes: 32 * 1024 * 1024 },
  );

  if (res.exitCode !== 0 || !res.stdout.trim()) {
    return [];
  }

  const commits: GitCommitRecord[] = [];
  const blocks = res.stdout.split(COMMIT_MARKER);
  for (const rawBlock of blocks) {
    const lines = rawBlock
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    const header = lines[0]!;
    const parts = header.split("\x1f");
    if (parts.length < 5) continue;
    const [sha, authorName, authorEmail, date, ...subjectRest] = parts;
    if (!sha || !date) continue;
    const ts = Date.parse(date);
    if (!Number.isFinite(ts)) continue;

    const files = lines.slice(1).filter((f) => !f.includes("\x1f"));
    commits.push({
      repo: repoName,
      sha,
      shortSha: sha.slice(0, 8),
      authorName: authorName ?? "",
      authorEmail: authorEmail ?? "",
      date,
      timestampMs: ts,
      subject: subjectRest.join(" ").trim(),
      files,
    });
  }

  return commits;
}

function normalizeToken(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, "");
}

function parseZentaoTimestamp(dateStr: string | undefined): number | null {
  if (!dateStr) return null;
  const trimmed = dateStr.trim();
  if (!trimmed || trimmed.startsWith("0000-00-00")) return null;
  const normalized = trimmed.includes("T") ? trimmed : trimmed.replace(" ", "T");
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildDraftAuthorsMap(
  bugs: readonly ZentaoBugSummary[],
  commits: readonly GitCommitRecord[],
  existing: AuthorsMapFile | null,
): AuthorsMapFile {
  const gitAuthors = new Map<string, Set<string>>();
  for (const c of commits) {
    const name = c.authorName.trim();
    const email = c.authorEmail.trim().toLowerCase();
    if (!name && !email) continue;
    const key = name || email;
    const emails = gitAuthors.get(key) ?? new Set<string>();
    if (email) emails.add(email);
    gitAuthors.set(key, emails);
  }

  const mappings: Record<string, AuthorMappingEntry> = { ...(existing?.mappings ?? {}) };

  const uniqueResolvers = new Map<string, string>();
  for (const bug of bugs) {
    const account = bug.resolvedBy?.account?.trim();
    if (!account) continue;
    if (!uniqueResolvers.has(account)) {
      uniqueResolvers.set(account, bug.resolvedBy?.realname?.trim() ?? account);
    }
  }

  for (const [account, realname] of uniqueResolvers) {
    if (mappings[account]?.confirmed) continue;

    const normAcc = normalizeToken(account);
    const normReal = normalizeToken(realname);
    const matchedNames = new Set<string>(mappings[account]?.gitAuthors ?? []);
    const matchedEmails = new Set<string>(mappings[account]?.gitEmails ?? []);

    for (const [gitName, emails] of gitAuthors) {
      const normGit = normalizeToken(gitName);
      const emailPrefixes = Array.from(emails).map((e) => normalizeToken(e.split("@")[0] ?? ""));
      const isMatch =
        (normAcc.length >= 2 &&
          (normGit === normAcc ||
            normGit.includes(normAcc) ||
            normAcc.includes(normGit) ||
            emailPrefixes.some((p) => p === normAcc || (p.length >= 3 && (p.includes(normAcc) || normAcc.includes(p)))))) ||
        (normReal.length >= 2 && (normGit === normReal || normGit.includes(normReal)));

      if (isMatch) {
        matchedNames.add(gitName);
        for (const e of emails) matchedEmails.add(e);
      }
    }

    mappings[account] = {
      realname,
      gitAuthors: Array.from(matchedNames).sort(),
      gitEmails: Array.from(matchedEmails).sort(),
      confirmed: mappings[account]?.confirmed ?? false,
      note:
        matchedNames.size > 0
          ? "自动推断草稿，请核对后将 confirmed 改为 true"
          : "未自动匹配到 git 作者，请人工补充 gitAuthors / gitEmails 并确认",
    };
  }

  return {
    confirmed: existing?.confirmed ?? false,
    updatedAt: new Date().toISOString(),
    note: "禅道账号 → Git 作者映射（供 adf eval build 关联提交使用；人工核对后请将顶层 confirmed 改为 true）",
    mappings,
  };
}

function commitMatchesAuthor(
  commit: GitCommitRecord,
  account: string | undefined,
  realname: string | undefined,
  entry: AuthorMappingEntry | undefined,
): boolean {
  const cName = commit.authorName.trim().toLowerCase();
  const cEmail = commit.authorEmail.trim().toLowerCase();

  if (entry) {
    if (entry.gitEmails.some((e) => e.toLowerCase() === cEmail)) return true;
    if (entry.gitAuthors.some((a) => a.toLowerCase() === cName)) return true;
  }

  if (account) {
    const normAcc = normalizeToken(account);
    const normName = normalizeToken(commit.authorName);
    const normEmailLocal = normalizeToken(cEmail.split("@")[0] ?? "");
    if (normAcc.length >= 2 && (normName === normAcc || normEmailLocal === normAcc)) {
      return true;
    }
  }
  if (realname) {
    const normReal = normalizeToken(realname);
    const normName = normalizeToken(commit.authorName);
    if (normReal.length >= 2 && normName === normReal) {
      return true;
    }
  }
  return false;
}

function commitMentionsBugId(subject: string, bugId: number): boolean {
  const re = new RegExp(`(?:#|zentao#|bug[-_\\s#]?)${bugId}(?!\\d)`, "i");
  return re.test(subject);
}

export async function buildEvalCandidates(
  config: ResolvedAdfConfig,
  options: BuildEvalOptions = {},
): Promise<BuildEvalResult> {
  const months = options.months ?? 12;
  const nowMs = Date.now();
  const cutoffMs = nowMs - months * 30.5 * 24 * 3600 * 1000;
  const gitSinceMs = cutoffMs - 14 * 24 * 3600 * 1000;
  const sinceDate = new Date(cutoffMs).toISOString();
  const gitSinceIso = new Date(gitSinceMs).toISOString();

  const allBugs =
    options.bugs ?? (await createZentaoClient(config).listBugs()).bugs;

  const resolvedOrClosed = allBugs.filter((b) => {
    const st = b.status.toLowerCase();
    return st === "resolved" || st === "closed";
  });

  const inWindowBugs = resolvedOrClosed
    .filter((b) => {
      const ts = parseZentaoTimestamp(b.resolvedDate) ?? parseZentaoTimestamp(b.openedDate);
      return ts !== null && ts >= cutoffMs;
    })
    .sort((a, b) => b.id - a.id);

  const selectedBugs =
    options.limit !== undefined && options.limit > 0
      ? inWindowBugs.slice(0, options.limit)
      : inWindowBugs;

  // Scan git commits across all workspace repos (read-only)
  const reposIndex = discoverRepos(config, { refresh: false });
  const allCommits: GitCommitRecord[] = [];
  for (const repo of reposIndex.repos) {
    const commits = await scanRepoCommits(repo.name, repo.path, gitSinceIso);
    allCommits.push(...commits);
  }

  // Load or draft authors.json
  const authorsFile = path.resolve(
    options.authorsPath ?? path.join(config.paths.memoryDir, "authors.json"),
  );
  let existingAuthors: AuthorsMapFile | null = null;
  if (fs.existsSync(authorsFile)) {
    try {
      existingAuthors = readJsonFile(authorsFile, AuthorsMapFileSchema);
    } catch {
      existingAuthors = null;
    }
  }
  const authorsMap = buildDraftAuthorsMap(selectedBugs, allCommits, existingAuthors);
  writeJsonFile(authorsFile, authorsMap);

  const THREE_DAYS_MS = 3 * 24 * 3600 * 1000;
  const ONE_DAY_MS = 1 * 24 * 3600 * 1000;

  const candidateBugs: EvalCandidateBug[] = [];
  for (const bug of selectedBugs) {
    const resolvedTs = parseZentaoTimestamp(bug.resolvedDate);
    const resolverAccount = bug.resolvedBy?.account;
    const resolverRealname = bug.resolvedBy?.realname;
    const authorEntry = resolverAccount ? authorsMap.mappings[resolverAccount] : undefined;

    const matchedCommits: EvalCandidateCommit[] = [];
    for (const c of allCommits) {
      const reasons: Array<"bug-id-ref" | "author-window"> = [];
      if (commitMentionsBugId(c.subject, bug.id)) {
        reasons.push("bug-id-ref");
      }

      let hoursDelta: number | null = null;
      if (resolvedTs !== null) {
        const diffMs = c.timestampMs - resolvedTs;
        hoursDelta = Number((diffMs / 3600_000).toFixed(1));
        if (
          diffMs >= -THREE_DAYS_MS &&
          diffMs <= ONE_DAY_MS &&
          commitMatchesAuthor(c, resolverAccount, resolverRealname, authorEntry)
        ) {
          reasons.push("author-window");
        }
      }

      if (reasons.length > 0) {
        matchedCommits.push({
          repo: c.repo,
          sha: c.sha,
          shortSha: c.shortSha,
          date: c.date,
          authorName: c.authorName,
          authorEmail: c.authorEmail,
          subject: c.subject,
          files: c.files.slice(0, 30),
          matchReasons: reasons,
          hoursDelta,
        });
      }
    }

    if (matchedCommits.length === 0) continue;

    matchedCommits.sort((a, b) => {
      const aHasId = a.matchReasons.includes("bug-id-ref") ? 1 : 0;
      const bHasId = b.matchReasons.includes("bug-id-ref") ? 1 : 0;
      if (aHasId !== bHasId) return bHasId - aHasId;
      const aAbs = a.hoursDelta === null ? Infinity : Math.abs(a.hoursDelta);
      const bAbs = b.hoursDelta === null ? Infinity : Math.abs(b.hoursDelta);
      return aAbs - bAbs;
    });

    candidateBugs.push({
      bugId: bug.id,
      title: bug.title,
      status: bug.status,
      ...(bug.resolution ? { resolution: bug.resolution } : {}),
      ...(bug.product !== undefined ? { product: bug.product } : {}),
      ...(bug.productName ? { productName: bug.productName } : {}),
      ...(bug.project !== undefined ? { project: bug.project } : {}),
      ...(bug.projectName ? { projectName: bug.projectName } : {}),
      ...(bug.module !== undefined ? { module: bug.module } : {}),
      ...(bug.moduleName ? { moduleName: bug.moduleName } : {}),
      resolvedBy: bug.resolvedBy
        ? { account: bug.resolvedBy.account, realname: bug.resolvedBy.realname }
        : null,
      ...(bug.resolvedDate ? { resolvedDate: bug.resolvedDate } : {}),
      candidates: matchedCommits.slice(0, 8),
      verdict: null,
    });
  }

  const evalDir = config.paths.evalDir;
  ensureDir(evalDir);
  const candidatesFile = path.resolve(
    options.outPath ?? path.join(evalDir, "candidates.jsonl"),
  );
  ensureDir(path.dirname(candidatesFile));
  const jsonlBody = candidateBugs.map((row) => JSON.stringify(row)).join("\n");
  fs.writeFileSync(candidatesFile, jsonlBody ? `${jsonlBody}\n` : "", "utf8");

  const goldFile = path.join(evalDir, "gold.jsonl");
  let goldCount = 0;
  if (fs.existsSync(goldFile)) {
    goldCount = fs
      .readFileSync(goldFile, "utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0).length;
  }

  const nextSteps: string[] = [];
  if (!authorsMap.confirmed) {
    nextSteps.push(
      `请先审核作者映射草稿 ${authorsFile}，补全或修正禅道账号 → git 作者并将 confirmed 设为 true 后重跑 adf eval build`,
    );
  }
  nextSteps.push(
    `由 Agent 结合 Bug 详情与候选提交 diff 审核 ${candidatesFile}，用户抽检通过后写入 ${goldFile}`,
  );
  nextSteps.push("执行 adf eval match 评测文本召回命中率（目标先积累 50～100 条 gold 样本）");

  return {
    months,
    sinceDate,
    reposScanned: reposIndex.repos.length,
    commitsScanned: allCommits.length,
    totalResolvedOrClosed: resolvedOrClosed.length,
    inDateWindow: inWindowBugs.length,
    candidateBugCount: candidateBugs.length,
    candidatesFile,
    authorsFile,
    authorsConfirmed: authorsMap.confirmed,
    authorsCount: Object.keys(authorsMap.mappings).length,
    goldFile,
    goldCount,
    nextSteps,
  };
}
