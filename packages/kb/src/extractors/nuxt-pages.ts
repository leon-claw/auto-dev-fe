import fs from "node:fs";
import path from "node:path";
import { type PageEntry } from "../schemas.js";
import { isNuxtAppDir, normalizeRelPath, toPosixPath, walkFiles } from "../utils/files.js";

export function nuxtPageFileToRoute(relFromPages: string): string {
  const withoutExt = relFromPages.replace(/\.vue$/i, "");
  const segments = withoutExt.split("/").filter(Boolean);

  const routeSegments: string[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg === "index" && i === segments.length - 1) {
      continue;
    }
    // [...slug] -> /:slug(.*)*
    const catchAll = /^\[\.\.\.(.+)\]$/.exec(seg);
    if (catchAll?.[1]) {
      routeSegments.push(`:${catchAll[1]}(.*)*`);
      continue;
    }
    // [[optional]] -> :optional?
    const opt = /^\[\[(.+)\]\]$/.exec(seg);
    if (opt?.[1]) {
      routeSegments.push(`:${opt[1]}?`);
      continue;
    }
    // [id] -> :id
    const dyn = /^\[(.+)\]$/.exec(seg);
    if (dyn?.[1]) {
      routeSegments.push(`:${dyn[1]}`);
      continue;
    }
    routeSegments.push(seg);
  }

  return `/${routeSegments.join("/")}`;
}

function extractDefinePageMetaTitle(source: string): string | undefined {
  const m = /definePageMeta\s*\(\s*\{[\s\S]*?\btitle\s*:\s*["'`]([^"'`]+)["'`]/m.exec(source);
  if (m?.[1]?.trim()) return m[1].trim();
  const headTitle = /use(?:SeoMeta|Head)\s*\(\s*\{[\s\S]*?\btitle\s*:\s*["'`]([^"'`]+)["'`]/m.exec(
    source,
  );
  if (headTitle?.[1]?.trim()) return headTitle[1].trim();
  return undefined;
}

export function extractNuxtPages(params: {
  repoName: string;
  repoDir: string;
  appName: string;
  appDir: string;
}): PageEntry[] {
  const { repoName, repoDir, appName, appDir } = params;
  if (!isNuxtAppDir(appDir)) return [];

  const pagesDir = path.join(appDir, "pages");
  const vueFiles = walkFiles(pagesDir, { extensions: new Set([".vue"]) });
  const pages: PageEntry[] = [];

  for (const absFile of vueFiles) {
    const relFromPages = toPosixPath(path.relative(pagesDir, absFile));
    // Skip component-only helper folders if marked with leading underscore
    if (relFromPages.split("/").some((s) => s.startsWith("_"))) continue;

    const fullPath = nuxtPageFileToRoute(relFromPages);
    const component = normalizeRelPath(repoDir, absFile);
    let title: string | undefined;
    try {
      title = extractDefinePageMetaTitle(fs.readFileSync(absFile, "utf8"));
    } catch {
      // ignore
    }

    pages.push({
      id: `${repoName}:${appName}:${fullPath}`,
      repo: repoName,
      app: appName,
      fullPath,
      titles: title ? [title] : [],
      breadcrumbs: title ? [title] : [],
      component,
      childComponents: [],
      apis: [],
      source: "nuxt-pages",
      confidence: title ? 0.95 : 0.75,
    });
  }

  pages.sort((a, b) => a.fullPath.localeCompare(b.fullPath));
  return pages;
}
