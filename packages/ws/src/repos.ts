import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import {
  loadReposOverride,
  type RepoOverrideEntry,
  type ResolvedAdfConfig,
} from "@adf/config";
import { readJsonFile, writeJsonFile } from "@adf/core";
import { listWorkspaceGitDirs } from "./git-health.js";

const IGNORED_DIRS = new Set([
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
  "public",
  "static",
  "graphify-out",
  ".adf",
]);

const SENSITIVE_ENV_KEY_RE = /(?:secret|token|password|passwd|cookie|apikey|api_key|private|auth)/i;
const BASE_PATH_KEY_RE = /(?:base_?path|public_?path|base_?url|app_?base|router_?base|sub_?path|context_?path)/i;

export const RepoTypeSchema = z.enum(["nuxt", "monorepo", "multi-entry", "vite-vue", "unknown"]);
export type RepoType = z.infer<typeof RepoTypeSchema>;

export const PackageManagerSchema = z.enum(["pnpm", "yarn", "npm", "bun", "unknown"]);
export type PackageManager = z.infer<typeof PackageManagerSchema>;

export const SubAppInfoSchema = z.object({
  name: z.string(),
  dir: z.string(),
  kind: z.enum(["app", "package"]),
  hasRouter: z.boolean(),
  entryHtml: z.string().optional(),
  entryScript: z.string().optional(),
  devScript: z.string().optional(),
});

export type SubAppInfo = z.infer<typeof SubAppInfoSchema>;

export const RepoScriptsSchema = z.object({
  dev: z.string().optional(),
  build: z.string().optional(),
  lint: z.string().optional(),
  typeCheck: z.string().optional(),
  available: z.array(z.string()),
});

export type RepoScripts = z.infer<typeof RepoScriptsSchema>;

export const RepoInfoSchema = z.object({
  name: z.string(),
  path: z.string(),
  type: RepoTypeSchema,
  features: z.array(z.string()),
  packageManager: PackageManagerSchema,
  scripts: RepoScriptsSchema,
  domains: z.array(z.string()),
  basePaths: z.array(z.string()),
  aliases: z.array(z.string()),
  apps: z.array(SubAppInfoSchema),
  packages: z.array(SubAppInfoSchema),
  hasAgentsMd: z.boolean(),
  hasClaudeMd: z.boolean(),
  hasGraphify: z.boolean(),
  override: z
    .object({
      dev: z
        .object({
          cmd: z.string().optional(),
          port: z.number().optional(),
          mode: z.string().optional(),
        })
        .optional(),
      login: z
        .object({
          profile: z.string().optional(),
        })
        .optional(),
      checks: z.array(z.string()).optional(),
    })
    .optional(),
});

export type RepoInfo = z.infer<typeof RepoInfoSchema>;

export const ReposIndexSchema = z.object({
  generatedAt: z.string(),
  workspaceRoot: z.string(),
  indexPath: z.string(),
  overridePath: z.string(),
  overrideLoaded: z.boolean(),
  repos: z.array(RepoInfoSchema),
});

export type ReposIndex = z.infer<typeof ReposIndexSchema>;

interface PackageJsonShape {
  name?: string;
  packageManager?: string;
  workspaces?: string[] | { packages?: string[] };
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function readPackageJson(dir: string): PackageJsonShape | null {
  const pkgPath = path.join(dir, "package.json");
  if (!fs.existsSync(pkgPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(pkgPath, "utf8")) as PackageJsonShape;
  } catch {
    return null;
  }
}

function detectPackageManager(repoDir: string, pkg: PackageJsonShape | null): PackageManager {
  if (fs.existsSync(path.join(repoDir, "pnpm-lock.yaml"))) return "pnpm";
  if (fs.existsSync(path.join(repoDir, "yarn.lock"))) return "yarn";
  if (fs.existsSync(path.join(repoDir, "package-lock.json"))) return "npm";
  if (
    fs.existsSync(path.join(repoDir, "bun.lock")) ||
    fs.existsSync(path.join(repoDir, "bun.lockb"))
  ) {
    return "bun";
  }
  const pmField = pkg?.packageManager?.toLowerCase() ?? "";
  if (pmField.startsWith("pnpm")) return "pnpm";
  if (pmField.startsWith("yarn")) return "yarn";
  if (pmField.startsWith("npm")) return "npm";
  if (pmField.startsWith("bun")) return "bun";
  return "unknown";
}

function formatRunCmd(pm: PackageManager, scriptName: string): string {
  if (pm === "pnpm") return `pnpm ${scriptName}`;
  if (pm === "yarn") return `yarn ${scriptName}`;
  if (pm === "bun") return `bun run ${scriptName}`;
  return `npm run ${scriptName}`;
}

function inferScripts(pkg: PackageJsonShape | null, pm: PackageManager): RepoScripts {
  const scripts = pkg?.scripts ?? {};
  const names = Object.keys(scripts);

  const pick = (candidates: string[], fallbackRe?: RegExp): string | undefined => {
    for (const c of candidates) {
      if (scripts[c]) return formatRunCmd(pm, c);
    }
    if (fallbackRe) {
      const hit = names.find((n) => fallbackRe.test(n));
      if (hit) return formatRunCmd(pm, hit);
    }
    return undefined;
  };

  const dev = pick(["dev", "dev:test", "serve", "start"], /^dev(?::|$)/i);
  const build = pick(["build", "build:prod"], /^build(?::|$)/i);
  const lint = pick(["lint", "lint:eslint", "lint:check"], /^lint(?::|$)/i);
  const typeCheck = pick(
    ["type-check", "typecheck", "lint:ts", "check:types", "tsc", "type:check"],
    /type[-_:]?check|lint:ts|\btsc\b/i,
  );

  return {
    ...(dev ? { dev } : {}),
    ...(build ? { build } : {}),
    ...(lint ? { lint } : {}),
    ...(typeCheck ? { typeCheck } : {}),
    available: names,
  };
}

function hasAnyFile(dir: string, names: string[]): boolean {
  return names.some((n) => fs.existsSync(path.join(dir, n)));
}

function hasRouterDir(baseDir: string): boolean {
  const candidates = [
    path.join(baseDir, "src", "router"),
    path.join(baseDir, "router"),
    path.join(baseDir, "src", "router.ts"),
    path.join(baseDir, "src", "router.js"),
  ];
  return candidates.some((p) => fs.existsSync(p));
}

function readWorkspacePatterns(repoDir: string, pkg: PackageJsonShape | null): string[] {
  const pnpmWsFile = path.join(repoDir, "pnpm-workspace.yaml");
  if (fs.existsSync(pnpmWsFile)) {
    try {
      const parsed = YAML.parse(fs.readFileSync(pnpmWsFile, "utf8")) as {
        packages?: unknown;
      };
      if (Array.isArray(parsed?.packages)) {
        return parsed.packages.filter((p): p is string => typeof p === "string" && !p.startsWith("!"));
      }
    } catch {
      // fall through
    }
  }
  if (Array.isArray(pkg?.workspaces)) {
    return pkg.workspaces.filter((p): p is string => typeof p === "string" && !p.startsWith("!"));
  }
  if (pkg?.workspaces && Array.isArray(pkg.workspaces.packages)) {
    return pkg.workspaces.packages.filter(
      (p): p is string => typeof p === "string" && !p.startsWith("!"),
    );
  }
  return [];
}

function expandWorkspacePattern(repoDir: string, pattern: string): string[] {
  const clean = pattern.replace(/\/+$/, "").replace(/^\.\//, "");
  if (!clean) return [];

  if (clean.endsWith("/*")) {
    const parentRel = clean.slice(0, -2);
    const parentAbs = path.join(repoDir, parentRel);
    if (!fs.existsSync(parentAbs)) return [];
    try {
      return fs
        .readdirSync(parentAbs, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !IGNORED_DIRS.has(d.name) && !d.name.startsWith("."))
        .map((d) => path.posix.join(parentRel.replace(/\\/g, "/"), d.name))
        .sort();
    } catch {
      return [];
    }
  }

  if (clean.endsWith("/**")) {
    const parentRel = clean.slice(0, -3);
    const results: string[] = [];
    const walk = (absDir: string, relDir: string, depth: number): void => {
      if (depth > 3 || !fs.existsSync(absDir)) return;
      if (relDir !== parentRel && fs.existsSync(path.join(absDir, "package.json"))) {
        results.push(relDir);
        return;
      }
      for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || IGNORED_DIRS.has(entry.name) || entry.name.startsWith(".")) {
          continue;
        }
        walk(path.join(absDir, entry.name), path.posix.join(relDir, entry.name), depth + 1);
      }
    };
    walk(path.join(repoDir, parentRel), parentRel.replace(/\\/g, "/"), 0);
    return results.sort();
  }

  if (fs.existsSync(path.join(repoDir, clean))) {
    return [clean.replace(/\\/g, "/")];
  }
  return [];
}

function findEntryScript(dir: string): string | undefined {
  const candidates = [
    "src/main.ts",
    "src/main.js",
    "src/main.mts",
    "main.ts",
    "main.js",
    "src/index.ts",
    "src/index.js",
  ];
  for (const rel of candidates) {
    if (fs.existsSync(path.join(dir, rel))) {
      return rel;
    }
  }
  return undefined;
}

function inspectSubAppDir(
  repoDir: string,
  relDir: string,
  pm: PackageManager,
  isWorkspacePkg: boolean,
): SubAppInfo {
  const absDir = path.join(repoDir, relDir);
  const pkg = readPackageJson(absDir);
  const hasHtml = fs.existsSync(path.join(absDir, "index.html"));
  const entryScript = findEntryScript(absDir);
  const hasNuxt = hasAnyFile(absDir, ["nuxt.config.ts", "nuxt.config.js", "nuxt.config.mjs"]);
  const router = hasRouterDir(absDir);
  const scripts = inferScripts(pkg, pm);

  const isApp = Boolean(
    hasHtml ||
      hasNuxt ||
      router ||
      scripts.dev ||
      (entryScript && /^(?:src\/)?main\./.test(entryScript)) ||
      (!isWorkspacePkg && fs.existsSync(path.join(absDir, "src", "App.vue"))),
  );

  const name = path.posix.basename(relDir);
  return {
    name,
    dir: relDir,
    kind: isApp ? "app" : "package",
    hasRouter: router,
    ...(hasHtml ? { entryHtml: path.posix.join(relDir, "index.html") } : {}),
    ...(entryScript ? { entryScript: path.posix.join(relDir, entryScript) } : {}),
    ...(scripts.dev ? { devScript: scripts.dev } : {}),
  };
}

function discoverMultiEntrySubApps(repoDir: string, pm: PackageManager): SubAppInfo[] {
  const found: SubAppInfo[] = [];
  const seenDirs = new Set<string>();

  const walk = (absDir: string, relDir: string, depth: number): void => {
    if (depth > 4) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }

    if (depth >= 1) {
      const hasHtml = entries.some((e) => e.isFile() && e.name === "index.html");
      const hasMain =
        fs.existsSync(path.join(absDir, "src", "main.ts")) ||
        fs.existsSync(path.join(absDir, "src", "main.js")) ||
        fs.existsSync(path.join(absDir, "main.ts")) ||
        fs.existsSync(path.join(absDir, "main.js"));
      const hasAppVue =
        fs.existsSync(path.join(absDir, "src", "App.vue")) ||
        fs.existsSync(path.join(absDir, "App.vue"));

      // Avoid treating root `src/` itself as a sub-app
      if (relDir !== "src" && (hasHtml || (hasMain && hasAppVue))) {
        if (!seenDirs.has(relDir)) {
          seenDirs.add(relDir);
          found.push(inspectSubAppDir(repoDir, relDir, pm, false));
        }
        return;
      }
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || IGNORED_DIRS.has(entry.name) || entry.name.startsWith(".")) {
        continue;
      }
      if (depth === 0 && entry.name === "src") {
        continue;
      }
      const nextRel = relDir ? path.posix.join(relDir, entry.name) : entry.name;
      walk(path.join(absDir, entry.name), nextRel, depth + 1);
    }
  };

  walk(repoDir, "", 0);
  found.sort((a, b) => a.dir.localeCompare(b.dir));
  return found;
}

function extractDomainsAndBasePaths(repoDir: string): { domains: string[]; basePaths: string[] } {
  const domains = new Set<string>();
  const basePaths = new Set<string>();

  const collectFromText = (text: string, allowPathExtract: boolean): void => {
    const urlRe = /https?:\/\/([a-zA-Z0-9.-]+(?::\d+)?)(\/[^\s"'`,)]*)?/g;
    let m: RegExpExecArray | null;
    while ((m = urlRe.exec(text)) !== null) {
      const host = m[1]?.toLowerCase();
      if (!host) continue;
      if (host.startsWith("localhost") || host.startsWith("127.0.0.1") || host.startsWith("0.0.0.0")) {
        continue;
      }
      domains.add(host);
    }

    if (allowPathExtract) {
      const baseRe = /\bbase\s*:\s*["'`]([^"'`\s]+)["'`]/g;
      while ((m = baseRe.exec(text)) !== null) {
        const val = m[1]?.trim();
        if (val && val.startsWith("/") && val !== "./") {
          basePaths.add(val);
        }
      }
    }
  };

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(repoDir, { withFileTypes: true });
  } catch {
    return { domains: [], basePaths: [] };
  }

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name === ".env" || entry.name.startsWith(".env.")) {
      let content: string;
      try {
        content = fs.readFileSync(path.join(repoDir, entry.name), "utf8");
      } catch {
        continue;
      }
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const eq = line.indexOf("=");
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        if (SENSITIVE_ENV_KEY_RE.test(key)) continue;
        let val = line.slice(eq + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        collectFromText(val, false);
        if (BASE_PATH_KEY_RE.test(key) && val.startsWith("/") && !val.startsWith("//")) {
          basePaths.add(val);
        }
      }
    } else if (/^(?:vite|nuxt)\.config\.(?:ts|js|mjs|cjs)$/.test(entry.name)) {
      try {
        const raw = fs.readFileSync(path.join(repoDir, entry.name), "utf8");
        // Strip single-line and block comments so documentation URLs (e.g. vitejs.dev / nuxt.com)
        // in config headers are never mistaken for deployment domains.
        const stripped = raw
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/(^|[^:\\])\/\/[^\r\n]*/g, "$1");
        collectFromText(stripped, true);
      } catch {
        // ignore
      }
    }
  }

  return {
    domains: Array.from(domains).sort(),
    basePaths: Array.from(basePaths).sort(),
  };
}

export function inspectRepository(
  repoDir: string,
  repoName: string,
  override?: RepoOverrideEntry,
): RepoInfo {
  const absDir = path.resolve(repoDir);
  const pkg = readPackageJson(absDir);
  const pm = detectPackageManager(absDir, pkg);
  const scripts = inferScripts(pkg, pm);
  const allDeps = {
    ...(pkg?.dependencies ?? {}),
    ...(pkg?.devDependencies ?? {}),
  };

  const features = new Set<string>();
  const isNuxt =
    hasAnyFile(absDir, ["nuxt.config.ts", "nuxt.config.js", "nuxt.config.mjs", "nuxt.config.cjs"]) ||
    "nuxt" in allDeps;
  if (isNuxt) features.add("nuxt");
  if ("vue" in allDeps) features.add("vue");
  if ("vite" in allDeps || hasAnyFile(absDir, ["vite.config.ts", "vite.config.js", "vite.config.mjs"])) {
    features.add("vite");
  }
  if ("element-plus" in allDeps) features.add("element-plus");
  if ("vue-i18n" in allDeps) features.add("vue-i18n");
  if ("vue-router" in allDeps || hasRouterDir(absDir)) features.add("vue-router");

  const hasGraphify = fs.existsSync(path.join(absDir, "graphify-out", "graph.json"));
  if (hasGraphify) features.add("graphify");

  const workspacePatterns = readWorkspacePatterns(absDir, pkg);
  const isMonorepo = workspacePatterns.length > 0;

  let apps: SubAppInfo[] = [];
  const packages: SubAppInfo[] = [];

  if (isMonorepo) {
    features.add("monorepo");
    const wsDirs = new Set<string>();
    for (const pat of workspacePatterns) {
      for (const rel of expandWorkspacePattern(absDir, pat)) {
        wsDirs.add(rel);
      }
    }
    for (const rel of Array.from(wsDirs).sort()) {
      const info = inspectSubAppDir(absDir, rel, pm, true);
      if (info.kind === "app") {
        apps.push(info);
      } else {
        packages.push(info);
      }
    }
  } else {
    const multiApps = discoverMultiEntrySubApps(absDir, pm);
    if (multiApps.length > 0) {
      features.add("multi-entry");
      apps = multiApps;
    }
  }

  let repoType: RepoType = "unknown";
  if (isMonorepo) {
    repoType = "monorepo";
  } else if (isNuxt) {
    repoType = "nuxt";
  } else if (apps.length > 0) {
    repoType = "multi-entry";
  } else if (features.has("vite") || features.has("vue")) {
    repoType = "vite-vue";
  }

  const { domains: envDomains, basePaths } = extractDomainsAndBasePaths(absDir);
  const domains = Array.from(new Set([...envDomains, ...(override?.domains ?? [])])).sort();
  const aliases = Array.from(new Set(override?.aliases ?? []));

  // Merge nested workspace env domains if monorepo root has none
  if (isMonorepo) {
    const extraDomains = new Set<string>(domains);
    const extraPaths = new Set<string>(basePaths);
    for (const app of apps) {
      const sub = extractDomainsAndBasePaths(path.join(absDir, app.dir));
      sub.domains.forEach((d) => extraDomains.add(d));
      sub.basePaths.forEach((p) => extraPaths.add(p));
    }
    domains.splice(0, domains.length, ...Array.from(extraDomains).sort());
    basePaths.splice(0, basePaths.length, ...Array.from(extraPaths).sort());
  }

  const overrideBlock =
    override && (override.dev || override.login || override.checks)
      ? {
          ...(override.dev ? { dev: override.dev } : {}),
          ...(override.login ? { login: override.login } : {}),
          ...(override.checks ? { checks: override.checks } : {}),
        }
      : undefined;

  return {
    name: repoName,
    path: absDir,
    type: repoType,
    features: Array.from(features).sort(),
    packageManager: pm,
    scripts,
    domains,
    basePaths,
    aliases,
    apps,
    packages,
    hasAgentsMd: fs.existsSync(path.join(absDir, "AGENTS.md")),
    hasClaudeMd: fs.existsSync(path.join(absDir, "CLAUDE.md")),
    hasGraphify,
    ...(overrideBlock ? { override: overrideBlock } : {}),
  };
}

export function discoverRepos(
  config: ResolvedAdfConfig,
  options: { refresh?: boolean } = {},
): ReposIndex {
  const indexPath = config.paths.reposIndexFile;
  const overridePath = config.paths.reposOverrideFile;

  if (!options.refresh && fs.existsSync(indexPath)) {
    try {
      return readJsonFile(indexPath, ReposIndexSchema);
    } catch {
      // Rebuild if cached file is corrupted or outdated schema
    }
  }

  const overrides = loadReposOverride(overridePath);
  const overrideLoaded = fs.existsSync(overridePath);
  const gitDirs = listWorkspaceGitDirs(config.workspaceRoot);

  const repos = gitDirs.map((g) => inspectRepository(g.dir, g.name, overrides[g.name]));

  const index: ReposIndex = {
    generatedAt: new Date().toISOString(),
    workspaceRoot: config.workspaceRoot,
    indexPath,
    overridePath,
    overrideLoaded,
    repos,
  };

  writeJsonFile(indexPath, index);
  return index;
}
