import fs from "node:fs";
import path from "node:path";
import { type ResolvedAdfConfig } from "@adf/config";
import { createZentaoClient, parseLanhuUrl, type ZentaoBugDetail } from "@adf/connectors";
import { AdfError, EXIT_ARG_ERROR, readJsonFile } from "@adf/core";
import { getKbOverview, searchKb, tokenizeText } from "@adf/kb";
import { discoverRepos, type RepoInfo } from "@adf/ws";
import { loadLanhuRepoMap, loadMatchRecords, loadModulePrior } from "./memory.js";
import {
  DEFAULT_MATCH_WEIGHTS,
  type MatchEvidenceItem,
  type MatchFileCandidate,
  type MatchPageCandidate,
  type MatchRepoCandidate,
  type MatchResult,
  type MatchWeights,
  type ModulePrior,
  type VisualEvidence,
  VisualEvidenceSchema,
} from "./schemas.js";

export interface MatchInput {
  bugId?: number;
  title: string;
  stepsText?: string;
  product?: number;
  productName?: string;
  project?: number;
  projectName?: string;
  module?: number;
  moduleName?: string;
  urls?: string[];
  visualEvidence?: VisualEvidence;
  weights?: Partial<MatchWeights>;
}

function normalizeScore(raw: number, scale = 12): number {
  if (raw <= 0) return 0;
  return Number((raw / (raw + scale)).toFixed(2));
}

function parseOverviewAliases(overviewText: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (!overviewText) return map;

  let currentRepo: string | null = null;
  for (const line of overviewText.split(/\r?\n/)) {
    const headingMatch = /^##\s+(?:\d+\.\s*)?`([^`]+)`/.exec(line.trim());
    if (headingMatch?.[1]) {
      currentRepo = headingMatch[1].trim();
      continue;
    }
    if (currentRepo && /业务别名/.test(line)) {
      const afterColon = line.split(/[：:]/).slice(1).join(":");
      const aliases = afterColon
        .replace(/（[^）]*）/g, "")
        .replace(/\([^)]*\)/g, "")
        .split(/[、,，]|\s+\/\s+/)
        .map((s) => s.trim().replace(/[。.]$/, ""))
        .filter((s) => s.length >= 2);
      if (aliases.length > 0) {
        map.set(currentRepo, aliases);
      }
    }
  }
  return map;
}

function extractTitleSegments(title: string): { bracketTags: string[]; coreTitle: string } {
  const bracketTags: string[] = [];
  const tagRe = /[【[]([^】\]]+)[】\]]/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(title)) !== null) {
    const tag = m[1]?.trim();
    if (tag && !/^v?\d+\.\d+/i.test(tag)) {
      bracketTags.push(tag);
    }
  }
  const coreTitle = title.replace(tagRe, " ").replace(/\s+/g, " ").trim();
  return { bracketTags, coreTitle };
}

function extractLanhuPids(urls: readonly string[]): string[] {
  const pids = new Set<string>();
  for (const rawUrl of urls) {
    if (!/lanhuapp\.com/i.test(rawUrl)) continue;
    try {
      const parsed = parseLanhuUrl(rawUrl);
      if (parsed.pid) pids.add(parsed.pid);
    } catch {
      // ignore invalid url
    }
  }
  return Array.from(pids);
}

function computeTokenJaccard(a: string, b: string): number {
  const setA = new Set(tokenizeText(a).map((t) => t.toLowerCase()));
  const setB = new Set(tokenizeText(b).map((t) => t.toLowerCase()));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const tok of setA) {
    if (setB.has(tok)) inter += 1;
  }
  return inter / (setA.size + setB.size - inter);
}

function extractUrlRouteHint(rawUrl: string): { host?: string; routePath?: string } {
  try {
    const u = new URL(rawUrl);
    const host = u.host.toLowerCase();
    const hash = u.hash.startsWith("#") ? u.hash.slice(1) : u.hash;
    const hashPath = hash.split("?")[0] ?? "";
    const routePath =
      hashPath && hashPath.startsWith("/")
        ? hashPath
        : u.pathname && u.pathname !== "/"
          ? u.pathname
          : undefined;
    return { host, ...(routePath ? { routePath } : {}) };
  } catch {
    return {};
  }
}

export function matchBugEvidence(config: ResolvedAdfConfig, input: MatchInput): MatchResult {
  const weights: MatchWeights = {
    ...DEFAULT_MATCH_WEIGHTS,
    ...(input.weights ?? {}),
  };

  const reposIndex = discoverRepos(config, { refresh: false });
  const reposList: RepoInfo[] = reposIndex.repos;
  const overview = getKbOverview(config);
  const overviewAliasMap = parseOverviewAliases(overview.overviewContent);

  const repoScores = new Map<string, { rawScore: number; evidence: MatchEvidenceItem[] }>();
  const pageScores = new Map<
    string,
    {
      id: string;
      repo: string;
      app: string;
      fullPath: string;
      titles: string[];
      component: string;
      rawScore: number;
      evidence: MatchEvidenceItem[];
    }
  >();
  const fileScores = new Map<
    string,
    {
      repo: string;
      file: string;
      absPath: string;
      rawScore: number;
      lines: Set<number>;
      evidence: MatchEvidenceItem[];
    }
  >();

  const addRepoScore = (repo: string, delta: number, ev: MatchEvidenceItem): void => {
    if (delta <= 0) return;
    const cur = repoScores.get(repo) ?? { rawScore: 0, evidence: [] };
    cur.rawScore += delta;
    cur.evidence.push(ev);
    repoScores.set(repo, cur);
  };

  const addPageScore = (
    page: {
      id: string;
      repo: string;
      app: string;
      fullPath: string;
      titles: string[];
      component: string;
    },
    delta: number,
    ev: MatchEvidenceItem,
  ): void => {
    if (delta <= 0) return;
    const cur = pageScores.get(page.id) ?? { ...page, rawScore: 0, evidence: [] };
    cur.rawScore += delta;
    if (cur.evidence.length < 10) cur.evidence.push(ev);
    pageScores.set(page.id, cur);
  };

  const addFileScore = (
    fileInfo: { repo: string; file: string; absPath: string },
    delta: number,
    line: number | undefined,
    ev: MatchEvidenceItem,
  ): void => {
    if (delta <= 0) return;
    const key = `${fileInfo.repo}::${fileInfo.file}`;
    const cur = fileScores.get(key) ?? {
      ...fileInfo,
      rawScore: 0,
      lines: new Set<number>(),
      evidence: [],
    };
    cur.rawScore += delta;
    if (line !== undefined) cur.lines.add(line);
    if (cur.evidence.length < 10) cur.evidence.push(ev);
    fileScores.set(key, cur);
  };

  const visual = input.visualEvidence;
  const allUrls = Array.from(new Set([...(input.urls ?? []), ...(visual?.urls ?? [])]));
  const combinedText = [
    input.title,
    input.productName ?? "",
    input.projectName ?? "",
    input.moduleName ?? "",
    input.stepsText ?? "",
    visual?.description ?? "",
    ...(visual?.pageTitles ?? []),
    ...(visual?.uiTexts ?? []),
    ...(visual?.annotations ?? []),
  ]
    .filter(Boolean)
    .join("\n");

  const gaps: string[] = [];

  // S1: URL / domain / route path matching
  const nonAttachmentUrls = allUrls.filter((u) => !/\/file-read-\d+/i.test(u));
  let matchedAnyBusinessUrl = false;
  for (const rawUrl of nonAttachmentUrls) {
    if (/lanhuapp\.com/i.test(rawUrl)) continue;
    const { host, routePath } = extractUrlRouteHint(rawUrl);
    if (host) {
      for (const repo of reposList) {
        if (repo.domains.some((d) => d.toLowerCase() === host || host.includes(d.toLowerCase()))) {
          matchedAnyBusinessUrl = true;
          addRepoScore(repo.name, weights.s1Repo, {
            signal: "S1",
            weight: weights.s1Repo,
            detail: `URL 域名「${host}」匹配仓库域名配置`,
          });
        }
      }
    }
    if (routePath) {
      try {
        const routeRes = searchKb(config, routePath, { limit: 5 });
        for (const p of routeRes.pages) {
          if (
            p.fullPath.toLowerCase() === routePath.toLowerCase() ||
            routePath.toLowerCase().endsWith(p.fullPath.toLowerCase())
          ) {
            matchedAnyBusinessUrl = true;
            addPageScore(p, weights.s1Page, {
              signal: "S1",
              weight: weights.s1Page,
              detail: `URL 路由「${routePath}」精确匹配页面 ${p.fullPath}`,
            });
            addRepoScore(p.repo, weights.s1Repo * 0.6, {
              signal: "S1",
              weight: Number((weights.s1Repo * 0.6).toFixed(2)),
              detail: `URL 路由「${routePath}」命中该仓库页面 ${p.fullPath}`,
            });
          }
        }
      } catch {
        // KB index may not exist in unit test edge cases
      }
    }
  }
  if (!visual) {
    gaps.push("未提供截图视觉证据（--evidence），当前仅基于文本证据召回");
  } else if (visual.urls.length === 0 && !matchedAnyBusinessUrl) {
    gaps.push("截图与正文中未提取到业务页面地址栏 URL");
  }

  // S2: Repo aliases (from repos.override.yaml + L0 AGENTS.md overview)
  const primaryAliasText = [input.title, ...(visual?.pageTitles ?? [])].filter(Boolean).join("\n");
  for (const repo of reposList) {
    const aliases = Array.from(
      new Set([...repo.aliases, ...(overviewAliasMap.get(repo.name) ?? [])]),
    );
    const matchedAliases = aliases.filter((a) => combinedText.includes(a));
    if (matchedAliases.length > 0) {
      // Prioritize aliases appearing in title/pageTitles over body/link descriptions
      const sortedAliases = [...matchedAliases].sort(
        (a, b) => Number(primaryAliasText.includes(b)) - Number(primaryAliasText.includes(a)),
      );
      const distinctBonus = sortedAliases.slice(0, 2);
      for (const alias of distinctBonus) {
        const sharingRepos = reposList.filter((r) => {
          const rAliases = [...r.aliases, ...(overviewAliasMap.get(r.name) ?? [])];
          return rAliases.includes(alias);
        }).length;
        const inPrimary = primaryAliasText.includes(alias);
        const baseDelta = sharingRepos > 1 ? weights.s2Alias * 0.5 : weights.s2Alias;
        const delta = inPrimary ? baseDelta : baseDelta * 0.4;
        addRepoScore(repo.name, delta, {
          signal: "S2",
          weight: Number(delta.toFixed(2)),
          detail: `${inPrimary ? "标题/页面" : "正文"}出现仓库别名「${alias}」`,
        });
      }
    }
  }

  // S3: KB hybrid search across title, bracket tags, pageTitles, uiTexts, annotations
  const { bracketTags, coreTitle } = extractTitleSegments(input.title);
  const queries: Array<{ text: string; label: string; factor: number }> = [];
  if (coreTitle) queries.push({ text: coreTitle, label: "标题核心", factor: 1.0 });
  for (const tag of bracketTags) {
    queries.push({ text: tag, label: "标题标签", factor: 0.9 });
  }
  for (const pt of visual?.pageTitles ?? []) {
    if (pt.trim()) queries.push({ text: pt.trim(), label: "页面标题/菜单", factor: 1.2 });
  }
  for (const uiText of visual?.uiTexts ?? []) {
    if (uiText.trim()) queries.push({ text: uiText.trim(), label: "截图 UI 文案", factor: 1.0 });
  }
  for (const ann of visual?.annotations ?? []) {
    if (ann.trim()) queries.push({ text: ann.trim(), label: "截图批注", factor: 0.85 });
  }

  const seenQueryTexts = new Set<string>();
  for (const q of queries) {
    if (seenQueryTexts.has(q.text)) continue;
    seenQueryTexts.add(q.text);

    let res;
    try {
      res = searchKb(config, q.text, { limit: 10 });
    } catch {
      continue;
    }

    if (res.pages.length === 0 && res.files.length === 0) {
      if (q.label === "截图 UI 文案" || q.label === "页面标题/菜单") {
        gaps.push(`索引中未找到『${q.text}』对应文案`);
      }
      continue;
    }

    const maxPageScore = res.pages[0]?.score ?? 1;
    const repoBestFromQuery = new Map<string, { score: number; pageId: string; hitText: string }>();

    for (const p of res.pages.slice(0, 6)) {
      const norm = maxPageScore > 0 ? p.score / maxPageScore : 0;
      const delta = norm * weights.s3Kb * q.factor;
      const topHit = p.hits[0];
      const detail = `${q.label}「${q.text}」命中 ${p.fullPath}${topHit ? `（${topHit.file}:${topHit.line}「${topHit.text}」）` : ""}`;
      addPageScore(p, delta, {
        signal: "S3",
        weight: Number(delta.toFixed(2)),
        detail,
      });

      const prevRepoBest = repoBestFromQuery.get(p.repo);
      if (!prevRepoBest || delta > prevRepoBest.score) {
        repoBestFromQuery.set(p.repo, {
          score: delta,
          pageId: p.id,
          hitText: topHit ? `${topHit.file}:${topHit.line}` : p.component,
        });
      }
    }

    for (const [repo, best] of repoBestFromQuery) {
      addRepoScore(repo, best.score, {
        signal: "S3",
        weight: Number(best.score.toFixed(2)),
        detail: `${q.label}「${q.text}」命中页面 ${best.pageId}（${best.hitText}）`,
      });
    }

    const maxFileScore = res.files[0]?.score ?? 1;
    for (const f of res.files.slice(0, 6)) {
      const norm = maxFileScore > 0 ? f.score / maxFileScore : 0;
      const delta = norm * weights.s3Kb * q.factor;
      const topHit = f.hits[0];
      addFileScore(
        { repo: f.repo, file: f.file, absPath: f.absPath },
        delta,
        topHit?.line,
        {
          signal: "S3",
          weight: Number(delta.toFixed(2)),
          detail: `${q.label}「${q.text}」命中${topHit ? `「${topHit.text}」L${topHit.line}` : "文件"}`,
        },
      );
      // Also mildly credit repo from direct file hits when page map didn't cover a file (e.g. shared pkg)
      if (!repoBestFromQuery.has(f.repo)) {
        addRepoScore(f.repo, delta * 0.6, {
          signal: "S3",
          weight: Number((delta * 0.6).toFixed(2)),
          detail: `${q.label}「${q.text}」命中文件 ${f.file}`,
        });
      }
    }
  }

  // S4: Module / Product / Project experience prior (L3 .adf/memory/module-prior.json)
  const prior = loadModulePrior(config.paths.memoryDir);
  if (prior && prior.recordCount > 0) {
    const lookups: Array<{
      label: string;
      key: string | undefined;
      table: ModulePrior["byProduct"];
      factor: number;
    }> = [
      { label: "模块", key: input.moduleName ?? (input.module ? String(input.module) : undefined), table: prior.byModule, factor: 1.0 },
      { label: "项目", key: input.projectName ?? (input.project ? String(input.project) : undefined), table: prior.byProject, factor: 0.9 },
      { label: "产品", key: input.productName ?? (input.product ? String(input.product) : undefined), table: prior.byProduct, factor: 0.7 },
    ];

    for (const lk of lookups) {
      if (!lk.key) continue;
      const bucket = lk.table[lk.key];
      if (!bucket || bucket.total === 0) continue;
      const numRepos = Math.max(reposList.length, Object.keys(bucket.repos).length, 2);
      for (const [repo, count] of Object.entries(bucket.repos)) {
        // Laplace-smoothed probability
        const prob = (count + 0.5) / (bucket.total + 0.5 * numRepos);
        const delta = prob * weights.s4Prior * lk.factor;
        addRepoScore(repo, delta, {
          signal: "S4",
          weight: Number(delta.toFixed(2)),
          detail: `${lk.label}「${lk.key}」历史 ${count}/${bucket.total} 指向此仓库`,
        });
      }
    }
  } else {
    gaps.push("L3 经验库为空（尚无已确认的历史匹配记录）");
  }

  // S5: Similar confirmed historical bugs (top 3 from .adf/memory/matches.jsonl)
  const historyRecords = loadMatchRecords(config.paths.memoryDir);
  if (historyRecords.length > 0) {
    const scoredHist = historyRecords
      .filter((r) => r.bugId !== input.bugId)
      .map((r) => ({
        record: r,
        sim: computeTokenJaccard(input.title, r.title),
      }))
      .filter((x) => x.sim >= 0.15)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, 3);

    for (const { record, sim } of scoredHist) {
      const delta = sim * weights.s5History;
      addRepoScore(record.repo, delta, {
        signal: "S5",
        weight: Number(delta.toFixed(2)),
        detail: `与历史已确认 Bug #${record.bugId}「${record.title}」相似（${(sim * 100).toFixed(0)}%）`,
      });
    }
  }

  // S6: Lanhu pid -> repo mapping (.adf/memory/lanhu-repo.json)
  const lanhuPids = extractLanhuPids(allUrls);
  if (lanhuPids.length > 0) {
    const lanhuMap = loadLanhuRepoMap(config.paths.memoryDir);
    for (const pid of lanhuPids) {
      const mappedRepo = lanhuMap[pid];
      if (mappedRepo) {
        addRepoScore(mappedRepo, weights.s6LanhuPid, {
          signal: "S6",
          weight: weights.s6LanhuPid,
          detail: `蓝湖项目 pid=${pid} 历史映射到此仓库`,
        });
      }
    }
  }

  const repos: MatchRepoCandidate[] = Array.from(repoScores.entries())
    .map(([repo, entry]) => ({
      repo,
      score: normalizeScore(entry.rawScore, 8),
      rawScore: Number(entry.rawScore.toFixed(2)),
      evidence: entry.evidence.sort((a, b) => b.weight - a.weight).slice(0, 8),
    }))
    .sort((a, b) => b.rawScore - a.rawScore)
    .slice(0, 5);

  const pages: MatchPageCandidate[] = Array.from(pageScores.values())
    .map((p) => ({
      id: p.id,
      repo: p.repo,
      app: p.app,
      fullPath: p.fullPath,
      titles: p.titles,
      component: p.component,
      score: normalizeScore(p.rawScore, 6),
      rawScore: Number(p.rawScore.toFixed(2)),
      evidence: p.evidence.sort((a, b) => b.weight - a.weight).slice(0, 6),
    }))
    .sort((a, b) => b.rawScore - a.rawScore)
    .slice(0, 10);

  const files: MatchFileCandidate[] = Array.from(fileScores.values())
    .map((f) => ({
      repo: f.repo,
      file: f.file,
      absPath: f.absPath,
      score: normalizeScore(f.rawScore, 6),
      rawScore: Number(f.rawScore.toFixed(2)),
      lines: Array.from(f.lines).sort((a, b) => a - b).slice(0, 10),
      evidence: f.evidence.sort((a, b) => b.weight - a.weight).slice(0, 6),
    }))
    .sort((a, b) => b.rawScore - a.rawScore)
    .slice(0, 15);

  return {
    ...(input.bugId !== undefined ? { bugId: input.bugId } : {}),
    title: input.title,
    repos,
    pages,
    files,
    gaps: Array.from(new Set(gaps)),
    weightsUsed: weights,
  };
}

export function loadVisualEvidenceFile(evidencePath: string): VisualEvidence {
  const abs = path.resolve(evidencePath);
  if (!fs.existsSync(abs)) {
    throw new AdfError("EVIDENCE_NOT_FOUND", `视觉证据文件不存在: ${abs}`, {
      exitCode: EXIT_ARG_ERROR,
    });
  }
  return readJsonFile(abs, VisualEvidenceSchema);
}

export async function matchZentaoBug(
  config: ResolvedAdfConfig,
  bugId: number,
  options: { evidencePath?: string; visualEvidence?: VisualEvidence; bugDetail?: ZentaoBugDetail } = {},
): Promise<MatchResult> {
  const visualEvidence =
    options.visualEvidence ??
    (options.evidencePath ? loadVisualEvidenceFile(options.evidencePath) : undefined);

  let bug = options.bugDetail;
  if (!bug) {
    const cachedBugJson = path.join(config.paths.runsDir, `zentao-${bugId}`, "bug.json");
    if (fs.existsSync(cachedBugJson)) {
      try {
        bug = JSON.parse(fs.readFileSync(cachedBugJson, "utf8")) as ZentaoBugDetail;
      } catch {
        bug = undefined;
      }
    }
  }
  if (!bug) {
    const client = createZentaoClient(config);
    bug = await client.getBug(bugId, { download: false });
  }

  return matchBugEvidence(config, {
    bugId: bug.id,
    title: bug.title,
    stepsText: bug.stepsMarkdown,
    product: bug.product,
    productName: bug.productName,
    project: bug.project,
    projectName: bug.projectName,
    module: bug.module,
    moduleName: bug.moduleName,
    urls: bug.extractedUrls,
    visualEvidence,
  });
}

export async function confirmZentaoBugMatch(
  config: ResolvedAdfConfig,
  params: {
    bugId: number;
    repo: string;
    files: string[];
    page?: string;
    confirmedBy?: "user" | "agent-verified";
    title?: string;
    product?: number;
    productName?: string;
    project?: number;
    projectName?: string;
    module?: number;
    moduleName?: string;
    lanhuPids?: string[];
  },
) {
  let bugMeta: Partial<ZentaoBugDetail> = {};
  const cachedBugJson = path.join(config.paths.runsDir, `zentao-${params.bugId}`, "bug.json");
  if (!params.title && fs.existsSync(cachedBugJson)) {
    try {
      bugMeta = JSON.parse(fs.readFileSync(cachedBugJson, "utf8")) as ZentaoBugDetail;
    } catch {
      // ignore
    }
  }
  if (!params.title && !bugMeta.title) {
    try {
      const client = createZentaoClient(config);
      bugMeta = await client.getBug(params.bugId, { download: false });
    } catch {
      // Allow offline confirm when title provided or fallback
    }
  }

  const lanhuPids =
    params.lanhuPids ?? (bugMeta.extractedUrls ? extractLanhuPids(bugMeta.extractedUrls) : []);

  const { saveConfirmedMatch } = await import("./memory.js");
  return saveConfirmedMatch(config, {
    bugId: params.bugId,
    title: params.title ?? bugMeta.title ?? `Bug #${params.bugId}`,
    product: params.product ?? bugMeta.product,
    productName: params.productName ?? bugMeta.productName,
    project: params.project ?? bugMeta.project,
    projectName: params.projectName ?? bugMeta.projectName,
    module: params.module ?? bugMeta.module,
    moduleName: params.moduleName ?? bugMeta.moduleName,
    ...(lanhuPids.length > 0 ? { lanhuPids } : {}),
    repo: params.repo,
    ...(params.page ? { page: params.page } : {}),
    files: params.files,
    confirmedBy: params.confirmedBy ?? "user",
  });
}
