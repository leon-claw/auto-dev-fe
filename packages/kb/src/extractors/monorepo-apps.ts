import fs from "node:fs";
import path from "node:path";
import { type PageEntry } from "../schemas.js";
import { isNuxtAppDir, readWorkspaceSubPackages } from "../utils/files.js";
import { type I18nDictionary } from "./i18n.js";
import { extractAppPages } from "./multi-entry.js";
import { findRouterFiles } from "./vue-router.js";

function isWorkspaceAppPackage(absDir: string): boolean {
  if (fs.existsSync(path.join(absDir, "index.html"))) return true;
  if (isNuxtAppDir(absDir)) return true;
  if (findRouterFiles(absDir).length > 0) return true;
  if (
    fs.existsSync(path.join(absDir, "src", "main.ts")) ||
    fs.existsSync(path.join(absDir, "src", "main.js"))
  ) {
    return true;
  }
  return false;
}

export function extractMonorepoAppPages(params: {
  repoName: string;
  repoDir: string;
  i18nDict: I18nDictionary;
}): { isMonorepo: boolean; pages: PageEntry[] } {
  const { repoName, repoDir, i18nDict } = params;
  const subDirs = readWorkspaceSubPackages(repoDir);
  if (subDirs.length === 0) {
    return { isMonorepo: false, pages: [] };
  }

  const pages: PageEntry[] = [];
  for (const relDir of subDirs) {
    const absDir = path.join(repoDir, relDir);
    if (!isWorkspaceAppPackage(absDir)) {
      // Shared library package: contributes to terms and APIs, not page map
      continue;
    }
    const appName = path.posix.basename(relDir);
    pages.push(
      ...extractAppPages({
        repoName,
        repoDir,
        appName,
        appDir: absDir,
        source: "monorepo-app",
        i18nDict,
      }),
    );
  }

  return { isMonorepo: true, pages };
}
