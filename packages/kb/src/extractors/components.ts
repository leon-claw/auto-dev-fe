import fs from "node:fs";
import path from "node:path";
import { type PageEntry } from "../schemas.js";
import {
  type AliasResolver,
  type AstNode,
  createAliasResolver,
  parseScriptAst,
  parseVueFile,
  walkAst,
} from "../utils/ast.js";
import { normalizeRelPath } from "../utils/files.js";
import { hasChinese } from "../utils/tokenizer.js";
import { type I18nDictionary, resolveI18nKey } from "./i18n.js";

export function extractFileImports(
  absPath: string,
  resolver: AliasResolver,
): string[] {
  let content: string;
  try {
    content = fs.readFileSync(absPath, "utf8");
  } catch {
    return [];
  }

  const specifiers = new Set<string>();
  const scanScript = (code: string, isTs: boolean): void => {
    const ast = parseScriptAst(code, isTs);
    if (!ast) return;
    walkAst(ast, (node) => {
      if (node.type === "ImportDeclaration" || node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") {
        const src = (node.source as AstNode | undefined)?.value;
        if (typeof src === "string") specifiers.add(src);
      }
      if (node.type === "CallExpression") {
        const callee = node.callee as AstNode | undefined;
        const arg0 = (node.arguments as AstNode[] | undefined)?.[0];
        if (callee?.type === "Import" && arg0?.type === "StringLiteral" && typeof arg0.value === "string") {
          specifiers.add(arg0.value);
        }
      }
    });
  };

  if (absPath.endsWith(".vue")) {
    const parsed = parseVueFile(content, absPath);
    for (const block of parsed.scriptBlocks) {
      scanScript(block.content, block.isTs);
    }
  } else if (/\.(?:ts|tsx|js|jsx|mts|mjs)$/.test(absPath)) {
    scanScript(content, /\.tsx?$|\.mts$/.test(absPath));
  }

  const resolved: string[] = [];
  for (const spec of specifiers) {
    const target = resolver.resolveImport(spec, absPath);
    if (target) {
      resolved.push(target);
    }
  }
  return resolved;
}

export function extractFallbackTitleFromVue(
  absPath: string,
  i18nDict: I18nDictionary,
): string | undefined {
  if (!absPath.endsWith(".vue") || !fs.existsSync(absPath)) return undefined;
  let content: string;
  try {
    content = fs.readFileSync(absPath, "utf8");
  } catch {
    return undefined;
  }

  const { templateContent, scriptBlocks } = parseVueFile(content, absPath);

  // 1. Check i18n t('...') in heading elements or el-page-header
  const headingPatterns = [
    /<el-page-header\b[^>]*\bcontent\s*=\s*["']([^"']+)["']/i,
    /<h[1-3]\b[^>]*>([\s\S]{1,120}?)<\/h[1-3]>/i,
    /<div\b[^>]*class\s*=\s*["'][^"']*(?:page-title|header-title|title)[^"']*["'][^>]*>([\s\S]{1,80}?)<\/div>/i,
  ];

  for (const re of headingPatterns) {
    const m = re.exec(templateContent);
    if (!m?.[1]) continue;
    const raw = m[1].replace(/<[^>]+>/g, "").trim();
    if (!raw) continue;
    const tCall = /\$?t\(\s*["']([^"']+)["']\s*\)/.exec(raw);
    if (tCall?.[1]) {
      const resolved = resolveI18nKey(tCall[1], i18nDict);
      if (resolved) return resolved;
    }
    if (hasChinese(raw) && !raw.includes("{{")) {
      return raw.slice(0, 40);
    }
  }

  // 2. Check document.title = "..." in script blocks
  for (const block of scriptBlocks) {
    const m = /document\.title\s*=\s*["'`]([^"'`]+)["'`]/.exec(block.content);
    if (m?.[1]?.trim() && hasChinese(m[1])) {
      return m[1].trim();
    }
  }

  return undefined;
}

export interface PageDependencyGraph {
  /** relFile -> Set of pageIds that own or import this file (up to depth 2) */
  fileToPageIds: Map<string, Set<string>>;
  /** pageId -> Set of imported non-vue / api-like relFiles */
  pageImportedFiles: Map<string, Set<string>>;
}

export function enrichPagesAndBuildGraph(params: {
  repoDir: string;
  pages: PageEntry[];
  i18nDict: I18nDictionary;
}): PageDependencyGraph {
  const { repoDir, pages, i18nDict } = params;
  const resolverCache = new Map<string, AliasResolver>();
  const importCache = new Map<string, string[]>();
  const fileToPageIds = new Map<string, Set<string>>();
  const pageImportedFiles = new Map<string, Set<string>>();

  const getResolverForFile = (absFile: string): AliasResolver => {
    const rel = normalizeRelPath(repoDir, absFile);
    // Detect sub-app root if under apps/<x>/ or modules/app/<x>/ or similar dir with package.json/index.html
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
    void rel;
    let resolver = resolverCache.get(appDir);
    if (!resolver) {
      resolver = createAliasResolver(repoDir, appDir);
      resolverCache.set(appDir, resolver);
    }
    return resolver;
  };

  const getImports = (absFile: string): string[] => {
    const cached = importCache.get(absFile);
    if (cached) return cached;
    const resolver = getResolverForFile(absFile);
    const list = extractFileImports(absFile, resolver).filter((p) => p.startsWith(repoDir));
    importCache.set(absFile, list);
    return list;
  };

  const addMapping = (relFile: string, pageId: string): void => {
    let set = fileToPageIds.get(relFile);
    if (!set) {
      set = new Set<string>();
      fileToPageIds.set(relFile, set);
    }
    set.add(pageId);
  };

  for (const page of pages) {
    const compAbs = path.join(repoDir, page.component);
    addMapping(page.component, page.id);

    const importedSet = new Set<string>();
    pageImportedFiles.set(page.id, importedSet);

    if (!fs.existsSync(compAbs)) continue;

    // Fallback title if route lacked meta.title (DESIGN.md §9.2)
    if (page.titles.length === 0) {
      const fallback = extractFallbackTitleFromVue(compAbs, i18nDict);
      if (fallback) {
        page.titles.push(fallback);
        page.confidence = Math.min(page.confidence, 0.75);
      } else {
        const baseName = path.basename(page.component, path.extname(page.component));
        const folderName = path.basename(path.dirname(page.component));
        const nameHint = baseName === "index" ? folderName : baseName;
        if (nameHint && nameHint !== "views" && nameHint !== "pages") {
          page.titles.push(nameHint);
          page.confidence = Math.min(page.confidence, 0.5);
        }
      }
    }

    // BFS 2 layers for child components & imported modules (api/composables/stores)
    const childVueSet = new Set<string>();
    const visited = new Set<string>([compAbs]);
    const queue: Array<{ abs: string; depth: number }> = [{ abs: compAbs, depth: 0 }];

    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur.depth >= 2) continue;

      for (const depAbs of getImports(cur.abs)) {
        const depRel = normalizeRelPath(repoDir, depAbs);
        addMapping(depRel, page.id);
        importedSet.add(depRel);

        if (depAbs.endsWith(".vue") && depRel !== page.component) {
          childVueSet.add(depRel);
        }

        if (!visited.has(depAbs)) {
          visited.add(depAbs);
          // Recurse into child components, composables, and api re-export barrels (depth <= 2)
          if (
            depAbs.endsWith(".vue") ||
            /(?:^|\/)(?:hooks?|composables?|api|services?)\//i.test(depRel)
          ) {
            queue.push({ abs: depAbs, depth: cur.depth + 1 });
          }
        }
      }
    }

    page.childComponents = Array.from(childVueSet).sort();
  }

  return { fileToPageIds, pageImportedFiles };
}
