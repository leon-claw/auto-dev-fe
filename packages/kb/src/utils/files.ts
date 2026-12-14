import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { type FileStamp } from "../schemas.js";

export const IGNORED_DIR_NAMES = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".nuxt",
  ".output",
  ".cache",
  ".vscode",
  ".idea",
  "graphify-out",
  ".adf",
  "public",
  "static",
]);

export function toPosixPath(p: string): string {
  return p.split(path.sep).join("/");
}

export function normalizeRelPath(repoDir: string, absPath: string): string {
  return toPosixPath(path.relative(repoDir, absPath));
}

export function walkFiles(
  rootDir: string,
  options: {
    extensions?: ReadonlySet<string>;
    maxDepth?: number;
    includePublic?: boolean;
  } = {},
): string[] {
  if (!fs.existsSync(rootDir)) return [];
  const results: string[] = [];
  const maxDepth = options.maxDepth ?? 16;

  const walk = (dir: string, depth: number): void => {
    if (depth > maxDepth) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith(".") && entry.name !== ".env") {
        continue;
      }
      if (entry.isDirectory()) {
        if (IGNORED_DIR_NAMES.has(entry.name)) {
          if (!(options.includePublic && (entry.name === "public" || entry.name === "static"))) {
            continue;
          }
        }
        walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        if (options.extensions) {
          const ext = path.extname(entry.name).toLowerCase();
          if (!options.extensions.has(ext)) continue;
        }
        results.push(path.join(dir, entry.name));
      }
    }
  };

  walk(rootDir, 0);
  results.sort();
  return results;
}

export function computeFileStamp(absPath: string): FileStamp | null {
  try {
    const stat = fs.statSync(absPath);
    const buf = fs.readFileSync(absPath);
    const hash = crypto.createHash("sha1").update(buf).digest("hex");
    return {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      hash,
    };
  } catch {
    return null;
  }
}

export function listWorkspaceRepoDirs(workspaceRoot: string): Array<{ name: string; dir: string }> {
  if (!fs.existsSync(workspaceRoot)) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(workspaceRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const repos: Array<{ name: string; dir: string }> = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const dir = path.join(workspaceRoot, entry.name);
    if (fs.existsSync(path.join(dir, ".git"))) {
      repos.push({ name: entry.name, dir });
    }
  }
  repos.sort((a, b) => a.name.localeCompare(b.name));
  return repos;
}

export function readWorkspaceSubPackages(repoDir: string): string[] {
  const patterns: string[] = [];
  const pnpmWs = path.join(repoDir, "pnpm-workspace.yaml");
  if (fs.existsSync(pnpmWs)) {
    try {
      const parsed = YAML.parse(fs.readFileSync(pnpmWs, "utf8")) as { packages?: unknown };
      if (Array.isArray(parsed?.packages)) {
        for (const p of parsed.packages) {
          if (typeof p === "string" && !p.startsWith("!")) patterns.push(p);
        }
      }
    } catch {
      // ignore
    }
  } else {
    const pkgPath = path.join(repoDir, "package.json");
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
          workspaces?: string[] | { packages?: string[] };
        };
        const ws = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages;
        if (Array.isArray(ws)) {
          for (const p of ws) {
            if (typeof p === "string" && !p.startsWith("!")) patterns.push(p);
          }
        }
      } catch {
        // ignore
      }
    }
  }

  const dirs = new Set<string>();
  for (const pat of patterns) {
    const clean = pat.replace(/\/+$/, "").replace(/^\.\//, "");
    if (!clean) continue;
    if (clean.endsWith("/*")) {
      const parent = clean.slice(0, -2);
      const absParent = path.join(repoDir, parent);
      if (!fs.existsSync(absParent)) continue;
      for (const entry of fs.readdirSync(absParent, { withFileTypes: true })) {
        if (!entry.isDirectory() || IGNORED_DIR_NAMES.has(entry.name) || entry.name.startsWith(".")) {
          continue;
        }
        dirs.add(path.posix.join(parent, entry.name));
      }
    } else if (fs.existsSync(path.join(repoDir, clean))) {
      dirs.add(clean);
    }
  }
  return Array.from(dirs).sort();
}

export function discoverMultiEntryDirs(repoDir: string): string[] {
  const found: string[] = [];
  const walk = (absDir: string, relDir: string, depth: number): void => {
    if (depth > 4) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }

    if (depth >= 1 && relDir !== "src") {
      const hasHtml = entries.some((e) => e.isFile() && e.name === "index.html");
      const hasMain =
        fs.existsSync(path.join(absDir, "src", "main.ts")) ||
        fs.existsSync(path.join(absDir, "src", "main.js")) ||
        fs.existsSync(path.join(absDir, "main.ts")) ||
        fs.existsSync(path.join(absDir, "main.js"));
      const hasApp =
        fs.existsSync(path.join(absDir, "src", "App.vue")) ||
        fs.existsSync(path.join(absDir, "App.vue"));
      if (hasHtml || (hasMain && hasApp)) {
        found.push(relDir);
        return;
      }
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || IGNORED_DIR_NAMES.has(entry.name) || entry.name.startsWith(".")) {
        continue;
      }
      if (depth === 0 && entry.name === "src") continue;
      const nextRel = relDir ? path.posix.join(relDir, entry.name) : entry.name;
      walk(path.join(absDir, entry.name), nextRel, depth + 1);
    }
  };
  walk(repoDir, "", 0);
  return found.sort();
}

export function isNuxtAppDir(dir: string): boolean {
  const hasConfig = ["nuxt.config.ts", "nuxt.config.js", "nuxt.config.mjs", "nuxt.config.cjs"].some(
    (f) => fs.existsSync(path.join(dir, f)),
  );
  return hasConfig && fs.existsSync(path.join(dir, "pages"));
}

export function joinRoutePath(parentPath: string, childPath: string): string {
  const child = childPath.trim();
  if (!child) {
    return parentPath || "/";
  }
  if (child.startsWith("/")) {
    return child.replace(/\/{2,}/g, "/");
  }
  const base = parentPath.replace(/\/+$/, "");
  const combined = `${base}/${child}`.replace(/\/{2,}/g, "/");
  return combined.startsWith("/") ? combined : `/${combined}`;
}
