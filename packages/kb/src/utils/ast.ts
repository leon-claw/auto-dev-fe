import fs from "node:fs";
import path from "node:path";
import { parse as babelParse } from "@babel/parser";
import { parse as parseSfc } from "@vue/compiler-sfc";

export interface AstNode {
  type: string;
  loc?: { start: { line: number; column: number }; end: { line: number; column: number } } | null;
  leadingComments?: Array<{ type: string; value: string; loc?: { start: { line: number } } }> | null;
  trailingComments?: Array<{ type: string; value: string; loc?: { start: { line: number } } }> | null;
  [key: string]: unknown;
}

export function parseScriptAst(code: string, isTs = true): AstNode | null {
  try {
    return babelParse(code, {
      sourceType: "unambiguous",
      errorRecovery: true,
      plugins: [
        ...(isTs ? (["typescript"] as const) : []),
        "jsx",
        "decorators-legacy",
        "classProperties",
        "dynamicImport",
        "optionalChaining",
        "nullishCoalescingOperator",
        "topLevelAwait",
        "importAttributes",
      ],
    }) as unknown as AstNode;
  } catch {
    return null;
  }
}

export function parseVueFile(source: string, filename: string): {
  templateContent: string;
  templateStartLine: number;
  scriptBlocks: Array<{ content: string; startLine: number; isTs: boolean }>;
} {
  try {
    const { descriptor } = parseSfc(source, { filename, ignoreEmpty: false });
    const scriptBlocks: Array<{ content: string; startLine: number; isTs: boolean }> = [];
    if (descriptor.script?.content) {
      scriptBlocks.push({
        content: descriptor.script.content,
        startLine: descriptor.script.loc.start.line,
        isTs: (descriptor.script.lang ?? "").toLowerCase().includes("ts"),
      });
    }
    if (descriptor.scriptSetup?.content) {
      scriptBlocks.push({
        content: descriptor.scriptSetup.content,
        startLine: descriptor.scriptSetup.loc.start.line,
        isTs: (descriptor.scriptSetup.lang ?? "").toLowerCase().includes("ts"),
      });
    }
    return {
      templateContent: descriptor.template?.content ?? "",
      templateStartLine: descriptor.template?.loc.start.line ?? 1,
      scriptBlocks,
    };
  } catch {
    return { templateContent: "", templateStartLine: 1, scriptBlocks: [] };
  }
}

export function walkAst(node: unknown, visitor: (n: AstNode) => void | boolean): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) {
      walkAst(item, visitor);
    }
    return;
  }
  const ast = node as AstNode;
  if (typeof ast.type === "string") {
    const keepGoing = visitor(ast);
    if (keepGoing === false) return;
  }
  for (const [key, val] of Object.entries(ast)) {
    if (key === "loc" || key === "leadingComments" || key === "trailingComments" || key === "tokens" || key === "comments") {
      continue;
    }
    if (val && typeof val === "object") {
      walkAst(val, visitor);
    }
  }
}

export function stripJsonComments(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i]!;
    const next = text[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length - 1 && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out.replace(/,\s*([}\]])/g, "$1");
}

export interface PathAliasEntry {
  prefix: string;
  targetAbs: string;
}

export interface AliasResolver {
  resolveImport(specifier: string, fromFileAbs: string): string | null;
}

const RESOLVE_EXTENSIONS = [".vue", ".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs", ".json"];

function tryResolveFileOnDisk(candidateAbs: string): string | null {
  if (fs.existsSync(candidateAbs) && fs.statSync(candidateAbs).isFile()) {
    return candidateAbs;
  }
  for (const ext of RESOLVE_EXTENSIONS) {
    const withExt = `${candidateAbs}${ext}`;
    if (fs.existsSync(withExt) && fs.statSync(withExt).isFile()) {
      return withExt;
    }
  }
  if (fs.existsSync(candidateAbs) && fs.statSync(candidateAbs).isDirectory()) {
    for (const ext of RESOLVE_EXTENSIONS) {
      const idx = path.join(candidateAbs, `index${ext}`);
      if (fs.existsSync(idx) && fs.statSync(idx).isFile()) {
        return idx;
      }
    }
  }
  return null;
}

function readTsconfigAliases(dir: string): PathAliasEntry[] {
  const entries: PathAliasEntry[] = [];
  for (const cfgName of ["tsconfig.app.json", "tsconfig.json", "jsconfig.json"]) {
    const cfgPath = path.join(dir, cfgName);
    if (!fs.existsSync(cfgPath)) continue;
    try {
      const parsed = JSON.parse(stripJsonComments(fs.readFileSync(cfgPath, "utf8"))) as {
        compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
      };
      const baseUrl = path.resolve(dir, parsed.compilerOptions?.baseUrl ?? ".");
      const paths = parsed.compilerOptions?.paths ?? {};
      for (const [pattern, targets] of Object.entries(paths)) {
        const firstTarget = targets?.[0];
        if (!firstTarget) continue;
        const prefix = pattern.endsWith("/*") ? pattern.slice(0, -1) : pattern;
        const cleanTarget = firstTarget.endsWith("/*") ? firstTarget.slice(0, -2) : firstTarget;
        entries.push({
          prefix,
          targetAbs: path.resolve(baseUrl, cleanTarget),
        });
      }
    } catch {
      // ignore invalid tsconfig
    }
  }
  return entries;
}

function readViteAliases(dir: string): PathAliasEntry[] {
  const entries: PathAliasEntry[] = [];
  for (const cfgName of ["vite.config.ts", "vite.config.js", "vite.config.mjs"]) {
    const cfgPath = path.join(dir, cfgName);
    if (!fs.existsSync(cfgPath)) continue;
    try {
      const content = fs.readFileSync(cfgPath, "utf8");
      // Match simple alias entries like `"@": path.resolve(__dirname, "./src")` or `"@modules": resolve(__dirname, "modules")`
      const re =
        /["']([@~][a-zA-Z0-9_-]*)["']\s*:\s*(?:path\.)?resolve\([^,]+,\s*["']([^"']+)["']\)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(content)) !== null) {
        const key = m[1];
        const rel = m[2];
        if (!key || !rel) continue;
        entries.push({
          prefix: key.endsWith("/") ? key : `${key}/`,
          targetAbs: path.resolve(dir, rel),
        });
      }
    } catch {
      // ignore
    }
  }
  return entries;
}

export function createAliasResolver(repoDir: string, appDir: string = repoDir): AliasResolver {
  const rawAliases: PathAliasEntry[] = [
    ...readTsconfigAliases(appDir),
    ...readViteAliases(appDir),
    ...(appDir !== repoDir ? [...readTsconfigAliases(repoDir), ...readViteAliases(repoDir)] : []),
  ];

  // Fallback standard aliases for Vue/Vite/Nuxt projects
  const srcDir = fs.existsSync(path.join(appDir, "src")) ? path.join(appDir, "src") : appDir;
  rawAliases.push({ prefix: "@/", targetAbs: srcDir });
  rawAliases.push({ prefix: "~/", targetAbs: appDir });
  rawAliases.push({ prefix: "@@/", targetAbs: repoDir });

  // Deduplicate keeping first (most specific / app-local) entry, sorted longest prefix first
  const seen = new Set<string>();
  const aliases = rawAliases
    .filter((a) => {
      if (seen.has(a.prefix)) return false;
      seen.add(a.prefix);
      return true;
    })
    .sort((a, b) => b.prefix.length - a.prefix.length);

  return {
    resolveImport(specifier: string, fromFileAbs: string): string | null {
      const clean = specifier.split("?")[0]?.split("#")[0]?.trim() ?? "";
      if (!clean) return null;

      if (clean.startsWith("./") || clean.startsWith("../")) {
        return tryResolveFileOnDisk(path.resolve(path.dirname(fromFileAbs), clean));
      }

      for (const alias of aliases) {
        if (clean.startsWith(alias.prefix)) {
          const rest = clean.slice(alias.prefix.length);
          const resolved = tryResolveFileOnDisk(path.join(alias.targetAbs, rest));
          if (resolved) return resolved;
        }
      }

      return null;
    },
  };
}

export function getObjectProp(objNode: AstNode, propName: string): AstNode | null {
  const props = objNode.properties;
  if (!Array.isArray(props)) return null;
  for (const prop of props) {
    const p = prop as AstNode;
    if (p.type !== "ObjectProperty") continue;
    const key = p.key as AstNode | undefined;
    if (!key) continue;
    if (
      (key.type === "Identifier" && key.name === propName) ||
      (key.type === "StringLiteral" && key.value === propName)
    ) {
      return (p.value as AstNode) ?? null;
    }
  }
  return null;
}

export function evalStaticString(
  node: AstNode | null | undefined,
  constMap: ReadonlyMap<string, string> = new Map(),
): string | null {
  if (!node) return null;
  if (node.type === "StringLiteral" && typeof node.value === "string") {
    return node.value;
  }
  if (node.type === "Identifier" && typeof node.name === "string") {
    return constMap.get(node.name) ?? null;
  }
  if (node.type === "TemplateLiteral") {
    const quasis = node.quasis as AstNode[];
    const expressions = node.expressions as AstNode[];
    let result = "";
    for (let i = 0; i < quasis.length; i += 1) {
      const q = quasis[i];
      const val = (q?.value as { cooked?: string; raw?: string } | undefined)?.cooked ?? "";
      result += val;
      if (i < expressions.length) {
        const exprVal = evalStaticString(expressions[i], constMap);
        result += exprVal ?? ":param";
      }
    }
    return result;
  }
  if (node.type === "BinaryExpression" && node.operator === "+") {
    const left = evalStaticString(node.left as AstNode, constMap);
    const right = evalStaticString(node.right as AstNode, constMap);
    if (left !== null && right !== null) {
      return left + right;
    }
  }
  if (node.type === "TSAsExpression" || node.type === "TSTypeAssertion" || node.type === "ParenthesizedExpression") {
    return evalStaticString(node.expression as AstNode, constMap);
  }
  return null;
}

export function collectStringConstants(ast: AstNode): Map<string, string> {
  const map = new Map<string, string>();
  walkAst(ast, (node) => {
    if (node.type === "VariableDeclarator") {
      const id = node.id as AstNode | undefined;
      const init = node.init as AstNode | undefined;
      if (id?.type === "Identifier" && typeof id.name === "string" && init) {
        const val = evalStaticString(init, map);
        if (val !== null) {
          map.set(id.name, val);
        }
      }
    }
  });
  return map;
}
