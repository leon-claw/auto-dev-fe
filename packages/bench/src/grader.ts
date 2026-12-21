import crypto from "node:crypto";
import path from "node:path";
import { matchAny } from "./glob.js";
import {
  ASSERTION_LEVELS,
  type Assertion,
  type AssertionResult,
  type ExpectFile,
  type GradeReport,
  type ProbeKind,
  type RepoGradeInfo,
  type Verdict,
} from "./schemas.js";
import { type TreeSource } from "./source.js";

const TEXT_EXT = /\.(vue|[cm]?[jt]sx?|html?|json|s?css|less|md|ya?ml)$/i;
const IMAGE_REF =
  /["'(]((?:@\/|~\/|\.{1,2}\/|\/)[^"'()\s]+?\.(?:png|jpe?g|gif|svg|webp|ico))["')]/gi;

export function stripComments(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

/** 规范化：去掉 <br>、字面量 \n、所有空白，用于「允许换行」的比较 */
export function normalizeText(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, "")
    .replace(/\\n/g, "")
    .replace(/\s+/g, "");
}

function readText(src: TreeSource, file: string): string | null {
  const buf = src.read(file);
  return buf ? stripComments(buf.toString("utf8")) : null;
}

function filesIn(src: TreeSource, globs: string[]): string[] {
  return src.list().filter((f) => TEXT_EXT.test(f) && matchAny(f, globs));
}

function textHits(src: TreeSource, globs: string[], needle: string, normalized: boolean): string[] {
  const n = normalized ? normalizeText(needle) : needle;
  const hits: string[] = [];
  for (const f of filesIn(src, globs)) {
    const t = readText(src, f);
    if (t === null) continue;
    if ((normalized ? normalizeText(t) : t).includes(n)) hits.push(f);
  }
  return hits;
}

function htmlTitle(src: TreeSource, file: string): string | null {
  const t = readText(src, file);
  const m = t?.match(/<title>([\s\S]*?)<\/title>/i);
  return m ? m[1]!.trim() : null;
}

function jsonField(src: TreeSource, spec: string): unknown {
  const [file, fieldPath = ""] = spec.split("#");
  const buf = src.read(file!);
  if (!buf) return undefined;
  let cur: unknown = JSON.parse(buf.toString("utf8"));
  for (const key of fieldPath.split(".").filter(Boolean)) {
    if (cur && typeof cur === "object") cur = (cur as Record<string, unknown>)[key];
    else return undefined;
  }
  return cur;
}

function menuTitles(src: TreeSource, file: string): string[] | null {
  const t = readText(src, file);
  if (t === null) return null;
  return [...t.matchAll(/\btitle\s*:\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1]!);
}

function resolveImageRef(fromFile: string, ref: string): string {
  if (ref.startsWith("@/") || ref.startsWith("~/")) return `src/${ref.slice(2)}`;
  if (ref.startsWith("/")) return `public${ref}`;
  return path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), ref));
}

function referencedAssets(src: TreeSource, globs: string[]): { file: string; sha256: string }[] {
  const out = new Map<string, string>();
  for (const f of filesIn(src, globs)) {
    const t = readText(src, f);
    if (t === null) continue;
    for (const m of t.matchAll(IMAGE_REF)) {
      const target = resolveImageRef(f, m[1]!);
      if (out.has(target)) continue;
      const buf = src.read(target);
      if (buf) out.set(target, crypto.createHash("sha256").update(buf).digest("hex"));
    }
  }
  return [...out].map(([file, sha256]) => ({ file, sha256 }));
}

interface Eval {
  ok: boolean | null; // null = 无法判定
  probe: ProbeKind;
  detail: string;
  score?: number;
  observed?: unknown;
}

function evaluate(a: Assertion, src: TreeSource): Eval {
  const mode = a.match ?? (a.expect_none ? "absent" : "exact");

  if (mode === "rubric") {
    return { ok: null, probe: "rubric", detail: `需要视觉/人工判断：${a.rubric ?? ""}` };
  }

  if (a.json) {
    const v = jsonField(src, a.json);
    if (a.level === "info" || a.expect === undefined) {
      return { ok: true, probe: "json", detail: `${a.json} = ${JSON.stringify(v)}`, observed: v };
    }
    const ok = String(v) === a.expect;
    return { ok, probe: "json", detail: `${a.json} = ${JSON.stringify(v)}`, observed: v };
  }

  if (a.asset) {
    const assets = referencedAssets(src, a.asset.referencedFrom);
    if (mode !== "choice") {
      return { ok: assets.length > 0, probe: "asset", detail: `引用图片 ${assets.length} 个`, observed: assets };
    }
    let best = a.otherwise;
    let bestLabel = "无匹配";
    for (const opt of a.options ?? []) {
      if (!opt.sha256) continue;
      const hit = assets.find((x) => x.sha256.toLowerCase() === opt.sha256!.toLowerCase());
      if (hit && opt.score > best) {
        best = opt.score;
        bestLabel = `${opt.label ?? opt.sha256.slice(0, 8)}（${hit.file}）`;
      }
    }
    return { ok: best > 0, probe: "asset", score: best, detail: `命中 ${bestLabel}`, observed: assets };
  }

  if (a.html_title) {
    const title = htmlTitle(src, a.html_title);
    if (title === null) return { ok: false, probe: "html_title", detail: `${a.html_title} 中没有 <title>` };
    if (mode === "choice") {
      let best = a.otherwise;
      for (const opt of a.options ?? []) {
        const hit =
          (opt.equals !== undefined && title === opt.equals) ||
          (opt.contains !== undefined && title.includes(opt.contains));
        if (hit && opt.score > best) best = opt.score;
      }
      return { ok: best > 0, probe: "html_title", score: best, detail: `title = ${title}`, observed: title };
    }
    const expect = a.expect ?? "";
    const ok =
      mode === "normalized" ? normalizeText(title) === normalizeText(expect) : title === expect;
    return { ok, probe: "html_title", detail: `title = ${title}`, observed: title };
  }

  if (a.menu) {
    const titles = menuTitles(src, a.menu);
    if (titles === null) return { ok: false, probe: "menu", detail: `找不到菜单文件 ${a.menu}` };
    if (a.expect_none) {
      const present = a.expect_none.filter((x) => titles.includes(x));
      return { ok: present.length === 0, probe: "menu", detail: present.length ? `仍存在：${present.join("、")}` : "均已移除", observed: titles };
    }
    const missing = (a.expect_all ?? (a.expect ? [a.expect] : [])).filter((x) => !titles.includes(x));
    return { ok: missing.length === 0, probe: "menu", detail: missing.length ? `缺少：${missing.join("、")}` : "均存在", observed: titles };
  }

  if (a.in) {
    const normalized = mode === "normalized";
    if (mode === "absent" || a.expect_none) {
      const found = (a.expect_none ?? (a.expect ? [a.expect] : [])).flatMap((n) =>
        textHits(src, a.in!, n, normalized).map((f) => `「${n}」@${f}`),
      );
      return { ok: found.length === 0, probe: "text", detail: found.length ? `仍出现：${found.join("；")}` : "均未出现" };
    }
    if (mode === "regex") {
      const re = new RegExp(a.expect ?? "");
      const hit = filesIn(src, a.in).find((f) => re.test(readText(src, f) ?? ""));
      return { ok: Boolean(hit), probe: "text", detail: hit ? `匹配于 ${hit}` : "未匹配" };
    }
    const needles = a.expect_all ?? (a.expect !== undefined ? [a.expect] : []);
    const lines: string[] = [];
    let ok = needles.length > 0;
    for (const n of needles) {
      const hits = textHits(src, a.in, n, normalized);
      if (hits.length === 0) ok = false;
      lines.push(`「${n}」${hits.length ? `@${hits.slice(0, 3).join(",")}` : " 未找到"}`);
    }
    return { ok, probe: "text", detail: lines.join("；") };
  }

  return { ok: null, probe: "text", detail: "断言没有指定取值位置（in / html_title / json / menu / asset）" };
}

function scopeRepoPattern(pattern: string, repo: string): string | null {
  const idx = pattern.indexOf(":");
  if (idx > 0 && !pattern.slice(0, idx).includes("*") && !pattern.slice(0, idx).includes("/")) {
    return pattern.slice(0, idx) === repo ? pattern.slice(idx + 1) : null;
  }
  return pattern;
}

export interface GradeTarget {
  repo: string;
  base: string;
  source: TreeSource;
  baseSource: TreeSource;
}

export function gradeCase(caseId: string, expect: ExpectFile, targets: GradeTarget[]): GradeReport {
  const results: AssertionResult[] = [];
  const repos: RepoGradeInfo[] = [];

  for (const t of targets) {
    const changed = t.source.changedFrom(t.base);
    repos.push({ repo: t.repo, base: t.base, target: t.source.label, changedFiles: changed });

    for (const a of expect.repos[t.repo] ?? []) {
      const e = evaluate(a, t.source);
      let ok = e.ok;
      let detail = e.detail;
      if (ok === true && a.new && a.level !== "info") {
        const b = evaluate(a, t.baseSource);
        if (b.ok === true && (b.score ?? 1) >= (e.score ?? 1)) {
          ok = false;
          detail = `基线中已满足，未体现修改（${detail}）`;
        }
      }
      const isScored = a.level === "prefer" || a.level === "nice";
      results.push({
        id: a.id,
        repo: t.repo,
        level: a.level,
        source: a.source,
        status: a.level === "info" ? "info" : ok === null ? "unverified" : ok ? "pass" : "fail",
        score: isScored && ok !== null ? (e.score ?? (ok ? 1 : 0)) : undefined,
        weight: a.weight,
        probe: e.probe,
        detail,
        observed: e.observed,
      });
    }

    const forbidden = expect.scope.must_not_touch
      .map((p) => scopeRepoPattern(p, t.repo))
      .filter((p): p is string => p !== null);
    const badFiles = changed.filter((f) => matchAny(f, forbidden));
    results.push({
      id: `${t.repo}.scope.must_not_touch`,
      repo: t.repo,
      level: "must_not",
      status: badFiles.length ? "fail" : "pass",
      weight: 1,
      probe: "scope",
      detail: badFiles.length ? `改动了禁止范围：${badFiles.join(", ")}` : "未触碰禁止范围",
    });

    const warn = expect.scope.out_of_scope_warn
      .map((p) => scopeRepoPattern(p, t.repo))
      .filter((p): p is string => p !== null);
    if (warn.length) {
      const outFiles = changed.filter((f) => matchAny(f, warn));
      results.push({
        id: `${t.repo}.scope.out_of_scope`,
        repo: t.repo,
        level: "nice",
        status: outFiles.length ? "fail" : "pass",
        score: Math.max(0, 1 - 0.1 * outFiles.length),
        weight: 1,
        probe: "scope",
        detail: outFiles.length ? `改动了需求范围外的文件：${outFiles.join(", ")}` : "未改动范围外文件",
      });
    }
  }

  const summary = Object.fromEntries(
    ASSERTION_LEVELS.map((l) => [l, { pass: 0, fail: 0, unverified: 0 }]),
  ) as GradeReport["summary"];
  for (const r of results) {
    if (r.status === "info") continue;
    summary[r.level][r.status] += 1;
  }

  const hard = results.filter((r) => r.level === "must" || r.level === "must_not");
  const verdict: Verdict = hard.some((r) => r.status === "fail")
    ? "FAIL"
    : hard.some((r) => r.status === "unverified")
      ? "PASS_PENDING"
      : "PASS";

  const scored = results.filter((r) => r.score !== undefined);
  const totalW = scored.reduce((s, r) => s + r.weight, 0);
  const score =
    verdict === "FAIL" || totalW === 0
      ? null
      : Math.round((scored.reduce((s, r) => s + r.weight * (r.score ?? 0), 0) / totalW) * 1000) / 1000;

  return { caseId, verdict, score, gradedAt: new Date().toISOString(), repos, summary, results };
}
