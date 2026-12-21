import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX_BUFFER = 512 * 1024 * 1024;

export function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Buffer {
  return execFileSync("git", args, {
    cwd,
    maxBuffer: MAX_BUFFER,
    stdio: ["ignore", "pipe", "pipe"],
    env: env ? { ...process.env, ...env } : process.env,
  });
}

function splitZ(buf: Buffer): string[] {
  return buf
    .toString("utf8")
    .split("\0")
    .filter((s) => s.length > 0);
}

/** 被评测的一棵文件树：可以是磁盘上的工作区，也可以是某个 git 提交 */
export interface TreeSource {
  readonly label: string;
  list(): string[];
  read(file: string): Buffer | null;
  /** 相对基线提交的改动文件（含新增未跟踪文件） */
  changedFrom(base: string): string[];
  /** 相对基线的完整二进制 diff */
  diffFrom(base: string): string;
}

export function worktreeSource(dir: string): TreeSource {
  const root = path.resolve(dir);
  let cached: string[] | null = null;
  return {
    label: root,
    list() {
      cached ??= splitZ(git(root, ["ls-files", "-co", "--exclude-standard", "-z"]));
      return cached;
    },
    read(file) {
      const abs = path.join(root, file);
      try {
        return fs.readFileSync(abs);
      } catch {
        return null;
      }
    },
    changedFrom(base) {
      const tracked = splitZ(git(root, ["diff", "--name-only", "-z", base]));
      const untracked = splitZ(git(root, ["ls-files", "-o", "--exclude-standard", "-z"]));
      return [...new Set([...tracked, ...untracked])].sort();
    },
    diffFrom(base) {
      // 使用临时 index，包含未跟踪文件，且不改动工作区自身的 index
      const tmpIndex = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "adf-bench-idx-")), "index");
      const env = { GIT_INDEX_FILE: tmpIndex };
      try {
        git(root, ["read-tree", base], env);
        git(root, ["add", "-A"], env);
        return git(root, ["diff", "--cached", "--binary", base], env).toString("utf8");
      } finally {
        fs.rmSync(path.dirname(tmpIndex), { recursive: true, force: true });
      }
    },
  };
}

export function revSource(repoDir: string, rev: string): TreeSource {
  const root = path.resolve(repoDir);
  let cached: string[] | null = null;
  return {
    label: `${root}@${rev}`,
    list() {
      cached ??= splitZ(git(root, ["ls-tree", "-r", "--name-only", "-z", rev]));
      return cached;
    },
    read(file) {
      try {
        return git(root, ["show", `${rev}:${file}`]);
      } catch {
        return null;
      }
    },
    changedFrom(base) {
      return splitZ(git(root, ["diff", "--name-only", "-z", base, rev])).sort();
    },
    diffFrom(base) {
      return git(root, ["diff", "--binary", base, rev]).toString("utf8");
    },
  };
}

export function commitExists(repoDir: string, sha: string): boolean {
  try {
    git(repoDir, ["cat-file", "-e", `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}
