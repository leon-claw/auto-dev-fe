import fs from "node:fs";
import path from "node:path";
import { type PageEntry, type PageSource } from "../schemas.js";
import {
  type AliasResolver,
  type AstNode,
  collectStringConstants,
  createAliasResolver,
  evalStaticString,
  getObjectProp,
  parseScriptAst,
  walkAst,
} from "../utils/ast.js";
import { joinRoutePath, normalizeRelPath, walkFiles } from "../utils/files.js";
import { hasChinese } from "../utils/tokenizer.js";
import { type I18nDictionary, resolveI18nKey } from "./i18n.js";

const ROUTER_EXTS = new Set([".ts", ".js", ".mts", ".mjs"]);

interface ParsedRouterModule {
  absPath: string;
  imports: Map<string, { source: string; importedName: string | "default" | "*" }>;
  lazyVars: Map<string, string>;
  namedArrays: Map<string, AstNode>;
  defaultArray: AstNode | null;
  inlineCreateRouterArrays: AstNode[];
  stringConsts: Map<string, string>;
}

function extractDynamicImportSpecifier(node: AstNode | null | undefined): string | null {
  if (!node) return null;

  if (node.type === "CallExpression") {
    const callee = node.callee as AstNode | undefined;
    const args = node.arguments as AstNode[] | undefined;
    if (callee?.type === "Import" && args?.[0]?.type === "StringLiteral") {
      return String(args[0].value);
    }
  }

  if (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression") {
    const body = node.body as AstNode | undefined;
    if (!body) return null;
    const direct = extractDynamicImportSpecifier(body);
    if (direct) return direct;
    let found: string | null = null;
    walkAst(body, (child) => {
      if (found) return false;
      if (child.type === "CallExpression") {
        const callee = child.callee as AstNode | undefined;
        const args = child.arguments as AstNode[] | undefined;
        if (callee?.type === "Import" && args?.[0]?.type === "StringLiteral") {
          found = String(args[0].value);
          return false;
        }
      }
      return undefined;
    });
    return found;
  }

  if (node.type === "TSAsExpression" || node.type === "ParenthesizedExpression") {
    return extractDynamicImportSpecifier(node.expression as AstNode);
  }

  return null;
}

function unwrapArrayExpr(node: AstNode | null | undefined): AstNode | null {
  if (!node) return null;
  if (node.type === "ArrayExpression") return node;
  if (
    node.type === "TSAsExpression" ||
    node.type === "TSTypeAssertion" ||
    node.type === "SatisfiesExpression" ||
    node.type === "ParenthesizedExpression"
  ) {
    return unwrapArrayExpr(node.expression as AstNode);
  }
  return null;
}

function parseRouterModule(absPath: string, cache: Map<string, ParsedRouterModule | null>): ParsedRouterModule | null {
  if (cache.has(absPath)) return cache.get(absPath) ?? null;

  let content: string;
  try {
    content = fs.readFileSync(absPath, "utf8");
  } catch {
    cache.set(absPath, null);
    return null;
  }

  const ast = parseScriptAst(content, absPath.endsWith(".ts") || absPath.endsWith(".mts"));
  if (!ast) {
    cache.set(absPath, null);
    return null;
  }

  const imports = new Map<string, { source: string; importedName: string | "default" | "*" }>();
  const lazyVars = new Map<string, string>();
  const namedArrays = new Map<string, AstNode>();
  let defaultArray: AstNode | null = null;
  const inlineCreateRouterArrays: AstNode[] = [];
  const stringConsts = collectStringConstants(ast);

  const body = (ast.program as AstNode | undefined)?.body;
  if (Array.isArray(body)) {
    for (const stmt of body as AstNode[]) {
      if (stmt.type === "ImportDeclaration") {
        const source = (stmt.source as AstNode | undefined)?.value;
        if (typeof source !== "string") continue;
        for (const spec of (stmt.specifiers as AstNode[]) ?? []) {
          const localName = (spec.local as AstNode | undefined)?.name;
          if (typeof localName !== "string") continue;
          if (spec.type === "ImportDefaultSpecifier") {
            imports.set(localName, { source, importedName: "default" });
          } else if (spec.type === "ImportSpecifier") {
            const imported = (spec.imported as AstNode | undefined)?.name ?? localName;
            imports.set(localName, { source, importedName: String(imported) });
          } else if (spec.type === "ImportNamespaceSpecifier") {
            imports.set(localName, { source, importedName: "*" });
          }
        }
      }
    }
  }

  walkAst(ast, (node) => {
    if (node.type === "VariableDeclarator") {
      const id = node.id as AstNode | undefined;
      const init = node.init as AstNode | undefined;
      if (id?.type === "Identifier" && typeof id.name === "string" && init) {
        const dynSpec = extractDynamicImportSpecifier(init);
        if (dynSpec) {
          lazyVars.set(id.name, dynSpec);
        }
        const arr = unwrapArrayExpr(init);
        if (arr) {
          namedArrays.set(id.name, arr);
        }
      }
    }

    if (node.type === "ExportDefaultDeclaration") {
      const decl = node.declaration as AstNode | undefined;
      const arr = unwrapArrayExpr(decl);
      if (arr) {
        defaultArray = arr;
      }
    }

    if (node.type === "CallExpression") {
      const callee = node.callee as AstNode | undefined;
      const isCreateRouter =
        (callee?.type === "Identifier" &&
          (callee.name === "createRouter" || callee.name === "defineRoutes")) ||
        (callee?.type === "MemberExpression" &&
          (callee.property as AstNode | undefined)?.name === "createRouter");
      if (isCreateRouter) {
        const arg0 = (node.arguments as AstNode[] | undefined)?.[0];
        if (arg0?.type === "ObjectExpression") {
          const routesProp = getObjectProp(arg0, "routes");
          const arr = unwrapArrayExpr(routesProp);
          if (arr) {
            inlineCreateRouterArrays.push(arr);
          }
        }
      }
    }
  });

  const parsed: ParsedRouterModule = {
    absPath,
    imports,
    lazyVars,
    namedArrays,
    defaultArray,
    inlineCreateRouterArrays,
    stringConsts,
  };
  cache.set(absPath, parsed);
  return parsed;
}

function isLayoutLikePath(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  return /(?:^|\/)(?:layouts?|layout\/index|blank-layout|empty-layout|router-view|parent-view)\.(?:vue|tsx|ts|js)$/.test(
    lower,
  ) || /(?:^|\/)layouts?\/index\.vue$/.test(lower);
}

function extractPermissions(metaNode: AstNode | null, consts: ReadonlyMap<string, string>): string[] | undefined {
  if (!metaNode || metaNode.type !== "ObjectExpression") return undefined;
  const perms = new Set<string>();
  for (const key of ["roles", "permissions", "auth", "permission"]) {
    const val = getObjectProp(metaNode, key);
    if (!val) continue;
    if (val.type === "ArrayExpression" && Array.isArray(val.elements)) {
      for (const el of val.elements as AstNode[]) {
        const s = evalStaticString(el, consts);
        if (s) perms.add(s);
      }
    } else {
      const s = evalStaticString(val, consts);
      if (s) perms.add(s);
    }
  }
  return perms.size > 0 ? Array.from(perms) : undefined;
}

function extractTitleFromMeta(
  metaNode: AstNode | null,
  consts: ReadonlyMap<string, string>,
  i18nDict: I18nDictionary,
): { title?: string; fromI18n: boolean } {
  if (!metaNode || metaNode.type !== "ObjectExpression") return { fromI18n: false };
  const titleNode = getObjectProp(metaNode, "title");
  if (!titleNode) return { fromI18n: false };

  // Handle t("key") or $t("key") or i18n.global.t("key")
  if (titleNode.type === "CallExpression") {
    const arg0 = (titleNode.arguments as AstNode[] | undefined)?.[0];
    const key = evalStaticString(arg0, consts);
    if (key) {
      const resolved = resolveI18nKey(key, i18nDict);
      return { title: resolved ?? key, fromI18n: Boolean(resolved) };
    }
  }

  const raw = evalStaticString(titleNode, consts)?.trim();
  if (!raw) return { fromI18n: false };

  if (!hasChinese(raw)) {
    const resolved = resolveI18nKey(raw, i18nDict);
    if (resolved) {
      return { title: resolved, fromI18n: true };
    }
  }
  return { title: raw, fromI18n: false };
}

function resolveComponentFromNode(
  compNode: AstNode | null,
  mod: ParsedRouterModule,
  resolver: AliasResolver,
  repoDir: string,
): string | null {
  if (!compNode) return null;

  const dynSpec = extractDynamicImportSpecifier(compNode);
  if (dynSpec) {
    const abs = resolver.resolveImport(dynSpec, mod.absPath);
    return abs ? normalizeRelPath(repoDir, abs) : dynSpec;
  }

  if (compNode.type === "Identifier" && typeof compNode.name === "string") {
    const lazySpec = mod.lazyVars.get(compNode.name);
    if (lazySpec) {
      const abs = resolver.resolveImport(lazySpec, mod.absPath);
      return abs ? normalizeRelPath(repoDir, abs) : lazySpec;
    }
    const imp = mod.imports.get(compNode.name);
    if (imp) {
      const abs = resolver.resolveImport(imp.source, mod.absPath);
      return abs ? normalizeRelPath(repoDir, abs) : imp.source;
    }
  }

  return null;
}

function looksLikeRouteArray(arrNode: AstNode): boolean {
  const elements = arrNode.elements;
  if (!Array.isArray(elements) || elements.length === 0) return false;
  for (const el of elements as AstNode[]) {
    if (!el) continue;
    if (el.type === "ObjectExpression" && getObjectProp(el, "path")) {
      return true;
    }
    if (el.type === "SpreadElement") {
      return true;
    }
  }
  return false;
}

export function findRouterFiles(appDir: string): string[] {
  const found = new Set<string>();
  const routerDirs = [path.join(appDir, "src", "router"), path.join(appDir, "router")];
  for (const rDir of routerDirs) {
    if (fs.existsSync(rDir) && fs.statSync(rDir).isDirectory()) {
      for (const f of walkFiles(rDir, { extensions: ROUTER_EXTS, maxDepth: 4 })) {
        found.add(f);
      }
    }
  }
  for (const single of [
    path.join(appDir, "src", "router.ts"),
    path.join(appDir, "src", "router.js"),
    path.join(appDir, "router.ts"),
    path.join(appDir, "router.js"),
  ]) {
    if (fs.existsSync(single)) found.add(single);
  }
  return Array.from(found).sort();
}

export function extractVueRouterPages(params: {
  repoName: string;
  repoDir: string;
  appName: string;
  appDir: string;
  source: PageSource;
  i18nDict: I18nDictionary;
}): PageEntry[] {
  const { repoName, repoDir, appName, appDir, source, i18nDict } = params;
  const routerFiles = findRouterFiles(appDir);
  if (routerFiles.length === 0) return [];

  const resolver = createAliasResolver(repoDir, appDir);
  const modCache = new Map<string, ParsedRouterModule | null>();
  const pagesById = new Map<string, PageEntry>();

  const walkRouteArray = (
    arrNode: AstNode,
    mod: ParsedRouterModule,
    parentPath: string,
    breadcrumbs: string[],
    visitedArrays: Set<AstNode>,
  ): void => {
    if (visitedArrays.has(arrNode)) return;
    visitedArrays.add(arrNode);

    const elements = arrNode.elements;
    if (!Array.isArray(elements)) return;

    for (const el of elements as AstNode[]) {
      if (!el) continue;

      if (el.type === "SpreadElement") {
        const arg = el.argument as AstNode | undefined;
        if (arg?.type === "Identifier" && typeof arg.name === "string") {
          const localArr = mod.namedArrays.get(arg.name);
          if (localArr) {
            walkRouteArray(localArr, mod, parentPath, breadcrumbs, visitedArrays);
            continue;
          }
          const imp = mod.imports.get(arg.name);
          if (imp) {
            const targetAbs = resolver.resolveImport(imp.source, mod.absPath);
            if (targetAbs) {
              const targetMod = parseRouterModule(targetAbs, modCache);
              if (targetMod) {
                const targetArr =
                  imp.importedName === "default"
                    ? targetMod.defaultArray
                    : targetMod.namedArrays.get(imp.importedName) ?? targetMod.defaultArray;
                if (targetArr) {
                  walkRouteArray(targetArr, targetMod, parentPath, breadcrumbs, visitedArrays);
                }
              }
            }
          }
        }
        continue;
      }

      if (el.type !== "ObjectExpression") continue;

      const pathNode = getObjectProp(el, "path");
      const rawPath = evalStaticString(pathNode, mod.stringConsts);
      if (rawPath === null) continue;

      const fullPath = joinRoutePath(parentPath, rawPath);
      const nameVal = evalStaticString(getObjectProp(el, "name"), mod.stringConsts) ?? undefined;
      const metaNode = getObjectProp(el, "meta");
      const { title } = extractTitleFromMeta(metaNode, mod.stringConsts, i18nDict);
      const permissions = extractPermissions(metaNode, mod.stringConsts);
      const hasRedirect = Boolean(getObjectProp(el, "redirect"));
      const compRel = resolveComponentFromNode(getObjectProp(el, "component"), mod, resolver, repoDir);
      const childrenNode = unwrapArrayExpr(getObjectProp(el, "children"));
      const hasChildren = Boolean(
        childrenNode && Array.isArray(childrenNode.elements) && childrenNode.elements.length > 0,
      );

      const nextBreadcrumbs =
        title && breadcrumbs[breadcrumbs.length - 1] !== title
          ? [...breadcrumbs, title]
          : breadcrumbs;

      const isPureContainer =
        hasChildren && (!compRel || isLayoutLikePath(compRel) || hasRedirect);

      if (compRel && !isPureContainer && !isLayoutLikePath(compRel)) {
        const id = `${repoName}:${appName}:${fullPath}`;
        const titles = title ? [title] : [];
        const confidence = title ? 1 : 0.7;
        const entry: PageEntry = {
          id,
          repo: repoName,
          app: appName,
          fullPath,
          ...(nameVal ? { name: nameVal } : {}),
          titles,
          breadcrumbs: nextBreadcrumbs,
          component: compRel,
          childComponents: [],
          apis: [],
          ...(permissions ? { permissions } : {}),
          source,
          confidence,
        };

        const existing = pagesById.get(id);
        if (!existing || entry.confidence > existing.confidence || entry.titles.length > existing.titles.length) {
          pagesById.set(id, entry);
        }
      }

      if (childrenNode) {
        walkRouteArray(childrenNode, mod, fullPath, nextBreadcrumbs, visitedArrays);
      }
    }
  };

  // Prefer entry router files (index.ts/js, router.ts/js) first so spread modules get parent prefixes
  const sortedFiles = [...routerFiles].sort((a, b) => {
    const aEntry = /(?:^|\/)(?:index|router)\.(?:ts|js|mts|mjs)$/.test(a) ? 0 : 1;
    const bEntry = /(?:^|\/)(?:index|router)\.(?:ts|js|mts|mjs)$/.test(b) ? 0 : 1;
    return aEntry - bEntry || a.localeCompare(b);
  });

  // Track which files were already walked via entry spreads
  const entryModFiles = sortedFiles.filter((f) =>
    /(?:^|\/)(?:index|router)\.(?:ts|js|mts|mjs)$/.test(f),
  );
  const filesToInspect = entryModFiles.length > 0 ? entryModFiles : sortedFiles;

  for (const routerFile of filesToInspect) {
    const mod = parseRouterModule(routerFile, modCache);
    if (!mod) continue;

    const visited = new Set<AstNode>();
    for (const arr of mod.inlineCreateRouterArrays) {
      if (looksLikeRouteArray(arr)) {
        walkRouteArray(arr, mod, "", [], visited);
      }
    }
    for (const [varName, arr] of mod.namedArrays) {
      if (/route/i.test(varName) && looksLikeRouteArray(arr)) {
        walkRouteArray(arr, mod, "", [], visited);
      }
    }
    if (mod.defaultArray && looksLikeRouteArray(mod.defaultArray)) {
      walkRouteArray(mod.defaultArray, mod, "", [], visited);
    }
  }

  // If entry router didn't yield routes (e.g. routes live only in sub-modules loaded dynamically),
  // scan remaining router files as fallback with lower confidence.
  if (pagesById.size === 0 && filesToInspect.length < sortedFiles.length) {
    for (const routerFile of sortedFiles) {
      if (filesToInspect.includes(routerFile)) continue;
      const mod = parseRouterModule(routerFile, modCache);
      if (!mod) continue;
      const visited = new Set<AstNode>();
      for (const arr of [...mod.inlineCreateRouterArrays, ...mod.namedArrays.values()]) {
        if (looksLikeRouteArray(arr)) {
          walkRouteArray(arr, mod, "", [], visited);
        }
      }
      if (mod.defaultArray && looksLikeRouteArray(mod.defaultArray)) {
        walkRouteArray(mod.defaultArray, mod, "", [], visited);
      }
    }
  }

  return Array.from(pagesById.values()).sort((a, b) => a.fullPath.localeCompare(b.fullPath));
}
