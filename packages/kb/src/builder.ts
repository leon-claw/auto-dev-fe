import fs from "node:fs";
import path from "node:path";
import MiniSearch from "minisearch";
import { z } from "zod";
import { type ResolvedAdfConfig } from "@adf/config";
import {
  AdfError,
  ensureDir,
  execCommand,
  EXIT_ARG_ERROR,
  EXIT_ERROR,
  readJsonFile,
  writeJsonFile,
} from "@adf/core";
import {
  type ApiEndpointEntry,
  ApiIndexSchema,
  type FileStamp,
  type PageEntry,
  PageEntrySchema,
  type RepoKbMeta,
  RepoKbMetaSchema,
  type TermEntry,
  TermEntrySchema,
  type TermKind,
} from "./schemas.js";
import {
  type ExpandedSwaggerOperation,
  extractRepoApis,
  listUnlinkedSwaggerOperations,
  loadExpandedSwaggerOperation,
} from "./extractors/apis.js";
import { enrichPagesAndBuildGraph } from "./extractors/components.js";
import { extractI18nDictionary } from "./extractors/i18n.js";
import { extractMonorepoAppPages } from "./extractors/monorepo-apps.js";
import { extractMultiEntryPages } from "./extractors/multi-entry.js";
import { extractNuxtPages } from "./extractors/nuxt-pages.js";
import { extractRepoTerms } from "./extractors/terms.js";
import { extractVueRouterPages } from "./extractors/vue-router.js";
import {
  computeFileStamp,
  listWorkspaceRepoDirs,
  normalizeRelPath,
  walkFiles,
} from "./utils/files.js";
import { tokenizeText } from "./utils/tokenizer.js";

const INDEXED_SOURCE_EXTS = new Set([".vue", ".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs", ".json"]);

const TERM_KIND_WEIGHT: Record<TermKind, number> = {
  route: 3.0,
  template: 1.8,
  i18n: 1.6,
  script: 1.0,
  "api-doc": 1.0,
};

const SWAGGER_REFERENCE_NOTE =
  "Swagger/OpenAPI 契约仅作重要参考（可能缺少网关前缀、含未调用接口或存在少量参数描述误差），实际请求路径与字段以代码封装和联调为准。";

const OVERVIEW_START_MARKER = "<!-- adf:overview:start -->";
const OVERVIEW_END_MARKER = "<!-- adf:overview:end -->";

interface PageSearchDoc {
  id: string;
  repo: string;
  app: string;
  fullPath: string;
  name: string;
  titles: string;
  breadcrumbs: string;
  component: string;
  apis: string;
}

interface TermSearchDoc {
  id: number;
  repo: string;
  text: string;
  file: string;
  line: number;
  kind: TermKind;
  pageIds: string[];
}

function createPageMiniSearch(): MiniSearch<PageSearchDoc> {
  return new MiniSearch<PageSearchDoc>({
    fields: ["titles", "breadcrumbs", "fullPath", "name", "component", "apis"],
    storeFields: ["id", "repo", "app", "fullPath", "titles", "component"],
    tokenize: tokenizeText,
    processTerm: (term) => term.toLowerCase(),
  });
}

function createTermMiniSearch(): MiniSearch<TermSearchDoc> {
  return new MiniSearch<TermSearchDoc>({
    fields: ["text", "file"],
    storeFields: ["repo", "text", "file", "line", "kind", "pageIds"],
    tokenize: tokenizeText,
    processTerm: (term) => term.toLowerCase(),
  });
}

async function getGitHead(repoDir: string): Promise<string | undefined> {
  try {
    const res = await execCommand("git", ["rev-parse", "HEAD"], {
      cwd: repoDir,
      timeoutMs: 3_000,
    });
    if (res.exitCode === 0 && res.stdout.trim()) {
      return res.stdout.trim();
    }
  } catch {
    // ignore
  }
  return undefined;
}

function collectSourceStamps(
  repoDir: string,
  prevHashes?: Record<string, FileStamp>,
): { stamps: Record<string, FileStamp>; changedFiles: string[]; removedFiles: string[] } {
  const absFiles = walkFiles(repoDir, { extensions: INDEXED_SOURCE_EXTS });
  const stamps: Record<string, FileStamp> = {};
  const changedFiles: string[] = [];
  const currentSet = new Set<string>();

  for (const abs of absFiles) {
    const rel = normalizeRelPath(repoDir, abs);
    // Skip non-swagger giant lock/data json files to keep hashing fast
    if (rel.endsWith(".json")) {
      const base = path.basename(rel).toLowerCase();
      const isInterestingJson =
        base.includes("swagger") ||
        base.includes("openapi") ||
        base === "package.json" ||
        base.startsWith("tsconfig") ||
        /(?:zh|cn|locale|i18n|lang)/i.test(rel);
      if (!isInterestingJson) continue;
    }

    currentSet.add(rel);
    const prev = prevHashes?.[rel];
    try {
      const stat = fs.statSync(abs);
      if (prev && prev.mtimeMs === stat.mtimeMs && prev.size === stat.size) {
        stamps[rel] = prev;
        continue;
      }
      const fresh = computeFileStamp(abs);
      if (!fresh) continue;
      stamps[rel] = fresh;
      if (!prev || prev.hash !== fresh.hash) {
        changedFiles.push(rel);
      }
    } catch {
      // ignore unreadable file
    }
  }

  const removedFiles: string[] = [];
  if (prevHashes) {
    for (const prevRel of Object.keys(prevHashes)) {
      if (!currentSet.has(prevRel)) {
        removedFiles.push(prevRel);
      }
    }
  }

  return { stamps, changedFiles, removedFiles };
}

export interface BuildRepoKbResult {
  repo: string;
  repoPath: string;
  indexDir: string;
  skipped: boolean;
  changedFiles: number;
  removedFiles: number;
  durationMs: number;
  stats: RepoKbMeta["stats"];
}

export async function buildRepoKb(
  config: ResolvedAdfConfig,
  repoName: string,
  repoDir: string,
  options: { incremental?: boolean } = {},
): Promise<BuildRepoKbResult> {
  const start = Date.now();
  const absRepoDir = path.resolve(repoDir);
  const outDir = config.paths.repoIndexDir(repoName);
  const metaPath = path.join(outDir, "meta.json");

  let prevMeta: RepoKbMeta | null = null;
  if (options.incremental && fs.existsSync(metaPath)) {
    try {
      prevMeta = readJsonFile(metaPath, RepoKbMetaSchema);
    } catch {
      prevMeta = null;
    }
  }

  const [head, stampResult] = await Promise.all([
    getGitHead(absRepoDir),
    Promise.resolve(collectSourceStamps(absRepoDir, prevMeta?.fileHashes)),
  ]);

  if (
    options.incremental &&
    prevMeta &&
    stampResult.changedFiles.length === 0 &&
    stampResult.removedFiles.length === 0 &&
    prevMeta.head === head &&
    fs.existsSync(path.join(outDir, "pages.json")) &&
    fs.existsSync(path.join(outDir, "terms.json")) &&
    fs.existsSync(path.join(outDir, "apis.json")) &&
    fs.existsSync(path.join(outDir, "search-pages.json")) &&
    fs.existsSync(path.join(outDir, "search-terms.json"))
  ) {
    return {
      repo: repoName,
      repoPath: absRepoDir,
      indexDir: outDir,
      skipped: true,
      changedFiles: 0,
      removedFiles: 0,
      durationMs: Date.now() - start,
      stats: prevMeta.stats,
    };
  }

  // 1. i18n dictionary
  const i18nDict = extractI18nDictionary(absRepoDir);

  // 2. Composable generic page extraction
  const pageMap = new Map<string, PageEntry>();
  const addPages = (list: PageEntry[]): void => {
    for (const p of list) {
      const existing = pageMap.get(p.id);
      if (!existing || p.confidence > existing.confidence || p.titles.length > existing.titles.length) {
        pageMap.set(p.id, p);
      }
    }
  };

  const mono = extractMonorepoAppPages({
    repoName,
    repoDir: absRepoDir,
    i18nDict,
  });
  if (mono.isMonorepo) {
    addPages(mono.pages);
  } else {
    // Combine Nuxt pages, root Vue Router, and multi-entry sub-apps cleanly
    addPages(
      extractNuxtPages({
        repoName,
        repoDir: absRepoDir,
        appName: "main",
        appDir: absRepoDir,
      }),
    );
    addPages(
      extractVueRouterPages({
        repoName,
        repoDir: absRepoDir,
        appName: "main",
        appDir: absRepoDir,
        source: "router",
        i18nDict,
      }),
    );
    addPages(
      extractMultiEntryPages({
        repoName,
        repoDir: absRepoDir,
        i18nDict,
      }),
    );
  }

  const pages = Array.from(pageMap.values()).sort((a, b) => a.id.localeCompare(b.id));

  // 3. Component dependency graph & fallback page titles
  const graph = enrichPagesAndBuildGraph({
    repoDir: absRepoDir,
    pages,
    i18nDict,
  });

  // 4. API wrappers & optional Swagger/OpenAPI suffix alignment
  const apiIndex = extractRepoApis({
    repoName,
    repoDir: absRepoDir,
    pages,
    graph,
  });

  // 5. Chinese UI terms (route, i18n, template, script, linked api-doc)
  const terms = extractRepoTerms({
    repoDir: absRepoDir,
    pages,
    apiIndex,
    i18nDict,
    graph,
  });

  // 6. MiniSearch indexes
  const pageSearch = createPageMiniSearch();
  pageSearch.addAll(
    pages.map((p) => ({
      id: p.id,
      repo: p.repo,
      app: p.app,
      fullPath: p.fullPath,
      name: p.name ?? "",
      titles: p.titles.join(" "),
      breadcrumbs: p.breadcrumbs.join(" "),
      component: p.component,
      apis: p.apis.join(" "),
    })),
  );

  const termSearch = createTermMiniSearch();
  termSearch.addAll(
    terms.map((t, idx) => ({
      id: idx + 1,
      repo: repoName,
      text: t.text,
      file: t.file,
      line: t.line,
      kind: t.kind,
      pageIds: t.pageIds,
    })),
  );

  // 7. Stats & persistence
  const termsByKind: Record<string, number> = {
    route: 0,
    template: 0,
    i18n: 0,
    script: 0,
    "api-doc": 0,
  };
  for (const t of terms) {
    termsByKind[t.kind] = (termsByKind[t.kind] ?? 0) + 1;
  }

  const linkedApis = apiIndex.endpoints.filter((e) => Boolean(e.swaggerRef)).length;
  const pagesWithTitles = pages.filter((p) => p.titles.length > 0).length;

  const stats: RepoKbMeta["stats"] = {
    pages: pages.length,
    pagesWithTitles,
    terms: terms.length,
    termsByKind,
    apis: apiIndex.endpoints.length,
    specs: apiIndex.specs.length,
    linkedApis,
  };

  const meta: RepoKbMeta = {
    repo: repoName,
    repoPath: absRepoDir,
    builtAt: new Date().toISOString(),
    ...(head ? { head } : {}),
    fileHashes: stampResult.stamps,
    stats,
  };

  ensureDir(outDir);
  writeJsonFile(path.join(outDir, "pages.json"), pages);
  writeJsonFile(path.join(outDir, "terms.json"), terms);
  writeJsonFile(path.join(outDir, "apis.json"), apiIndex);
  writeJsonFile(path.join(outDir, "search-pages.json"), pageSearch.toJSON());
  writeJsonFile(path.join(outDir, "search-terms.json"), termSearch.toJSON());
  writeJsonFile(metaPath, meta);

  return {
    repo: repoName,
    repoPath: absRepoDir,
    indexDir: outDir,
    skipped: false,
    changedFiles: stampResult.changedFiles.length,
    removedFiles: stampResult.removedFiles.length,
    durationMs: Date.now() - start,
    stats,
  };
}

export async function buildKb(
  config: ResolvedAdfConfig,
  options: { repo?: string; incremental?: boolean } = {},
): Promise<{
  workspaceRoot: string;
  indexDir: string;
  incremental: boolean;
  repos: BuildRepoKbResult[];
}> {
  const discovered = listWorkspaceRepoDirs(config.workspaceRoot);
  const targets = options.repo
    ? discovered.filter((r) => r.name === options.repo)
    : discovered;

  if (options.repo && targets.length === 0) {
    throw new AdfError("REPO_NOT_FOUND", `在工作区中未找到仓库: ${options.repo}`, {
      exitCode: EXIT_ARG_ERROR,
      hint: `可用仓库: ${discovered.map((r) => r.name).join(", ") || "（空）"}`,
    });
  }

  const results: BuildRepoKbResult[] = [];
  for (const target of targets) {
    results.push(await buildRepoKb(config, target.name, target.dir, options));
  }

  return {
    workspaceRoot: config.workspaceRoot,
    indexDir: config.paths.indexDir,
    incremental: Boolean(options.incremental),
    repos: results,
  };
}

function listIndexedRepoNames(config: ResolvedAdfConfig, filterRepo?: string): string[] {
  if (!fs.existsSync(config.paths.indexDir)) {
    throw new AdfError("KB_INDEX_MISSING", "知识库索引尚未构建", {
      exitCode: EXIT_ERROR,
      hint: "请先运行 adf kb build 构建索引",
    });
  }

  const names = fs
    .readdirSync(config.paths.indexDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(config.paths.indexDir, e.name, "meta.json")))
    .map((e) => e.name)
    .sort();

  if (filterRepo) {
    if (!names.includes(filterRepo)) {
      throw new AdfError("KB_REPO_NOT_INDEXED", `仓库「${filterRepo}」尚未构建索引`, {
        exitCode: EXIT_ARG_ERROR,
        hint: `请运行 adf kb build ${filterRepo}`,
      });
    }
    return [filterRepo];
  }

  if (names.length === 0) {
    throw new AdfError("KB_INDEX_MISSING", "索引目录中没有已构建的仓库", {
      exitCode: EXIT_ERROR,
      hint: "请先运行 adf kb build",
    });
  }
  return names;
}

export interface SearchHit {
  text: string;
  file: string;
  line: number;
  kind: TermKind;
  score: number;
}

export interface SearchPageMatch {
  id: string;
  repo: string;
  app: string;
  fullPath: string;
  titles: string[];
  component: string;
  score: number;
  hits: SearchHit[];
}

export interface SearchFileMatch {
  repo: string;
  file: string;
  absPath: string;
  score: number;
  hits: SearchHit[];
}

export interface KbSearchResult {
  query: string;
  repoFilter?: string;
  pages: SearchPageMatch[];
  files: SearchFileMatch[];
}

export function searchKb(
  config: ResolvedAdfConfig,
  query: string,
  options: { repo?: string; limit?: number } = {},
): KbSearchResult {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new AdfError("INVALID_ARGUMENT", "搜索关键词不能为空", { exitCode: EXIT_ARG_ERROR });
  }

  const limit = options.limit ?? 20;
  const repoNames = listIndexedRepoNames(config, options.repo);

  const pageScores = new Map<
    string,
    { page: PageEntry; score: number; hits: SearchHit[] }
  >();
  const fileScores = new Map<
    string,
    { repo: string; file: string; absPath: string; score: number; hits: SearchHit[] }
  >();

  for (const repoName of repoNames) {
    const dir = config.paths.repoIndexDir(repoName);
    const meta = readJsonFile(path.join(dir, "meta.json"), RepoKbMetaSchema);
    const pages = readJsonFile(path.join(dir, "pages.json"), z.array(PageEntrySchema));
    const pageById = new Map(pages.map((p) => [p.id, p]));

    const pageIndexJson = fs.readFileSync(path.join(dir, "search-pages.json"), "utf8");
    const pageMini = MiniSearch.loadJSON<PageSearchDoc>(pageIndexJson, {
      fields: ["titles", "breadcrumbs", "fullPath", "name", "component", "apis"],
      storeFields: ["id", "repo", "app", "fullPath", "titles", "component"],
      tokenize: tokenizeText,
      processTerm: (t) => t.toLowerCase(),
    });

    const termIndexJson = fs.readFileSync(path.join(dir, "search-terms.json"), "utf8");
    const termMini = MiniSearch.loadJSON<TermSearchDoc>(termIndexJson, {
      fields: ["text", "file"],
      storeFields: ["repo", "text", "file", "line", "kind", "pageIds"],
      tokenize: tokenizeText,
      processTerm: (t) => t.toLowerCase(),
    });

    const pageResults = pageMini.search(trimmed, {
      boost: { titles: 4.5, breadcrumbs: 3.0, fullPath: 2.5, name: 1.5, apis: 1.2 },
      combineWith: "OR",
    });

    for (const hit of pageResults.slice(0, limit * 3)) {
      const page = pageById.get(String(hit.id));
      if (!page) continue;
      // Extra boost for exact substring match on titles or route
      const titleExactBoost = page.titles.some(
        (t) => t === trimmed || t.includes(trimmed) || trimmed.includes(t),
      )
        ? 8
        : 0;
      const routeExactBoost = page.fullPath.toLowerCase().includes(trimmed.toLowerCase()) ? 6 : 0;
      const weighted = hit.score * 2.5 + titleExactBoost + routeExactBoost;

      const cur = pageScores.get(page.id) ?? { page, score: 0, hits: [] };
      cur.score += weighted;
      cur.hits.push({
        text: page.titles[0] || page.fullPath,
        file: page.component,
        line: 1,
        kind: "route",
        score: Number(weighted.toFixed(2)),
      });
      pageScores.set(page.id, cur);
    }

    const termResults = termMini.search(trimmed, {
      boost: { text: 3.0, file: 0.8 },
      combineWith: "OR",
    });

    for (const hit of termResults.slice(0, limit * 8)) {
      const kind = (hit.kind as TermKind) ?? "script";
      const file = String(hit.file ?? "");
      const line = Number(hit.line ?? 1);
      const text = String(hit.text ?? "");
      const pageIds = Array.isArray(hit.pageIds) ? (hit.pageIds as string[]) : [];

      const exactBonus = text.includes(trimmed) ? 3.5 : 0;
      const weighted = hit.score * (TERM_KIND_WEIGHT[kind] ?? 1.0) + exactBonus;

      const searchHit: SearchHit = {
        text,
        file,
        line,
        kind,
        score: Number(weighted.toFixed(2)),
      };

      // Aggregate by file
      const fileKey = `${repoName}::${file}`;
      const fEntry = fileScores.get(fileKey) ?? {
        repo: repoName,
        file,
        absPath: path.join(meta.repoPath, file),
        score: 0,
        hits: [],
      };
      // Diminishing returns so one file with 50 identical strings doesn't drown out true page hits
      const decay = 1 / (1 + fEntry.hits.length * 0.35);
      fEntry.score += weighted * decay;
      if (fEntry.hits.length < 8) {
        fEntry.hits.push(searchHit);
      }
      fileScores.set(fileKey, fEntry);

      // Aggregate onto associated pages
      for (const pid of pageIds) {
        const page = pageById.get(pid);
        if (!page) continue;
        const pEntry = pageScores.get(pid) ?? { page, score: 0, hits: [] };
        const pDecay = 1 / (1 + pEntry.hits.length * 0.4);
        pEntry.score += weighted * pDecay;
        if (pEntry.hits.length < 8) {
          pEntry.hits.push(searchHit);
        }
        pageScores.set(pid, pEntry);
      }
    }
  }

  const sortedPages: SearchPageMatch[] = Array.from(pageScores.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ page, score, hits }) => ({
      id: page.id,
      repo: page.repo,
      app: page.app,
      fullPath: page.fullPath,
      titles: page.titles,
      component: page.component,
      score: Number(score.toFixed(2)),
      hits: hits.sort((a, b) => b.score - a.score).slice(0, 5),
    }));

  const sortedFiles: SearchFileMatch[] = Array.from(fileScores.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((f) => ({
      repo: f.repo,
      file: f.file,
      absPath: f.absPath,
      score: Number(f.score.toFixed(2)),
      hits: f.hits.sort((a, b) => b.score - a.score).slice(0, 5),
    }));

  return {
    query: trimmed,
    ...(options.repo ? { repoFilter: options.repo } : {}),
    pages: sortedPages,
    files: sortedFiles,
  };
}

export interface KbPageDetailResult {
  page: PageEntry;
  componentAbsPath: string;
  apis: ApiEndpointEntry[];
  sampleTerms: TermEntry[];
}

export function getKbPage(
  config: ResolvedAdfConfig,
  repoName: string,
  routeOrId: string,
): KbPageDetailResult {
  listIndexedRepoNames(config, repoName);
  const dir = config.paths.repoIndexDir(repoName);
  const meta = readJsonFile(path.join(dir, "meta.json"), RepoKbMetaSchema);
  const pages = readJsonFile(path.join(dir, "pages.json"), z.array(PageEntrySchema));
  const terms = readJsonFile(path.join(dir, "terms.json"), z.array(TermEntrySchema));
  const apiIndex = readJsonFile(path.join(dir, "apis.json"), ApiIndexSchema);

  const normalizedQuery = routeOrId.trim();
  const matched =
    pages.find((p) => p.id === normalizedQuery) ??
    pages.find((p) => p.fullPath === normalizedQuery) ??
    pages.find((p) => p.fullPath.toLowerCase() === normalizedQuery.toLowerCase());

  if (!matched) {
    const suggestions = pages
      .filter((p) => p.fullPath.toLowerCase().includes(normalizedQuery.toLowerCase()))
      .slice(0, 5)
      .map((p) => p.id);
    throw new AdfError("KB_PAGE_NOT_FOUND", `未找到页面: ${repoName} ${normalizedQuery}`, {
      exitCode: EXIT_ERROR,
      hint: suggestions.length > 0 ? `相近页面: ${suggestions.join(", ")}` : "请用 adf kb search 查找页面路由",
    });
  }

  const pageApis = apiIndex.endpoints.filter((ep) => ep.pageIds.includes(matched.id));
  const sampleTerms = terms.filter((t) => t.pageIds.includes(matched.id)).slice(0, 40);

  return {
    page: matched,
    componentAbsPath: path.join(meta.repoPath, matched.component),
    apis: pageApis,
    sampleTerms,
  };
}

export interface KbApiMatchItem {
  endpoint: ApiEndpointEntry;
  fileAbsPath: string;
  score: number;
  swaggerDetail?: ExpandedSwaggerOperation;
}

export interface KbUnlinkedSwaggerMatch {
  repo: string;
  specFile: string;
  specFileAbsPath: string;
  specPath: string;
  method: string;
  title?: string;
  tags: string[];
  summary?: string;
  description?: string;
  score: number;
  swaggerDetail?: ExpandedSwaggerOperation;
}

export interface KbApiQueryResult {
  query: string;
  note: string;
  repoFilter?: string;
  endpoints: KbApiMatchItem[];
  unlinkedSpecs?: KbUnlinkedSwaggerMatch[];
}

function scoreTextMatch(haystack: string, query: string, queryTokens: string[]): number {
  const lowerHay = haystack.toLowerCase();
  const lowerQ = query.toLowerCase();
  let score = 0;
  if (lowerHay === lowerQ) score += 20;
  else if (lowerHay.includes(lowerQ)) score += 10;

  for (const tok of queryTokens) {
    if (tok.length >= 2 && lowerHay.includes(tok)) {
      score += 2.5;
    }
  }
  return score;
}

export function queryKbApi(
  config: ResolvedAdfConfig,
  query: string,
  options: { repo?: string; limit?: number; includeUnlinked?: boolean } = {},
): KbApiQueryResult {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new AdfError("INVALID_ARGUMENT", "API 查询词不能为空", { exitCode: EXIT_ARG_ERROR });
  }

  const limit = options.limit ?? 10;
  const repoNames = listIndexedRepoNames(config, options.repo);
  const queryTokens = Array.from(new Set(tokenizeText(trimmed).map((t) => t.toLowerCase())));

  const matchedEndpoints: Array<{
    ep: ApiEndpointEntry;
    repoPath: string;
    score: number;
  }> = [];

  const unlinkedMatches: Array<{
    repo: string;
    repoPath: string;
    op: ReturnType<typeof listUnlinkedSwaggerOperations>[number];
    score: number;
  }> = [];

  for (const repoName of repoNames) {
    const dir = config.paths.repoIndexDir(repoName);
    const meta = readJsonFile(path.join(dir, "meta.json"), RepoKbMetaSchema);
    const apiIndex = readJsonFile(path.join(dir, "apis.json"), ApiIndexSchema);

    for (const ep of apiIndex.endpoints) {
      let score = 0;
      score += scoreTextMatch(ep.normalizedPath, trimmed, queryTokens) * 2.0;
      score += scoreTextMatch(ep.rawUrl, trimmed, queryTokens) * 1.5;
      score += scoreTextMatch(ep.exportName, trimmed, queryTokens) * 1.8;
      if (ep.docComment) {
        score += scoreTextMatch(ep.docComment, trimmed, queryTokens) * 1.4;
      }
      if (ep.swaggerRef) {
        score += scoreTextMatch(ep.swaggerRef.specPath, trimmed, queryTokens) * 1.6;
        if (ep.swaggerRef.summary) {
          score += scoreTextMatch(ep.swaggerRef.summary, trimmed, queryTokens) * 1.6;
        }
        if (ep.swaggerRef.description) {
          score += scoreTextMatch(ep.swaggerRef.description, trimmed, queryTokens) * 0.8;
        }
        if (ep.swaggerRef.tags?.length) {
          score += scoreTextMatch(ep.swaggerRef.tags.join(" "), trimmed, queryTokens) * 1.0;
        }
      }

      if (score > 0) {
        matchedEndpoints.push({ ep, repoPath: meta.repoPath, score });
      }
    }

    if (options.includeUnlinked && apiIndex.specs.length > 0) {
      const unlinked = listUnlinkedSwaggerOperations(meta.repoPath, apiIndex);
      for (const op of unlinked) {
        let score = 0;
        score += scoreTextMatch(op.specPath, trimmed, queryTokens) * 2.0;
        if (op.summary) score += scoreTextMatch(op.summary, trimmed, queryTokens) * 1.6;
        if (op.description) score += scoreTextMatch(op.description, trimmed, queryTokens) * 0.8;
        if (op.tags.length > 0) score += scoreTextMatch(op.tags.join(" "), trimmed, queryTokens) * 1.0;
        if (score > 0) {
          unlinkedMatches.push({ repo: repoName, repoPath: meta.repoPath, op, score });
        }
      }
    }
  }

  matchedEndpoints.sort((a, b) => b.score - a.score);
  const endpoints: KbApiMatchItem[] = matchedEndpoints.slice(0, limit).map(({ ep, repoPath, score }) => {
    const swaggerDetail = ep.swaggerRef
      ? loadExpandedSwaggerOperation(
          repoPath,
          ep.swaggerRef.specFile,
          ep.swaggerRef.specPath,
          ep.swaggerRef.method,
        ) ?? undefined
      : undefined;
    return {
      endpoint: ep,
      fileAbsPath: path.join(repoPath, ep.file),
      score: Number(score.toFixed(2)),
      ...(swaggerDetail ? { swaggerDetail } : {}),
    };
  });

  let unlinkedSpecs: KbUnlinkedSwaggerMatch[] | undefined;
  if (options.includeUnlinked) {
    unlinkedMatches.sort((a, b) => b.score - a.score);
    unlinkedSpecs = unlinkedMatches.slice(0, limit).map(({ repo, repoPath, op, score }) => ({
      repo,
      specFile: op.specFile,
      specFileAbsPath: path.join(repoPath, op.specFile),
      specPath: op.specPath,
      method: op.method,
      ...(op.title ? { title: op.title } : {}),
      tags: op.tags,
      ...(op.summary ? { summary: op.summary } : {}),
      ...(op.description ? { description: op.description } : {}),
      score: Number(score.toFixed(2)),
      swaggerDetail:
        loadExpandedSwaggerOperation(repoPath, op.specFile, op.specPath, op.method) ?? undefined,
    }));
  }

  return {
    query: trimmed,
    note: SWAGGER_REFERENCE_NOTE,
    ...(options.repo ? { repoFilter: options.repo } : {}),
    endpoints,
    ...(unlinkedSpecs !== undefined ? { unlinkedSpecs } : {}),
  };
}

export interface RepoKbStatEntry {
  repo: string;
  repoPath: string;
  builtAt: string;
  head?: string;
  stale: boolean;
  pages: number;
  pagesWithTitles: number;
  titleCoveragePct: number;
  terms: number;
  termsByKind: Record<string, number>;
  apis: number;
  specs: number;
  linkedApis: number;
}

export async function getKbStats(config: ResolvedAdfConfig): Promise<{
  indexDir: string;
  repos: RepoKbStatEntry[];
}> {
  const repoNames = listIndexedRepoNames(config);
  const repos: RepoKbStatEntry[] = [];

  for (const repoName of repoNames) {
    const dir = config.paths.repoIndexDir(repoName);
    const meta = readJsonFile(path.join(dir, "meta.json"), RepoKbMetaSchema);
    const currentHead = await getGitHead(meta.repoPath);
    const stale = Boolean(meta.head && currentHead && meta.head !== currentHead);
    const titleCoveragePct =
      meta.stats.pages > 0
        ? Number(((meta.stats.pagesWithTitles / meta.stats.pages) * 100).toFixed(1))
        : 100;

    repos.push({
      repo: repoName,
      repoPath: meta.repoPath,
      builtAt: meta.builtAt,
      ...(meta.head ? { head: meta.head } : {}),
      stale,
      pages: meta.stats.pages,
      pagesWithTitles: meta.stats.pagesWithTitles,
      titleCoveragePct,
      terms: meta.stats.terms,
      termsByKind: meta.stats.termsByKind,
      apis: meta.stats.apis,
      specs: meta.stats.specs,
      linkedApis: meta.stats.linkedApis,
    });
  }

  return {
    indexDir: config.paths.indexDir,
    repos,
  };
}

export interface KbOverviewResult {
  overviewFile: string;
  overviewExists: boolean;
  overviewContent: string;
  handbooks: Array<{
    repo: string;
    path: string;
    exists: boolean;
  }>;
  repoHandbookContent?: string;
}

export function getKbOverview(
  config: ResolvedAdfConfig,
  repoName?: string,
): KbOverviewResult {
  const overviewFile = config.paths.overviewFile;
  const overviewExists = fs.existsSync(overviewFile);
  let overviewContent = "";

  if (overviewExists) {
    const raw = fs.readFileSync(overviewFile, "utf8");
    const startIdx = raw.indexOf(OVERVIEW_START_MARKER);
    const endIdx = raw.indexOf(OVERVIEW_END_MARKER);
    if (startIdx >= 0 && endIdx > startIdx) {
      overviewContent = raw
        .slice(startIdx + OVERVIEW_START_MARKER.length, endIdx)
        .trim();
    } else {
      overviewContent = raw.trim();
    }
  }

  const discovered = listWorkspaceRepoDirs(config.workspaceRoot);
  const targetRepos = repoName
    ? [{ name: repoName }]
    : discovered.map((r) => ({ name: r.name }));

  const handbooks = targetRepos.map((r) => {
    const hbPath = config.paths.repoHandbookFile(r.name);
    return {
      repo: r.name,
      path: hbPath,
      exists: fs.existsSync(hbPath),
    };
  });

  let repoHandbookContent: string | undefined;
  if (repoName) {
    const hbPath = config.paths.repoHandbookFile(repoName);
    if (fs.existsSync(hbPath)) {
      repoHandbookContent = fs.readFileSync(hbPath, "utf8");
    }
  }

  return {
    overviewFile,
    overviewExists,
    overviewContent,
    handbooks,
    ...(repoHandbookContent !== undefined ? { repoHandbookContent } : {}),
  };
}
