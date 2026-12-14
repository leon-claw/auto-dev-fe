import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { type ResolvedAdfConfig } from "@adf/config";
import {
  AdfError,
  ensureDir,
  execCommand,
  EXIT_ARG_ERROR,
  EXIT_ERROR,
  readJsonFile,
  requireConfirm,
  writeJsonFile,
} from "@adf/core";
import { discoverRepos, inspectRepository, type RepoInfo } from "./repos.js";

const TASK_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const META_DIR_NAME = ".meta";
const DIFF_DIR_NAME = ".diffs";
const DEV_STATE_FILE = ".adf-dev.json";

export const WorktreeMetaSchema = z.object({
  repo: z.string(),
  repoPath: z.string(),
  taskId: z.string(),
  branch: z.string(),
  baseBranch: z.string(),
  worktreePath: z.string(),
  createdAt: z.string(),
});

export type WorktreeMeta = z.infer<typeof WorktreeMetaSchema>;

export const DevServerStateSchema = z.object({
  pid: z.number().int().positive(),
  port: z.number().int().positive(),
  url: z.string(),
  cmd: z.string(),
  logPath: z.string(),
  startedAt: z.string(),
  app: z.string().optional(),
});

export type DevServerState = z.infer<typeof DevServerStateSchema>;

export function validateTaskId(taskId: string): string {
  const trimmed = taskId.trim();
  if (!TASK_ID_RE.test(trimmed) || trimmed.includes("..")) {
    throw new AdfError(
      "INVALID_TASK_ID",
      `非法的 taskId: ${taskId}（仅允许字母、数字、点、下划线、连字符）`,
      { exitCode: EXIT_ARG_ERROR },
    );
  }
  return trimmed;
}

function getWorktreeDirName(repo: string, taskId: string): string {
  return `${repo}--${taskId}`;
}

function getMetaDir(config: ResolvedAdfConfig): string {
  return path.join(config.paths.worktreesDir, META_DIR_NAME);
}

function getMetaFilePath(config: ResolvedAdfConfig, repo: string, taskId: string): string {
  return path.join(getMetaDir(config), `${getWorktreeDirName(repo, taskId)}.json`);
}

export function getDevStateFilePath(worktreePath: string): string {
  return path.join(worktreePath, DEV_STATE_FILE);
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function stopDevServerIfRunning(worktreePath: string): {
  stopped: boolean;
  pid?: number;
  port?: number;
} {
  const statePath = getDevStateFilePath(worktreePath);
  if (!fs.existsSync(statePath)) {
    return { stopped: false };
  }
  let state: DevServerState | null = null;
  try {
    state = readJsonFile(statePath, DevServerStateSchema);
  } catch {
    try {
      fs.unlinkSync(statePath);
    } catch {
      // ignore
    }
    return { stopped: false };
  }

  let stopped = false;
  if (isProcessAlive(state.pid)) {
    try {
      // Try killing process group first (detached child), fallback to single pid
      process.kill(-state.pid, "SIGTERM");
      stopped = true;
    } catch {
      try {
        process.kill(state.pid, "SIGTERM");
        stopped = true;
      } catch {
        // ignore
      }
    }
  }

  try {
    fs.unlinkSync(statePath);
  } catch {
    // ignore
  }
  return { stopped, pid: state.pid, port: state.port };
}

function findRepoInfo(config: ResolvedAdfConfig, repoName: string): RepoInfo {
  const reposIndex = discoverRepos(config, { refresh: false });
  const found = reposIndex.repos.find((r) => r.name === repoName);
  if (found) return found;

  const directPath = path.join(config.workspaceRoot, repoName);
  if (fs.existsSync(path.join(directPath, ".git"))) {
    return inspectRepository(directPath, repoName);
  }

  throw new AdfError("REPO_NOT_FOUND", `在工作区 ${config.workspaceRoot} 中未找到仓库: ${repoName}`, {
    exitCode: EXIT_ARG_ERROR,
    hint: `可用仓库: ${reposIndex.repos.map((r) => r.name).join(", ") || "（空）"}`,
  });
}

async function getCurrentBranchOrHead(repoDir: string): Promise<string> {
  const res = await execCommand("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: repoDir,
    timeoutMs: 10_000,
  });
  if (res.exitCode !== 0) {
    throw new AdfError("GIT_ERROR", `无法获取仓库当前分支: ${res.stderr.trim()}`, {
      exitCode: EXIT_ERROR,
    });
  }
  const branch = res.stdout.trim();
  if (branch === "HEAD") {
    const shaRes = await execCommand("git", ["rev-parse", "HEAD"], {
      cwd: repoDir,
      timeoutMs: 10_000,
    });
    return shaRes.stdout.trim();
  }
  return branch;
}

async function getGitStatusEntries(dir: string): Promise<Array<{ status: string; file: string }>> {
  const res = await execCommand("git", ["status", "--porcelain", "-uall"], {
    cwd: dir,
    timeoutMs: 15_000,
  });
  if (res.exitCode !== 0) return [];
  const entries: Array<{ status: string; file: string }> = [];
  for (const rawLine of res.stdout.split(/\r?\n/)) {
    if (!rawLine || rawLine.length < 4) continue;
    const status = rawLine.slice(0, 2);
    let file = rawLine.slice(3).trim();
    if (file.includes(" -> ")) {
      file = file.split(" -> ").pop()?.trim() ?? file;
    }
    if (file.startsWith('"') && file.endsWith('"')) {
      file = file.slice(1, -1);
    }
    if (file === DEV_STATE_FILE || /^\.adf-[a-z-]+\.json$/.test(file)) {
      continue;
    }
    entries.push({ status, file });
  }
  return entries;
}

export function resolveWorktreeMeta(
  config: ResolvedAdfConfig,
  taskId: string,
  repoName?: string,
): WorktreeMeta {
  const cleanTaskId = validateTaskId(taskId);
  const all = loadAllWorktreeMetas(config);
  const matches = all.filter(
    (m) => m.taskId === cleanTaskId && (!repoName || m.repo === repoName),
  );

  if (matches.length === 0) {
    throw new AdfError(
      "WORKTREE_NOT_FOUND",
      `未找到任务 ${cleanTaskId}${repoName ? `（仓库 ${repoName}）` : ""} 对应的 worktree`,
      {
        exitCode: EXIT_ERROR,
        hint: "运行 adf ws list 查看当前已创建的隔离 worktree",
      },
    );
  }
  if (matches.length > 1) {
    throw new AdfError(
      "WORKTREE_AMBIGUOUS",
      `任务 ${cleanTaskId} 匹配到多个仓库的 worktree: ${matches.map((m) => m.repo).join(", ")}`,
      {
        exitCode: EXIT_ARG_ERROR,
        hint: "请通过 --repo <repo> 指定目标仓库",
      },
    );
  }

  const meta = matches[0]!;
  if (!fs.existsSync(meta.worktreePath)) {
    throw new AdfError("WORKTREE_MISSING_DIR", `worktree 目录不存在: ${meta.worktreePath}`, {
      exitCode: EXIT_ERROR,
      hint: "可运行 adf ws clean 清理残留记录后重新创建",
    });
  }
  return meta;
}

export function loadAllWorktreeMetas(config: ResolvedAdfConfig): WorktreeMeta[] {
  const metaDir = getMetaDir(config);
  if (!fs.existsSync(metaDir)) return [];

  const metas: WorktreeMeta[] = [];
  for (const entry of fs.readdirSync(metaDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    try {
      metas.push(readJsonFile(path.join(metaDir, entry.name), WorktreeMetaSchema));
    } catch {
      // ignore corrupted entry
    }
  }
  metas.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return metas;
}

export interface CreateWorktreeResult {
  repo: string;
  repoPath: string;
  taskId: string;
  branch: string;
  baseBranch: string;
  worktreePath: string;
  mainWorktreeDirty: boolean;
  mainWorktreeNotice?: string;
  dependenciesInstalled: boolean;
  installCommand?: string;
  installDurationMs?: number;
}

function copyMissingLocalConfigFiles(mainRepoPath: string, worktreePath: string): string[] {
  const copied: string[] = [];
  const candidates = new Set<string>();

  // 1. Local .env*.local overrides
  try {
    for (const entry of fs.readdirSync(mainRepoPath, { withFileTypes: true })) {
      if (entry.isFile() && /^\.env(?:\.[^.]+)?\.local$/.test(entry.name)) {
        candidates.add(entry.name);
      }
    }
  } catch {
    // ignore
  }

  // 2. Relative files imported directly by vite.config.* or nuxt.config.*
  for (const cfgFile of [
    "vite.config.ts",
    "vite.config.js",
    "vite.config.mjs",
    "nuxt.config.ts",
    "nuxt.config.js",
    "nuxt.config.mjs",
  ]) {
    const absCfg = path.join(worktreePath, cfgFile);
    if (!fs.existsSync(absCfg)) continue;
    try {
      const content = fs.readFileSync(absCfg, "utf8");
      const importRe = /(?:from|require\s*\()\s*["'](\.[^"']+)["']/g;
      let m: RegExpExecArray | null;
      while ((m = importRe.exec(content)) !== null) {
        const rel = m[1]?.trim();
        if (rel) candidates.add(rel.replace(/^\.\//, ""));
      }
    } catch {
      // ignore
    }
  }

  for (const rel of candidates) {
    const src = path.resolve(mainRepoPath, rel);
    const dst = path.resolve(worktreePath, rel);
    if (!src.startsWith(mainRepoPath) || !dst.startsWith(worktreePath)) continue;
    if (fs.existsSync(src) && fs.statSync(src).isFile() && !fs.existsSync(dst)) {
      ensureDir(path.dirname(dst));
      fs.copyFileSync(src, dst);
      copied.push(rel);
    }
  }

  return copied;
}

export async function createWorktree(
  config: ResolvedAdfConfig,
  repoName: string,
  options: { taskId: string; base?: string; installDeps?: boolean },
): Promise<CreateWorktreeResult> {
  const cleanTaskId = validateTaskId(options.taskId);
  const repoInfo = findRepoInfo(config, repoName);
  const worktreePath = path.join(
    config.paths.worktreesDir,
    getWorktreeDirName(repoInfo.name, cleanTaskId),
  );
  const branch = `adf/${cleanTaskId}`;

  if (fs.existsSync(worktreePath)) {
    throw new AdfError("WORKTREE_EXISTS", `worktree 已存在: ${worktreePath}`, {
      exitCode: EXIT_ERROR,
      hint: `如需重建请先执行 adf ws clean ${cleanTaskId} --repo ${repoInfo.name}`,
    });
  }

  // Strictly NO git fetch or git pull (DESIGN.md §10.1 & §13)
  const baseBranch = options.base?.trim() || (await getCurrentBranchOrHead(repoInfo.path));
  const mainDirtyEntries = await getGitStatusEntries(repoInfo.path);
  const mainWorktreeDirty = mainDirtyEntries.length > 0;

  ensureDir(config.paths.worktreesDir);

  // Check whether branch already exists locally
  const branchCheck = await execCommand("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], {
    cwd: repoInfo.path,
    timeoutMs: 10_000,
  });

  const addArgs =
    branchCheck.exitCode === 0
      ? ["worktree", "add", worktreePath, branch]
      : ["worktree", "add", "-b", branch, worktreePath, baseBranch];

  const addRes = await execCommand("git", addArgs, {
    cwd: repoInfo.path,
    timeoutMs: 60_000,
  });

  if (addRes.exitCode !== 0) {
    throw new AdfError(
      "WORKTREE_CREATE_FAILED",
      `创建 git worktree 失败: ${(addRes.stderr || addRes.stdout).trim()}`,
      {
        exitCode: EXIT_ERROR,
        hint: "请确认基准分支存在且该分支未被其他 worktree 检出",
      },
    );
  }

  const meta: WorktreeMeta = {
    repo: repoInfo.name,
    repoPath: repoInfo.path,
    taskId: cleanTaskId,
    branch,
    baseBranch,
    worktreePath,
    createdAt: new Date().toISOString(),
  };
  writeJsonFile(getMetaFilePath(config, repoInfo.name, cleanTaskId), meta);

  // Generically copy gitignored local config files (e.g. .env*.local or local JSON/JS files
  // statically imported by vite.config.* / nuxt.config.*) from main repo into worktree so dev server works.
  copyMissingLocalConfigFiles(repoInfo.path, worktreePath);

  let dependenciesInstalled = false;
  let installCommand: string | undefined;
  let installDurationMs: number | undefined;

  const shouldInstall =
    options.installDeps !== false && fs.existsSync(path.join(worktreePath, "package.json"));

  if (shouldInstall) {
    const pm = repoInfo.packageManager === "unknown" ? "pnpm" : repoInfo.packageManager;
    const args =
      pm === "pnpm"
        ? ["install", "--prefer-offline", "--frozen-lockfile"]
        : pm === "yarn"
          ? ["install", "--frozen-lockfile"]
          : ["ci"];
    installCommand = `${pm} ${args.join(" ")}`;
    const instStart = Date.now();
    let instRes = await execCommand(pm, args, {
      cwd: worktreePath,
      timeoutMs: 180_000,
    });
    if (instRes.exitCode !== 0 && pm === "pnpm") {
      // Fallback without --frozen-lockfile if lockfile has minor mismatch
      installCommand = "pnpm install --prefer-offline";
      instRes = await execCommand("pnpm", ["install", "--prefer-offline"], {
        cwd: worktreePath,
        timeoutMs: 180_000,
      });
    }
    installDurationMs = Date.now() - instStart;
    dependenciesInstalled = instRes.exitCode === 0;
  }

  return {
    repo: repoInfo.name,
    repoPath: repoInfo.path,
    taskId: cleanTaskId,
    branch,
    baseBranch,
    worktreePath,
    mainWorktreeDirty,
    ...(mainWorktreeDirty
      ? {
          mainWorktreeNotice: `主工作区存在 ${mainDirtyEntries.length} 项未提交改动，已完全隔离，未受本次 worktree 创建影响`,
        }
      : {}),
    dependenciesInstalled,
    ...(installCommand ? { installCommand } : {}),
    ...(installDurationMs !== undefined ? { installDurationMs } : {}),
  };
}

export interface WorktreeListItem extends WorktreeMeta {
  exists: boolean;
  dirtyFiles: number;
  aheadCommits: number;
  devServer?: {
    running: boolean;
    pid: number;
    port: number;
    url: string;
  };
}

export async function listWorktrees(config: ResolvedAdfConfig): Promise<{
  worktreesDir: string;
  worktrees: WorktreeListItem[];
}> {
  const metas = loadAllWorktreeMetas(config);
  const items: WorktreeListItem[] = [];

  for (const meta of metas) {
    const exists = fs.existsSync(meta.worktreePath);
    let dirtyFiles = 0;
    let aheadCommits = 0;
    let devServer: WorktreeListItem["devServer"];

    if (exists) {
      dirtyFiles = (await getGitStatusEntries(meta.worktreePath)).length;
      const aheadRes = await execCommand(
        "git",
        ["rev-list", "--count", `${meta.baseBranch}..${meta.branch}`],
        { cwd: meta.worktreePath, timeoutMs: 5_000 },
      );
      if (aheadRes.exitCode === 0) {
        aheadCommits = Number(aheadRes.stdout.trim()) || 0;
      }

      const devFile = getDevStateFilePath(meta.worktreePath);
      if (fs.existsSync(devFile)) {
        try {
          const state = readJsonFile(devFile, DevServerStateSchema);
          devServer = {
            running: isProcessAlive(state.pid),
            pid: state.pid,
            port: state.port,
            url: state.url,
          };
        } catch {
          // ignore
        }
      }
    }

    items.push({
      ...meta,
      exists,
      dirtyFiles,
      aheadCommits,
      ...(devServer ? { devServer } : {}),
    });
  }

  return {
    worktreesDir: config.paths.worktreesDir,
    worktrees: items,
  };
}

export interface CleanWorktreeResult {
  repo: string;
  taskId: string;
  worktreePath: string;
  branch: string;
  devServerStopped: boolean;
  worktreeRemoved: boolean;
  branchDeleted: boolean;
  branchRetained: boolean;
  aheadCommits: number;
  note?: string;
}

export async function cleanWorktree(
  config: ResolvedAdfConfig,
  taskId: string,
  options: { repo?: string } = {},
): Promise<CleanWorktreeResult> {
  const cleanTaskId = validateTaskId(taskId);
  const all = loadAllWorktreeMetas(config);
  const matches = all.filter(
    (m) => m.taskId === cleanTaskId && (!options.repo || m.repo === options.repo),
  );
  if (matches.length === 0) {
    throw new AdfError("WORKTREE_NOT_FOUND", `未找到任务 ${cleanTaskId} 的 worktree 记录`, {
      exitCode: EXIT_ERROR,
      hint: "运行 adf ws list 查看当前 worktree",
    });
  }
  if (matches.length > 1) {
    throw new AdfError(
      "WORKTREE_AMBIGUOUS",
      `任务 ${cleanTaskId} 匹配到多个仓库: ${matches.map((m) => m.repo).join(", ")}`,
      { exitCode: EXIT_ARG_ERROR, hint: "请通过 --repo 指定仓库" },
    );
  }

  const meta = matches[0]!;
  const devStop = stopDevServerIfRunning(meta.worktreePath);

  let aheadCommits = 0;
  const aheadRes = await execCommand(
    "git",
    ["rev-list", "--count", `${meta.baseBranch}..${meta.branch}`],
    { cwd: meta.repoPath, timeoutMs: 10_000 },
  );
  if (aheadRes.exitCode === 0) {
    aheadCommits = Number(aheadRes.stdout.trim()) || 0;
  }

  let worktreeRemoved = false;
  if (fs.existsSync(meta.worktreePath)) {
    const rmRes = await execCommand("git", ["worktree", "remove", "--force", meta.worktreePath], {
      cwd: meta.repoPath,
      timeoutMs: 30_000,
    });
    if (rmRes.exitCode === 0) {
      worktreeRemoved = true;
    } else {
      // Fallback: remove directory under .adf/worktrees and prune
      if (meta.worktreePath.startsWith(config.paths.worktreesDir)) {
        fs.rmSync(meta.worktreePath, { recursive: true, force: true });
        await execCommand("git", ["worktree", "prune"], { cwd: meta.repoPath, timeoutMs: 10_000 });
        worktreeRemoved = true;
      }
    }
  } else {
    await execCommand("git", ["worktree", "prune"], { cwd: meta.repoPath, timeoutMs: 10_000 });
    worktreeRemoved = true;
  }

  // Delete branch ONLY when aheadCommits === 0 using safe `git branch -d` (NEVER -D!)
  let branchDeleted = false;
  let branchRetained = false;
  let note: string | undefined;

  if (aheadCommits === 0) {
    const delRes = await execCommand("git", ["branch", "-d", meta.branch], {
      cwd: meta.repoPath,
      timeoutMs: 10_000,
    });
    if (delRes.exitCode === 0) {
      branchDeleted = true;
    } else {
      branchRetained = true;
      note = `分支 ${meta.branch} 未能安全删除（${delRes.stderr.trim() || "存在未合并内容"}），已保留分支`;
    }
  } else {
    branchRetained = true;
    note = `分支 ${meta.branch} 包含 ${aheadCommits} 个新提交，按安全规范保留分支（未强制删除）`;
  }

  const metaPath = getMetaFilePath(config, meta.repo, meta.taskId);
  try {
    if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
  } catch {
    // ignore
  }

  return {
    repo: meta.repo,
    taskId: meta.taskId,
    worktreePath: meta.worktreePath,
    branch: meta.branch,
    devServerStopped: devStop.stopped,
    worktreeRemoved,
    branchDeleted,
    branchRetained,
    aheadCommits,
    ...(note ? { note } : {}),
  };
}

export interface DiffWorktreeResult {
  repo: string;
  taskId: string;
  branch: string;
  worktreePath: string;
  diffPatchPath: string;
  files: Array<{ status: string; file: string; absPath: string }>;
  stat: string;
  empty: boolean;
}

export async function diffWorktree(
  config: ResolvedAdfConfig,
  taskId: string,
  options: { repo?: string; outPath?: string } = {},
): Promise<DiffWorktreeResult> {
  const meta = resolveWorktreeMeta(config, taskId, options.repo);
  const statusEntries = await getGitStatusEntries(meta.worktreePath);

  const excludePathspecs = ["--", ".", `:!${DEV_STATE_FILE}`];
  const [diffRes, statRes] = await Promise.all([
    execCommand("git", ["diff", "HEAD", ...excludePathspecs], {
      cwd: meta.worktreePath,
      timeoutMs: 30_000,
    }),
    execCommand("git", ["diff", "--stat", "HEAD", ...excludePathspecs], {
      cwd: meta.worktreePath,
      timeoutMs: 15_000,
    }),
  ]);

  let fullPatch = diffRes.stdout;

  // Include untracked text files as pseudo-diff sections so reviewers see new files too
  const untracked = statusEntries.filter((e) => e.status === "??");
  for (const item of untracked) {
    const abs = path.join(meta.worktreePath, item.file);
    if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) continue;
    try {
      const noIdx = await execCommand(
        "git",
        ["diff", "--no-index", "--", "/dev/null", item.file],
        { cwd: meta.worktreePath, timeoutMs: 10_000 },
      );
      if (noIdx.stdout) {
        fullPatch += (fullPatch && !fullPatch.endsWith("\n") ? "\n" : "") + noIdx.stdout;
      }
    } catch {
      // ignore binary/unreadable
    }
  }

  const diffPatchPath = path.resolve(
    options.outPath ??
      path.join(
        config.paths.worktreesDir,
        DIFF_DIR_NAME,
        `${getWorktreeDirName(meta.repo, meta.taskId)}.patch`,
      ),
  );
  ensureDir(path.dirname(diffPatchPath));
  fs.writeFileSync(diffPatchPath, fullPatch, "utf8");

  return {
    repo: meta.repo,
    taskId: meta.taskId,
    branch: meta.branch,
    worktreePath: meta.worktreePath,
    diffPatchPath,
    files: statusEntries.map((e) => ({
      status: e.status.trim() || "M",
      file: e.file,
      absPath: path.join(meta.worktreePath, e.file),
    })),
    stat: statRes.stdout.trim(),
    empty: statusEntries.length === 0 && !fullPatch.trim(),
  };
}

export interface CheckStepResult {
  name: string;
  command: string;
  scope: "changed-files" | "full-filtered" | "full";
  ok: boolean;
  exitCode: number | null;
  changedFileIssues: string[];
  preExistingIssueCount: number;
  durationMs: number;
  outputSnippet: string;
}

export interface CheckWorktreeResult {
  repo: string;
  taskId: string;
  worktreePath: string;
  ok: boolean;
  changedFiles: string[];
  steps: CheckStepResult[];
}

function splitDiagnosticLines(
  output: string,
  changedFiles: readonly string[],
): { changedFileIssues: string[]; preExistingIssueCount: number } {
  const changedNorm = changedFiles.map((f) => f.replace(/\\/g, "/"));
  const changedFileIssues: string[] = [];
  let preExistingIssueCount = 0;

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const looksLikeError = /error TS\d+|:\d+:\d+\s*-\s*error|\berror\b/i.test(line);
    if (!looksLikeError) continue;

    const hitsChanged = changedNorm.some((f) => line.includes(f));
    if (hitsChanged) {
      changedFileIssues.push(line);
    } else {
      preExistingIssueCount += 1;
    }
  }
  return { changedFileIssues, preExistingIssueCount };
}

function parseShellLikeCmd(cmdStr: string): { bin: string; args: string[] } {
  const parts = cmdStr.trim().split(/\s+/).filter(Boolean);
  return { bin: parts[0] ?? cmdStr, args: parts.slice(1) };
}

export async function checkWorktree(
  config: ResolvedAdfConfig,
  taskId: string,
  options: { repo?: string } = {},
): Promise<CheckWorktreeResult> {
  const meta = resolveWorktreeMeta(config, taskId, options.repo);
  const repoInfo = findRepoInfo(config, meta.repo);
  const statusEntries = await getGitStatusEntries(meta.worktreePath);
  const changedFiles = statusEntries
    .filter((e) => !e.status.includes("D"))
    .map((e) => e.file);

  const steps: CheckStepResult[] = [];

  if (changedFiles.length === 0) {
    return {
      repo: meta.repo,
      taskId: meta.taskId,
      worktreePath: meta.worktreePath,
      ok: true,
      changedFiles: [],
      steps: [],
    };
  }

  // 1. Custom checks from repos.override.yaml take precedence if provided
  if (repoInfo.override?.checks && repoInfo.override.checks.length > 0) {
    for (const checkCmd of repoInfo.override.checks) {
      const { bin, args } = parseShellLikeCmd(checkCmd);
      const res = await execCommand(bin, args, {
        cwd: meta.worktreePath,
        timeoutMs: 180_000,
      });
      const combined = `${res.stdout}\n${res.stderr}`.trim();
      const { changedFileIssues, preExistingIssueCount } = splitDiagnosticLines(
        combined,
        changedFiles,
      );
      steps.push({
        name: `custom:${checkCmd}`,
        command: checkCmd,
        scope: "full-filtered",
        ok: res.exitCode === 0 || (changedFileIssues.length === 0 && preExistingIssueCount > 0),
        exitCode: res.exitCode,
        changedFileIssues,
        preExistingIssueCount,
        durationMs: res.durationMs,
        outputSnippet: combined.slice(0, 1500),
      });
    }
  } else {
    // 2. Lint: run eslint directly on ONLY changed JS/TS/Vue files when available
    const lintableFiles = changedFiles.filter((f) => /\.(?:vue|ts|tsx|js|jsx|mts|mjs)$/i.test(f));
    const localEslint = path.join(meta.worktreePath, "node_modules", ".bin", "eslint");

    if (lintableFiles.length > 0 && fs.existsSync(localEslint)) {
      const res = await execCommand(localEslint, ["--no-warn-ignored", ...lintableFiles], {
        cwd: meta.worktreePath,
        timeoutMs: 120_000,
      });
      const combined = `${res.stdout}\n${res.stderr}`.trim();
      steps.push({
        name: "lint",
        command: `eslint ${lintableFiles.join(" ")}`,
        scope: "changed-files",
        ok: res.exitCode === 0,
        exitCode: res.exitCode,
        changedFileIssues: res.exitCode === 0 ? [] : combined.split(/\r?\n/).filter(Boolean).slice(0, 30),
        preExistingIssueCount: 0,
        durationMs: res.durationMs,
        outputSnippet: combined.slice(0, 1500),
      });
    } else if (lintableFiles.length > 0 && repoInfo.scripts.lint) {
      const { bin, args } = parseShellLikeCmd(repoInfo.scripts.lint);
      const res = await execCommand(bin, args, {
        cwd: meta.worktreePath,
        timeoutMs: 180_000,
      });
      const combined = `${res.stdout}\n${res.stderr}`.trim();
      const { changedFileIssues, preExistingIssueCount } = splitDiagnosticLines(
        combined,
        changedFiles,
      );
      steps.push({
        name: "lint",
        command: repoInfo.scripts.lint,
        scope: "full-filtered",
        ok: res.exitCode === 0 || (changedFileIssues.length === 0 && preExistingIssueCount > 0),
        exitCode: res.exitCode,
        changedFileIssues,
        preExistingIssueCount,
        durationMs: res.durationMs,
        outputSnippet: combined.slice(0, 1500),
      });
    }

    // 3. Type-check: run repo typeCheck script, filtering diagnostics to changed files
    if (repoInfo.scripts.typeCheck) {
      const { bin, args } = parseShellLikeCmd(repoInfo.scripts.typeCheck);
      const res = await execCommand(bin, args, {
        cwd: meta.worktreePath,
        timeoutMs: 180_000,
      });
      const combined = `${res.stdout}\n${res.stderr}`.trim();
      const { changedFileIssues, preExistingIssueCount } = splitDiagnosticLines(
        combined,
        changedFiles,
      );
      const ok =
        res.exitCode === 0 || (changedFileIssues.length === 0 && preExistingIssueCount > 0);
      steps.push({
        name: "type-check",
        command: repoInfo.scripts.typeCheck,
        scope: "full-filtered",
        ok,
        exitCode: res.exitCode,
        changedFileIssues,
        preExistingIssueCount,
        durationMs: res.durationMs,
        outputSnippet: combined.slice(0, 1500),
      });
    }
  }

  return {
    repo: meta.repo,
    taskId: meta.taskId,
    worktreePath: meta.worktreePath,
    ok: steps.every((s) => s.ok),
    changedFiles,
    steps,
  };
}

export interface CommitWorktreeResult {
  repo: string;
  taskId: string;
  branch: string;
  worktreePath: string;
  commitSha: string;
  message: string;
  filesCommitted: string[];
}

export async function commitWorktree(
  config: ResolvedAdfConfig,
  taskId: string,
  options: { message: string; repo?: string; confirm?: boolean },
): Promise<CommitWorktreeResult> {
  const message = options.message.trim();
  if (!message) {
    throw new AdfError("INVALID_ARGUMENT", "commit message 不能为空", {
      exitCode: EXIT_ARG_ERROR,
    });
  }

  const meta = resolveWorktreeMeta(config, taskId, options.repo);
  const statusEntries = await getGitStatusEntries(meta.worktreePath);
  const files = statusEntries.map((e) => e.file);

  // Always enforce --confirm gate (DESIGN.md D4 & §13)
  requireConfirm(options.confirm, "adf ws commit（本地 git commit，不 push）", {
    repo: meta.repo,
    taskId: meta.taskId,
    branch: meta.branch,
    worktreePath: meta.worktreePath,
    message,
    files,
  });

  if (files.length === 0) {
    throw new AdfError("NOTHING_TO_COMMIT", "当前 worktree 没有可提交的改动", {
      exitCode: EXIT_ERROR,
    });
  }

  const addRes = await execCommand("git", ["add", "--all", "--", ".", `:!${DEV_STATE_FILE}`], {
    cwd: meta.worktreePath,
    timeoutMs: 30_000,
  });
  if (addRes.exitCode !== 0) {
    throw new AdfError("GIT_ADD_FAILED", `git add 失败: ${addRes.stderr.trim()}`, {
      exitCode: EXIT_ERROR,
    });
  }

  const commitRes = await execCommand("git", ["commit", "-m", message], {
    cwd: meta.worktreePath,
    timeoutMs: 30_000,
  });
  if (commitRes.exitCode !== 0) {
    throw new AdfError(
      "GIT_COMMIT_FAILED",
      `git commit 失败: ${(commitRes.stderr || commitRes.stdout).trim()}`,
      { exitCode: EXIT_ERROR },
    );
  }

  const shaRes = await execCommand("git", ["rev-parse", "HEAD"], {
    cwd: meta.worktreePath,
    timeoutMs: 10_000,
  });

  return {
    repo: meta.repo,
    taskId: meta.taskId,
    branch: meta.branch,
    worktreePath: meta.worktreePath,
    commitSha: shaRes.stdout.trim(),
    message,
    filesCommitted: files,
  };
}
