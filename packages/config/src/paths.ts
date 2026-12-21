import os from "node:os";
import path from "node:path";

export const DEFAULT_CONFIG_PATH = "~/.config/adf/config.yaml";
export const DEFAULT_WORKSPACE_ROOT = "~/workspace";
export const DEFAULT_ENV_JSON_PATH = "~/Documents/env.json";
export const DEFAULT_LANHU_ENV_PATH = "~/Documents/common/.env";
export const DEFAULT_CACHE_DIR = "~/.cache/adf";
export const DEFAULT_BROWSER_DIR = "~/.config/adf/browser";

export function expandHome(inputPath: string, homeDir: string = os.homedir()): string {
  if (inputPath === "~") {
    return path.resolve(homeDir);
  }
  if (inputPath.startsWith("~/") || inputPath.startsWith("~\\")) {
    return path.resolve(homeDir, inputPath.slice(2));
  }
  return path.resolve(inputPath);
}

export interface AdfPaths {
  configFile: string;
  workspaceRoot: string;
  dataDir: string;
  indexDir: string;
  reposIndexFile: string;
  reposOverrideFile: string;
  handbookDir: string;
  memoryDir: string;
  runsDir: string;
  worktreesDir: string;
  evalDir: string;
  casesDir: string;
  caseRunsDir: string;
  overviewFile: string;
  cacheDir: string;
  zentaoTokenCacheFile: string;
  browserDir: string;
  browserProfileFile: (profile: string) => string;
  repoIndexDir: (repoName: string) => string;
  repoHandbookFile: (repoName: string) => string;
}

export function buildAdfPaths(params: {
  configFile: string;
  workspaceRoot: string;
  dataDir: string;
  casesDir?: string;
  cacheDir?: string;
  browserDir?: string;
  homeDir?: string;
}): AdfPaths {
  const homeDir = params.homeDir ?? os.homedir();
  const configFile = expandHome(params.configFile, homeDir);
  const workspaceRoot = expandHome(params.workspaceRoot, homeDir);
  const dataDir = expandHome(params.dataDir, homeDir);
  const casesDir = expandHome(params.casesDir ?? path.join(dataDir, "cases"), homeDir);
  const cacheDir = expandHome(params.cacheDir ?? DEFAULT_CACHE_DIR, homeDir);
  const browserDir = expandHome(params.browserDir ?? DEFAULT_BROWSER_DIR, homeDir);
  const indexDir = path.join(dataDir, "index");

  return {
    configFile,
    workspaceRoot,
    dataDir,
    indexDir,
    reposIndexFile: path.join(indexDir, "repos.json"),
    reposOverrideFile: path.join(dataDir, "repos.override.yaml"),
    handbookDir: path.join(dataDir, "handbook"),
    memoryDir: path.join(dataDir, "memory"),
    runsDir: path.join(dataDir, "runs"),
    worktreesDir: path.join(dataDir, "worktrees"),
    evalDir: path.join(dataDir, "eval"),
    casesDir,
    caseRunsDir: path.join(dataDir, "case-runs"),
    overviewFile: path.join(workspaceRoot, "AGENTS.md"),
    cacheDir,
    zentaoTokenCacheFile: path.join(cacheDir, "zentao-token.json"),
    browserDir,
    browserProfileFile: (profile: string) => path.join(browserDir, `${profile}.json`),
    repoIndexDir: (repoName: string) => path.join(indexDir, repoName),
    repoHandbookFile: (repoName: string) => path.join(dataDir, "handbook", `${repoName}.md`),
  };
}
