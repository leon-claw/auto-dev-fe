import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { type ResolvedAdfConfig } from "@adf/config";
import { AdfError, EXIT_ARG_ERROR, EXIT_ERROR, readJsonFile } from "@adf/core";
import { extractFileImports } from "./extractors/components.js";
import { type PageEntry, PageEntrySchema } from "./schemas.js";
import { createAliasResolver } from "./utils/ast.js";
import { normalizeRelPath, toPosixPath, walkFiles } from "./utils/files.js";

const SCAN_EXTS = new Set([".vue", ".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs"]);

export interface ImpactImporter {
  file: string;
  absPath: string;
}

export interface ImpactPage {
  id: string;
  app: string;
  fullPath: string;
  titles: string[];
  component: string;
  viaFiles: string[];
}

export interface KbImpactResult {
  repo: string;
  targetFile: string;
  targetAbsPath: string;
  strategy: "graphify" | "import-scan";
  directImporters: ImpactImporter[];
  affectedPages: ImpactPage[];
}

function tryGraphifyReverseImporters(repoDir: string, targetRel: string): string[] | null {
  const graphPath = path.join(repoDir, "graphify-out", "graph.json");
  if (!fs.existsSync(graphPath)) return null;

  let graph: unknown;
  try {
    graph = JSON.parse(fs.readFileSync(graphPath, "utf8"));
  } catch {
    return null;
  }

  if (typeof graph !== "object" || graph === null) return null;
  const g = graph as {
    nodes?: Array<Record<string, unknown>>;
    links?: Array<Record<string, unknown>>;
    edges?: Array<Record<string, unknown>>;
  };

  const nodes = Array.isArray(g.nodes) ? g.nodes : [];
  const edges = Array.isArray(g.links) ? g.links : Array.isArray(g.edges) ? g.edges : [];
  if (nodes.length === 0 || edges.length === 0) return null;

  const nodeFileMap = new Map<string, string>();
  const targetNodeIds = new Set<string>();
  const normTarget = toPosixPath(targetRel).replace(/^\.\//, "");

  for (const n of nodes) {
    const id = typeof n.id === "string" || typeof n.id === "number" ? String(n.id) : null;
    if (!id) continue;
    const rawFile =
      (typeof n.source_file === "string" && n.source_file) ||
      (typeof n.file === "string" && n.file) ||
      (typeof n.path === "string" && n.path) ||
      "";
    if (!rawFile) continue;
    const normFile = toPosixPath(rawFile).replace(/^\.\//, "");
    nodeFileMap.set(id, normFile);
    if (normFile === normTarget || normFile.endsWith(`/${normTarget}`)) {
      targetNodeIds.add(id);
    }
  }

  if (targetNodeIds.size === 0) return null;

  const NON_DEP_RELATIONS = new Set(["rationale_for", "cites"]);
  const importerFiles = new Set<string>();
  for (const e of edges) {
    const rel = typeof e.relation === "string" ? e.relation : "";
    if (rel && NON_DEP_RELATIONS.has(rel)) continue;
    const src = e.source !== undefined ? String(e.source) : "";
    const tgt = e.target !== undefined ? String(e.target) : "";
    if (!src || !tgt) continue;
    if (targetNodeIds.has(tgt)) {
      const edgeSrcFile =
        typeof e.source_file === "string" && e.source_file
          ? toPosixPath(e.source_file).replace(/^\.\//, "")
          : undefined;
      const srcFile = nodeFileMap.get(src) ?? edgeSrcFile;
      if (srcFile && srcFile !== normTarget) {
        importerFiles.add(srcFile);
      }
    }
  }

  return Array.from(importerFiles).sort();
}

function scanReverseImporters(repoDir: string, targetAbs: string, targetRel: string): string[] {
  const files = walkFiles(repoDir, { extensions: SCAN_EXTS });
  const rootResolver = createAliasResolver(repoDir, repoDir);
  const resolverCache = new Map<string, ReturnType<typeof createAliasResolver>>();

  const getResolver = (absFile: string) => {
    let dir = path.dirname(absFile);
    let appDir = repoDir;
    while (dir.startsWith(repoDir) && dir !== repoDir) {
      if (
        fs.existsSync(path.join(dir, "index.html")) ||
        fs.existsSync(path.join(dir, "package.json"))
      ) {
        appDir = dir;
        break;
      }
      dir = path.dirname(dir);
    }
    if (appDir === repoDir) return rootResolver;
    let r = resolverCache.get(appDir);
    if (!r) {
      r = createAliasResolver(repoDir, appDir);
      resolverCache.set(appDir, r);
    }
    return r;
  };

  const targetBaseNoExt = path.basename(targetRel, path.extname(targetRel));
  const targetParentBase = path.basename(path.dirname(targetRel));
  const quickHints = [targetBaseNoExt, targetParentBase].filter((h) => h && h !== "index" && h !== "src");

  const importers: string[] = [];

  for (const absFile of files) {
    if (absFile === targetAbs) continue;
    let raw: string;
    try {
      raw = fs.readFileSync(absFile, "utf8");
    } catch {
      continue;
    }

    // Fast pre-filter before AST parse
    if (
      quickHints.length > 0 &&
      !quickHints.some((hint) => raw.includes(hint))
    ) {
      continue;
    }

    const imports = extractFileImports(absFile, getResolver(absFile));
    if (imports.includes(targetAbs)) {
      importers.push(normalizeRelPath(repoDir, absFile));
    }
  }

  importers.sort();
  return importers;
}

export function analyzeFileImpact(
  config: ResolvedAdfConfig,
  repoName: string,
  fileArg: string,
): KbImpactResult {
  const repoDir = path.join(config.workspaceRoot, repoName);
  if (!fs.existsSync(repoDir)) {
    throw new AdfError("REPO_NOT_FOUND", `未找到仓库: ${repoName}`, {
      exitCode: EXIT_ARG_ERROR,
    });
  }

  const targetAbs = path.isAbsolute(fileArg)
    ? path.resolve(fileArg)
    : path.resolve(repoDir, fileArg);

  if (!targetAbs.startsWith(repoDir) || !fs.existsSync(targetAbs)) {
    throw new AdfError("FILE_NOT_FOUND", `仓库 ${repoName} 中不存在文件: ${fileArg}`, {
      exitCode: EXIT_ERROR,
    });
  }

  const targetRel = normalizeRelPath(repoDir, targetAbs);

  // Prefer Graphify graph.json when present; fall back to 1-layer reverse import scan (DESIGN.md §9.7)
  let strategy: "graphify" | "import-scan" = "import-scan";
  let importerRels = tryGraphifyReverseImporters(repoDir, targetRel);
  if (importerRels !== null && importerRels.length > 0) {
    strategy = "graphify";
  } else {
    importerRels = scanReverseImporters(repoDir, targetAbs, targetRel);
    strategy = "import-scan";
  }

  // Map target & direct importers back to affected pages via pages.json
  const affectedMap = new Map<string, { page: PageEntry; via: Set<string> }>();
  const pagesPath = path.join(config.paths.repoIndexDir(repoName), "pages.json");
  if (fs.existsSync(pagesPath)) {
    try {
      const pages = readJsonFile(pagesPath, z.array(PageEntrySchema));
      const candidateFiles = new Set([targetRel, ...importerRels]);

      for (const page of pages) {
        const via: string[] = [];
        if (candidateFiles.has(page.component)) {
          via.push(page.component);
        }
        for (const child of page.childComponents) {
          if (candidateFiles.has(child)) {
            via.push(child);
          }
        }
        if (via.length > 0) {
          affectedMap.set(page.id, { page, via: new Set(via) });
        }
      }
    } catch {
      // ignore unreadable pages.json
    }
  }

  const directImporters: ImpactImporter[] = importerRels.map((file) => ({
    file,
    absPath: path.join(repoDir, file),
  }));

  const affectedPages: ImpactPage[] = Array.from(affectedMap.values())
    .map(({ page, via }) => ({
      id: page.id,
      app: page.app,
      fullPath: page.fullPath,
      titles: page.titles,
      component: page.component,
      viaFiles: Array.from(via).sort(),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  return {
    repo: repoName,
    targetFile: targetRel,
    targetAbsPath: targetAbs,
    strategy,
    directImporters,
    affectedPages,
  };
}
