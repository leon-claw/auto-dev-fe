import fs from "node:fs";
import path from "node:path";
import { type ResolvedAdfConfig } from "@adf/config";
import { type DoctorCheckTask, execCommand } from "@adf/core";

function formatAge(isoDate: string): string {
  const diffMs = Math.max(0, Date.now() - Date.parse(isoDate));
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function createKbDoctorTask(config: ResolvedAdfConfig): DoctorCheckTask {
  return {
    name: "kb.index",
    run: async (timeoutMs) => {
      const indexDir = config.paths.indexDir;
      if (!fs.existsSync(indexDir)) {
        return {
          ok: false,
          code: "KB_INDEX_MISSING",
          detail: "尚未构建代码知识索引",
          hint: "请运行 adf kb build 构建索引",
        };
      }

      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(indexDir, { withFileTypes: true });
      } catch {
        return {
          ok: false,
          code: "KB_INDEX_UNREADABLE",
          detail: `无法读取索引目录: ${indexDir}`,
        };
      }

      const repoDirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
      const indexedRepos: Array<{ name: string; builtAt?: string; head?: string }> = [];
      const stale: string[] = [];

      for (const repoName of repoDirs) {
        const metaFile = path.join(indexDir, repoName, "meta.json");
        if (!fs.existsSync(metaFile)) continue;
        try {
          const meta = JSON.parse(fs.readFileSync(metaFile, "utf8")) as {
            builtAt?: string;
            head?: string;
          };
          indexedRepos.push({ name: repoName, builtAt: meta.builtAt, head: meta.head });

          const repoPath = path.join(config.workspaceRoot, repoName);
          if (meta.head && fs.existsSync(path.join(repoPath, ".git"))) {
            const gitRes = await execCommand("git", ["rev-parse", "HEAD"], {
              cwd: repoPath,
              timeoutMs: Math.min(timeoutMs, 3_000),
            });
            const currentHead = gitRes.stdout.trim();
            if (gitRes.exitCode === 0 && currentHead && currentHead !== meta.head) {
              stale.push(repoName);
            }
          }
        } catch {
          stale.push(repoName);
        }
      }

      if (indexedRepos.length === 0) {
        return {
          ok: false,
          code: "KB_INDEX_MISSING",
          detail: "索引目录中暂无已构建的仓库索引",
          hint: "请运行 adf kb build 构建索引",
        };
      }

      const latestBuilt = indexedRepos
        .map((r) => r.builtAt)
        .filter((v): v is string => Boolean(v))
        .sort()
        .pop();

      const parts = [`${indexedRepos.length} repo(s)`];
      if (latestBuilt) {
        parts.push(`built ${formatAge(latestBuilt)}`);
      }
      if (stale.length > 0) {
        parts.push(`stale: [${stale.join(", ")}]`);
      }

      return {
        ok: true,
        detail: parts.join(", "),
        ...(stale.length > 0 ? { hint: "可运行 adf kb refresh 增量刷新过期索引" } : {}),
      };
    },
  };
}
