import fs from "node:fs";
import path from "node:path";
import { type ResolvedAdfConfig } from "@adf/config";
import { type DoctorCheckTask, execCommand } from "@adf/core";

export interface WorkspaceGitDir {
  name: string;
  dir: string;
}

export function listWorkspaceGitDirs(workspaceRoot: string): WorkspaceGitDir[] {
  if (!fs.existsSync(workspaceRoot)) {
    return [];
  }
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(workspaceRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const repos: WorkspaceGitDir[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) {
      continue;
    }
    const dir = path.join(workspaceRoot, entry.name);
    if (fs.existsSync(path.join(dir, ".git"))) {
      repos.push({ name: entry.name, dir });
    }
  }
  repos.sort((a, b) => a.name.localeCompare(b.name));
  return repos;
}

export function createGitRemoteDoctorTasks(config: ResolvedAdfConfig): DoctorCheckTask[] {
  const repos = listWorkspaceGitDirs(config.workspaceRoot);
  if (repos.length === 0) {
    return [
      {
        name: "git.remote",
        run: async () => ({
          ok: false,
          code: "WORKSPACE_NO_REPOS",
          detail: `在 ${config.workspaceRoot} 下未发现 git 仓库`,
          hint: "请检查 workspaceRoot 配置或目录权限",
        }),
      },
    ];
  }

  return repos.map((repo) => ({
    name: `git.remote:${repo.name}`,
    run: async (timeoutMs) => {
      const res = await execCommand("git", ["ls-remote", "--heads", "origin"], {
        cwd: repo.dir,
        timeoutMs,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes -o ConnectTimeout=5",
        },
      });
      if (res.timedOut) {
        return {
          ok: false,
          code: "GIT_REMOTE_TIMEOUT",
          detail: `git ls-remote 超时（>${timeoutMs}ms）`,
          hint: "请检查网络连接或 SSH 密钥配置",
        };
      }
      if (res.exitCode !== 0) {
        return {
          ok: false,
          code: "GIT_REMOTE_FAILED",
          detail: (res.stderr || res.stdout).trim().slice(0, 200) || `exit=${res.exitCode}`,
          hint: "请确认仓库 origin 远端可达且本机 git 认证有效",
        };
      }
      const headCount = res.stdout.trim() ? res.stdout.trim().split("\n").length : 0;
      return {
        ok: true,
        detail: `${headCount} remote branch(es)`,
      };
    },
  }));
}
