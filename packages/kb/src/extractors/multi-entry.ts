import fs from "node:fs";
import path from "node:path";
import { type PageEntry, type PageSource } from "../schemas.js";
import { discoverMultiEntryDirs, normalizeRelPath } from "../utils/files.js";
import { type I18nDictionary } from "./i18n.js";
import { extractNuxtPages } from "./nuxt-pages.js";
import { extractVueRouterPages } from "./vue-router.js";

function findFallbackEntryComponent(appDir: string): string | null {
  const candidates = [
    "src/App.vue",
    "App.vue",
    "src/index.vue",
    "index.vue",
    "index.html",
  ];
  for (const rel of candidates) {
    const abs = path.join(appDir, rel);
    if (fs.existsSync(abs)) {
      return abs;
    }
  }
  return null;
}

function extractHtmlTitle(htmlAbsPath: string): string | undefined {
  if (!fs.existsSync(htmlAbsPath)) return undefined;
  try {
    const content = fs.readFileSync(htmlAbsPath, "utf8");
    const m = /<title[^>]*>([^<]+)<\/title>/i.exec(content);
    const t = m?.[1]?.trim();
    if (t && !t.includes("<%") && !t.includes("{{")) {
      return t;
    }
  } catch {
    // ignore
  }
  return undefined;
}

export function extractAppPages(params: {
  repoName: string;
  repoDir: string;
  appName: string;
  appDir: string;
  source: PageSource;
  i18nDict: I18nDictionary;
}): PageEntry[] {
  const { repoName, repoDir, appName, appDir, source, i18nDict } = params;

  const nuxtPages = extractNuxtPages({ repoName, repoDir, appName, appDir });
  if (nuxtPages.length > 0) {
    return nuxtPages;
  }

  const routerPages = extractVueRouterPages({
    repoName,
    repoDir,
    appName,
    appDir,
    source,
    i18nDict,
  });
  if (routerPages.length > 0) {
    return routerPages;
  }

  // Fallback: single entry app without router
  const entryAbs = findFallbackEntryComponent(appDir);
  if (!entryAbs) return [];

  const htmlTitle = extractHtmlTitle(path.join(appDir, "index.html"));
  const component = normalizeRelPath(repoDir, entryAbs);

  return [
    {
      id: `${repoName}:${appName}:/`,
      repo: repoName,
      app: appName,
      fullPath: "/",
      titles: htmlTitle ? [htmlTitle] : [],
      breadcrumbs: htmlTitle ? [htmlTitle] : [],
      component,
      childComponents: [],
      apis: [],
      source,
      confidence: htmlTitle ? 0.8 : 0.6,
    },
  ];
}

export function extractMultiEntryPages(params: {
  repoName: string;
  repoDir: string;
  i18nDict: I18nDictionary;
}): PageEntry[] {
  const { repoName, repoDir, i18nDict } = params;
  const subAppDirs = discoverMultiEntryDirs(repoDir);
  const allPages: PageEntry[] = [];

  for (const relDir of subAppDirs) {
    const appName = path.posix.basename(relDir);
    const appDir = path.join(repoDir, relDir);
    const pages = extractAppPages({
      repoName,
      repoDir,
      appName,
      appDir,
      source: "multi-entry",
      i18nDict,
    });
    allPages.push(...pages);
  }

  return allPages;
}
