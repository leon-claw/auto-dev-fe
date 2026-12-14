import fs from "node:fs";
import path from "node:path";
import {
  type ApiEndpointEntry,
  type ApiIndex,
  type ApiSpecMeta,
  type PageEntry,
  type SwaggerRef,
} from "../schemas.js";
import {
  type AstNode,
  collectStringConstants,
  evalStaticString,
  getObjectProp,
  parseScriptAst,
  walkAst,
} from "../utils/ast.js";
import { normalizeRelPath, walkFiles } from "../utils/files.js";
import { hasChinese } from "../utils/tokenizer.js";
import { type PageDependencyGraph } from "./components.js";

const API_FILE_EXTS = new Set([".ts", ".js", ".mts", ".mjs"]);
const HTTP_HELPER_METHODS: Record<string, string | undefined> = {
  get: "GET",
  post: "POST",
  put: "PUT",
  delete: "DELETE",
  del: "DELETE",
  patch: "PATCH",
  head: "HEAD",
  request: undefined,
  axios: undefined,
  service: undefined,
  http: undefined,
  fetch: undefined,
  $fetch: undefined,
  useFetch: undefined,
  downloadFile: "GET",
  download: "GET",
  uploadFile: "POST",
  upload: "POST",
};

const HTTP_METHODS_SET = new Set(["get", "post", "put", "delete", "patch", "head", "options"]);

interface ParsedSwaggerOperation {
  specFile: string;
  specPath: string;
  normalizedSpecPath: string;
  method: string;
  title?: string;
  tags: string[];
  summary?: string;
  description?: string;
}

interface ParsedSwaggerSpec {
  meta: ApiSpecMeta;
  operations: ParsedSwaggerOperation[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function normalizeApiPath(rawUrl: string): string {
  let clean = rawUrl.trim();
  if (!clean) return "";
  // Strip protocol + origin if full URL
  clean = clean.replace(/^https?:\/\/[^/]+/i, "");
  // Strip query string and hash
  clean = clean.split(/[?#]/)[0] ?? clean;
  // Normalize parameter placeholders (:id, {id}, ${id}) to {param}
  clean = clean.replace(/\$\{[^}]+\}/g, "{param}");
  clean = clean.replace(/\{[^}]+\}/g, "{param}");
  clean = clean.replace(/:([a-zA-Z0-9_]+)/g, "{param}");
  clean = clean.replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  if (!clean.startsWith("/")) {
    clean = `/${clean}`;
  }
  return clean;
}

function splitSegments(normalizedPath: string): string[] {
  return normalizedPath.split("/").filter(Boolean);
}

function matchPathToSwagger(
  frontendNormPath: string,
  swaggerNormPath: string,
): "exact" | "suffix" | null {
  const fSegs = splitSegments(frontendNormPath);
  const sSegs = splitSegments(swaggerNormPath);
  if (fSegs.length === 0 || sSegs.length === 0) return null;

  if (fSegs.length === sSegs.length) {
    const allEqual = fSegs.every((seg, i) => seg.toLowerCase() === sSegs[i]!.toLowerCase());
    return allEqual ? "exact" : null;
  }

  if (fSegs.length > sSegs.length) {
    // Require at least 2 segments OR a non-trivial single segment to avoid false matches
    if (sSegs.length < 2 && (sSegs[0]?.length ?? 0) < 6) return null;
    const offset = fSegs.length - sSegs.length;
    const suffixEqual = sSegs.every(
      (seg, i) => seg.toLowerCase() === fSegs[offset + i]!.toLowerCase(),
    );
    return suffixEqual ? "suffix" : null;
  }

  return null;
}

function cleanCommentText(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\*\s?/, "").replace(/^\s*\/\/\s?/, "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function extractLeadingComment(node: AstNode): string | undefined {
  const comments = node.leadingComments;
  if (!Array.isArray(comments) || comments.length === 0) return undefined;
  const parts = comments
    .map((c) => cleanCommentText(c.value))
    .filter(Boolean);
  if (parts.length === 0) return undefined;
  return parts.join("；");
}

function extractFileHeaderInfo(source: string): {
  sourceComment?: string;
  swaggerUrl?: string;
} {
  const headLines = source.split(/\r?\n/).slice(0, 15);
  const commentLines: string[] = [];
  for (const line of headLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) {
      commentLines.push(trimmed);
    } else if (trimmed.startsWith("import ")) {
      break;
    }
  }
  if (commentLines.length === 0) return {};

  const joined = cleanCommentText(commentLines.join("\n"));
  const urlMatch = /https?:\/\/[^\s"'<>）)]+(?:swagger|openapi|doc\.json)[^\s"'<>）)]*/i.exec(
    joined,
  );
  const hasSwaggerHint = /swagger|openapi|接口定义来源|接口文档/i.test(joined);
  if (!hasSwaggerHint && !urlMatch) {
    return {};
  }
  return {
    sourceComment: joined.slice(0, 300),
    ...(urlMatch?.[0] ? { swaggerUrl: urlMatch[0] } : {}),
  };
}

function inferAppNameForFile(relFile: string, pages: readonly PageEntry[]): string {
  // Prefer matching an app prefix from extracted pages
  for (const page of pages) {
    if (page.app === "main") continue;
    const compParts = page.component.split("/");
    const appIdx = compParts.indexOf(page.app);
    if (appIdx >= 0) {
      const prefix = `${compParts.slice(0, appIdx + 1).join("/")}/`;
      if (relFile.startsWith(prefix)) {
        return page.app;
      }
    }
  }
  return "main";
}

function extractRequestCallFromNode(
  bodyNode: AstNode,
  constMap: ReadonlyMap<string, string>,
): { method?: string; rawUrl: string } | null {
  let found: { method?: string; rawUrl: string } | null = null;

  walkAst(bodyNode, (node) => {
    if (found) return false;
    if (node.type !== "CallExpression") return undefined;

    const callee = node.callee as AstNode | undefined;
    const args = (node.arguments as AstNode[] | undefined) ?? [];
    if (!callee || args.length === 0) return undefined;

    let helperName: string | null = null;
    if (callee.type === "Identifier" && typeof callee.name === "string") {
      helperName = callee.name;
    } else if (callee.type === "MemberExpression") {
      const prop = callee.property as AstNode | undefined;
      if (prop?.type === "Identifier" && typeof prop.name === "string") {
        helperName = prop.name;
      }
    }

    if (!helperName) return undefined;
    const lowerHelper = helperName.toLowerCase();
    const isKnownHelper =
      helperName in HTTP_HELPER_METHODS ||
      lowerHelper in HTTP_HELPER_METHODS ||
      /^(?:request|fetch|http|api|download|upload)/i.test(helperName);

    if (!isKnownHelper) return undefined;

    const arg0 = args[0];
    // Pattern 1: get("url/path", params) or request("url/path", ...)
    const directUrl = evalStaticString(arg0, constMap);
    if (directUrl && (directUrl.includes("/") || /^https?:\/\//i.test(directUrl))) {
      found = {
        method: HTTP_HELPER_METHODS[helperName] ?? HTTP_HELPER_METHODS[lowerHelper],
        rawUrl: directUrl,
      };
      return false;
    }

    // Pattern 2: request({ url: "...", method: "post" })
    if (arg0?.type === "ObjectExpression") {
      const urlVal = evalStaticString(getObjectProp(arg0, "url"), constMap);
      if (urlVal && (urlVal.includes("/") || /^https?:\/\//i.test(urlVal))) {
        const methodVal = evalStaticString(getObjectProp(arg0, "method"), constMap);
        found = {
          method: methodVal ? methodVal.toUpperCase() : HTTP_HELPER_METHODS[lowerHelper],
          rawUrl: urlVal,
        };
        return false;
      }
    }

    return undefined;
  });

  return found;
}

function collectReferencedTypeDocs(
  fnNode: AstNode,
  typeDocMap: ReadonlyMap<string, string>,
): string[] {
  const docs: string[] = [];
  const seen = new Set<string>();

  walkAst(fnNode, (node) => {
    if (node.type === "TSTypeReference") {
      const typeName = node.typeName as AstNode | undefined;
      if (typeName?.type === "Identifier" && typeof typeName.name === "string") {
        const doc = typeDocMap.get(typeName.name);
        if (doc && !seen.has(doc)) {
          seen.add(doc);
          docs.push(doc);
        }
      }
    }
  });

  return docs;
}

function scanSwaggerSpecs(repoDir: string): ParsedSwaggerSpec[] {
  const jsonFiles = walkFiles(repoDir, { extensions: new Set([".json"]) });
  const specs: ParsedSwaggerSpec[] = [];

  for (const absFile of jsonFiles) {
    const base = path.basename(absFile).toLowerCase();
    if (!base.includes("swagger") && !base.includes("openapi")) {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(absFile, "utf8"));
    } catch {
      continue;
    }
    if (!isRecord(parsed) || !isRecord(parsed.paths)) {
      continue;
    }

    let format: "swagger2" | "openapi3" | null = null;
    if (parsed.swagger === "2.0") {
      format = "swagger2";
    } else if (typeof parsed.openapi === "string" && parsed.openapi.startsWith("3.")) {
      format = "openapi3";
    }
    if (!format) continue;

    const relFile = normalizeRelPath(repoDir, absFile);
    const info = isRecord(parsed.info) ? parsed.info : {};
    const title = typeof info.title === "string" && info.title.trim() ? info.title.trim() : undefined;
    const version =
      typeof info.version === "string" && info.version.trim() ? info.version.trim() : undefined;
    const basePath =
      typeof parsed.basePath === "string" && parsed.basePath.trim()
        ? parsed.basePath.trim()
        : undefined;

    const operations: ParsedSwaggerOperation[] = [];
    const pathEntries = Object.entries(parsed.paths);

    for (const [specPath, pathItem] of pathEntries) {
      if (!isRecord(pathItem)) continue;
      const fullSpecPath = basePath && basePath !== "/"
        ? `${basePath.replace(/\/+$/, "")}/${specPath.replace(/^\/+/, "")}`
        : specPath;
      const normalizedSpecPath = normalizeApiPath(fullSpecPath);

      for (const [methodKey, opVal] of Object.entries(pathItem)) {
        const lowerMethod = methodKey.toLowerCase();
        if (!HTTP_METHODS_SET.has(lowerMethod) || !isRecord(opVal)) continue;

        const tags = Array.isArray(opVal.tags)
          ? opVal.tags.filter((t): t is string => typeof t === "string" && Boolean(t.trim()))
          : [];
        const summary =
          typeof opVal.summary === "string" && opVal.summary.trim()
            ? opVal.summary.trim()
            : undefined;
        const description =
          typeof opVal.description === "string" && opVal.description.trim()
            ? opVal.description.trim()
            : undefined;

        operations.push({
          specFile: relFile,
          specPath,
          normalizedSpecPath,
          method: lowerMethod.toUpperCase(),
          ...(title ? { title } : {}),
          tags,
          ...(summary ? { summary } : {}),
          ...(description ? { description } : {}),
        });
      }
    }

    specs.push({
      meta: {
        file: relFile,
        format,
        ...(title ? { title } : {}),
        ...(version ? { version } : {}),
        ...(basePath ? { basePath } : {}),
        totalPaths: pathEntries.length,
        linkedPaths: 0,
      },
      operations,
    });
  }

  return specs;
}

function isCandidateApiFile(relFile: string): boolean {
  if (/\.d\.ts$|\.(?:test|spec)\.[tj]sx?$/i.test(relFile)) return false;
  return /(?:^|\/)(?:api|apis|services?)\//i.test(relFile);
}

export function extractRepoApis(params: {
  repoName: string;
  repoDir: string;
  pages: PageEntry[];
  graph: PageDependencyGraph;
}): ApiIndex {
  const { repoName, repoDir, pages, graph } = params;
  const specs = scanSwaggerSpecs(repoDir);
  const allCodeFiles = walkFiles(repoDir, { extensions: API_FILE_EXTS });

  // Scan all files under **/api/** or **/services/**, plus any files imported by pages with api/service in path
  const candidateAbsFiles = new Set<string>();
  for (const abs of allCodeFiles) {
    const rel = normalizeRelPath(repoDir, abs);
    if (isCandidateApiFile(rel)) {
      candidateAbsFiles.add(abs);
    }
  }

  const endpoints: ApiEndpointEntry[] = [];
  const linkedSpecOps = new Map<string, Set<string>>();

  for (const absFile of Array.from(candidateAbsFiles).sort()) {
    const relFile = normalizeRelPath(repoDir, absFile);
    let source: string;
    try {
      source = fs.readFileSync(absFile, "utf8");
    } catch {
      continue;
    }

    const ast = parseScriptAst(source, relFile.endsWith(".ts") || relFile.endsWith(".mts"));
    if (!ast) continue;

    const constMap = collectStringConstants(ast);
    const headerInfo = extractFileHeaderInfo(source);
    const appName = inferAppNameForFile(relFile, pages);
    const pageIds = Array.from(graph.fileToPageIds.get(relFile) ?? []).sort();

    // Attach sourceUrl from header comment to sibling swagger spec if present
    if (headerInfo.swaggerUrl) {
      const fileDir = path.posix.dirname(relFile);
      for (const spec of specs) {
        if (path.posix.dirname(spec.meta.file) === fileDir && !spec.meta.sourceUrl) {
          spec.meta.sourceUrl = headerInfo.swaggerUrl;
        }
      }
    }

    // Collect type/interface JSDoc summaries in the same file
    const typeDocMap = new Map<string, string>();
    const body = (ast.program as AstNode | undefined)?.body;
    if (Array.isArray(body)) {
      for (const stmt of body as AstNode[]) {
        const target =
          stmt.type === "ExportNamedDeclaration" ? (stmt.declaration as AstNode | undefined) : stmt;
        if (!target) continue;
        if (target.type === "TSInterfaceDeclaration" || target.type === "TSTypeAliasDeclaration") {
          const name = (target.id as AstNode | undefined)?.name;
          if (typeof name !== "string") continue;
          const parts: string[] = [];
          const topComment = extractLeadingComment(stmt) ?? extractLeadingComment(target);
          if (topComment && hasChinese(topComment)) parts.push(topComment);

          // Also collect Chinese JSDoc on interface fields (compact, cap to keep concise)
          const bodyMembers = (target.body as AstNode | undefined)?.body;
          if (Array.isArray(bodyMembers)) {
            for (const member of (bodyMembers as AstNode[]).slice(0, 20)) {
              const memberComment = extractLeadingComment(member);
              if (memberComment && hasChinese(memberComment)) {
                parts.push(memberComment);
              }
            }
          }
          if (parts.length > 0) {
            typeDocMap.set(name, parts.slice(0, 8).join("；").slice(0, 400));
          }
        }
      }
    }

    const processExportedFn = (
      exportName: string,
      fnNode: AstNode,
      outerStmt: AstNode,
    ): void => {
      const req = extractRequestCallFromNode(fnNode, constMap);
      if (!req) return;

      const normalizedPath = normalizeApiPath(req.rawUrl);
      if (!normalizedPath || normalizedPath === "/") return;

      const fnComment = extractLeadingComment(outerStmt) ?? extractLeadingComment(fnNode);
      const refTypeDocs = collectReferencedTypeDocs(fnNode, typeDocMap);
      const docParts = [fnComment, ...refTypeDocs].filter((s): s is string => Boolean(s));
      const docComment = docParts.length > 0 ? docParts.join("；").slice(0, 500) : undefined;

      // Match against optional Swagger specs ordered by directory proximity
      let swaggerRef: SwaggerRef | undefined;
      if (specs.length > 0) {
        const apiDir = path.posix.dirname(relFile);
        const appPrefix = appName !== "main" ? relFile.split("/").slice(0, 3).join("/") : "";

        const rankedSpecs = [...specs].sort((a, b) => {
          const scoreSpec = (s: ParsedSwaggerSpec): number => {
            const sDir = path.posix.dirname(s.meta.file);
            if (sDir === apiDir) return 0;
            if (apiDir.startsWith(`${sDir}/`) || sDir.startsWith(`${apiDir}/`)) return 1;
            if (appPrefix && s.meta.file.startsWith(appPrefix)) return 2;
            return 3;
          };
          return scoreSpec(a) - scoreSpec(b);
        });

        let bestMatch: {
          op: ParsedSwaggerOperation;
          matchType: "exact" | "suffix";
          score: number;
        } | null = null;

        for (let rankIdx = 0; rankIdx < rankedSpecs.length; rankIdx += 1) {
          const spec = rankedSpecs[rankIdx]!;
          const sameDirBonus = path.posix.dirname(spec.meta.file) === apiDir ? 100 : 0;
          const sameAppBonus = appPrefix && spec.meta.file.startsWith(appPrefix) ? 40 : 0;

          for (const op of spec.operations) {
            const matchType = matchPathToSwagger(normalizedPath, op.normalizedSpecPath);
            if (!matchType) continue;
            const methodBonus = req.method && op.method === req.method ? 20 : 0;
            const exactBonus = matchType === "exact" ? 15 : 0;
            const segBonus = splitSegments(op.normalizedSpecPath).length * 2;
            const totalScore = sameDirBonus + sameAppBonus + methodBonus + exactBonus + segBonus - rankIdx;

            if (!bestMatch || totalScore > bestMatch.score) {
              bestMatch = { op, matchType, score: totalScore };
            }
          }
        }

        if (bestMatch) {
          const { op, matchType } = bestMatch;
          swaggerRef = {
            specFile: op.specFile,
            specPath: op.specPath,
            method: op.method,
            matchType,
            ...(op.title ? { title: op.title } : {}),
            ...(op.tags.length > 0 ? { tags: op.tags } : {}),
            ...(op.summary ? { summary: op.summary } : {}),
            ...(op.description ? { description: op.description } : {}),
          };

          let linkedSet = linkedSpecOps.get(op.specFile);
          if (!linkedSet) {
            linkedSet = new Set<string>();
            linkedSpecOps.set(op.specFile, linkedSet);
          }
          linkedSet.add(op.specPath);
        }
      }

      const line = fnNode.loc?.start.line ?? outerStmt.loc?.start.line ?? 1;
      endpoints.push({
        id: `${repoName}:${relFile}:${exportName}`,
        repo: repoName,
        app: appName,
        file: relFile,
        line,
        exportName,
        ...(req.method ? { method: req.method } : {}),
        rawUrl: req.rawUrl,
        normalizedPath,
        ...(docComment ? { docComment } : {}),
        ...(headerInfo.sourceComment ? { sourceComment: headerInfo.sourceComment } : {}),
        pageIds,
        ...(swaggerRef ? { swaggerRef } : {}),
      });
    };

    if (Array.isArray(body)) {
      for (const stmt of body as AstNode[]) {
        if (stmt.type === "ExportNamedDeclaration") {
          const decl = stmt.declaration as AstNode | undefined;
          if (!decl) continue;
          if (decl.type === "FunctionDeclaration") {
            const name = (decl.id as AstNode | undefined)?.name;
            if (typeof name === "string") {
              processExportedFn(name, decl, stmt);
            }
          } else if (decl.type === "VariableDeclaration" && Array.isArray(decl.declarations)) {
            for (const d of decl.declarations as AstNode[]) {
              const name = (d.id as AstNode | undefined)?.name;
              const init = d.init as AstNode | undefined;
              if (
                typeof name === "string" &&
                init &&
                (init.type === "ArrowFunctionExpression" || init.type === "FunctionExpression")
              ) {
                processExportedFn(name, init, stmt);
              }
            }
          }
        }
      }
    }
  }

  // Update linkedPaths count on specs
  for (const spec of specs) {
    spec.meta.linkedPaths = linkedSpecOps.get(spec.meta.file)?.size ?? 0;
  }

  // Attach only frontend-called endpoints back onto PageEntry.apis
  const pageById = new Map(pages.map((p) => [p.id, p]));
  for (const ep of endpoints) {
    for (const pid of ep.pageIds) {
      const page = pageById.get(pid);
      if (page && !page.apis.includes(ep.normalizedPath)) {
        page.apis.push(ep.normalizedPath);
      }
    }
  }
  for (const page of pages) {
    page.apis.sort();
  }

  return {
    endpoints,
    specs: specs.map((s) => s.meta),
  };
}

function resolveJsonPointer(root: Record<string, unknown>, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  const parts = ref.slice(2).split("/");
  let cur: unknown = root;
  for (const p of parts) {
    if (!isRecord(cur)) return undefined;
    cur = cur[p];
  }
  return cur;
}

function expandSchemaShallow(
  schema: unknown,
  root: Record<string, unknown>,
  depth: number,
  seenRefs: Set<string>,
): unknown {
  if (!isRecord(schema)) return schema;

  if (typeof schema.$ref === "string") {
    const refName = schema.$ref;
    if (depth <= 0 || seenRefs.has(refName)) {
      return { $ref: refName };
    }
    const target = resolveJsonPointer(root, refName);
    if (!isRecord(target)) {
      return { $ref: refName };
    }
    const nextSeen = new Set(seenRefs);
    nextSeen.add(refName);
    return {
      $ref: refName,
      ...((expandSchemaShallow(target, root, depth - 1, nextSeen) as Record<string, unknown>) ?? {}),
    };
  }

  const out: Record<string, unknown> = {};
  if (typeof schema.type === "string") out.type = schema.type;
  if (typeof schema.description === "string") out.description = schema.description;
  if (Array.isArray(schema.required)) out.required = schema.required;
  if (Array.isArray(schema.enum)) out.enum = schema.enum;

  if (Array.isArray(schema.allOf)) {
    out.allOf = schema.allOf.map((s) => expandSchemaShallow(s, root, depth, seenRefs));
  }

  if (isRecord(schema.properties)) {
    const props: Record<string, unknown> = {};
    const entries = Object.entries(schema.properties).slice(0, 30);
    for (const [k, v] of entries) {
      props[k] = expandSchemaShallow(v, root, depth - 1, seenRefs);
    }
    out.properties = props;
  }

  if (schema.items !== undefined) {
    out.items = expandSchemaShallow(schema.items, root, depth - 1, seenRefs);
  }

  return out;
}

export interface ExpandedSwaggerOperation {
  specFile: string;
  specPath: string;
  method: string;
  title?: string;
  tags?: string[];
  summary?: string;
  description?: string;
  parameters?: Array<{
    name?: string;
    in?: string;
    required?: boolean;
    type?: string;
    description?: string;
    schema?: unknown;
  }>;
  requestBody?: unknown;
  response200?: unknown;
}

export function loadExpandedSwaggerOperation(
  repoDir: string,
  specFile: string,
  specPath: string,
  method?: string,
): ExpandedSwaggerOperation | null {
  const absSpec = path.join(repoDir, specFile);
  if (!fs.existsSync(absSpec)) return null;

  let doc: unknown;
  try {
    doc = JSON.parse(fs.readFileSync(absSpec, "utf8"));
  } catch {
    return null;
  }
  if (!isRecord(doc) || !isRecord(doc.paths)) return null;

  const pathItem = doc.paths[specPath];
  if (!isRecord(pathItem)) return null;

  const methodKey = method?.toLowerCase();
  const chosenMethod =
    (methodKey && isRecord(pathItem[methodKey]) ? methodKey : undefined) ??
    Object.keys(pathItem).find((k) => HTTP_METHODS_SET.has(k.toLowerCase()) && isRecord(pathItem[k]));

  if (!chosenMethod) return null;
  const op = pathItem[chosenMethod];
  if (!isRecord(op)) return null;

  const info = isRecord(doc.info) ? doc.info : {};
  const title = typeof info.title === "string" ? info.title : undefined;
  const tags = Array.isArray(op.tags)
    ? op.tags.filter((t): t is string => typeof t === "string")
    : undefined;

  const parameters = Array.isArray(op.parameters)
    ? op.parameters.filter(isRecord).map((p) => ({
        ...(typeof p.name === "string" ? { name: p.name } : {}),
        ...(typeof p.in === "string" ? { in: p.in } : {}),
        ...(typeof p.required === "boolean" ? { required: p.required } : {}),
        ...(typeof p.type === "string" ? { type: p.type } : {}),
        ...(typeof p.description === "string" ? { description: p.description } : {}),
        ...(p.schema ? { schema: expandSchemaShallow(p.schema, doc, 2, new Set()) } : {}),
      }))
    : undefined;

  let requestBody: unknown;
  if (isRecord(op.requestBody) && isRecord(op.requestBody.content)) {
    const jsonContent = op.requestBody.content["application/json"];
    if (isRecord(jsonContent) && jsonContent.schema) {
      requestBody = expandSchemaShallow(jsonContent.schema, doc, 2, new Set());
    }
  }

  let response200: unknown;
  if (isRecord(op.responses)) {
    const r200 = op.responses["200"] ?? op.responses["default"];
    if (isRecord(r200)) {
      if (r200.schema) {
        response200 = expandSchemaShallow(r200.schema, doc, 2, new Set());
      } else if (isRecord(r200.content) && isRecord(r200.content["application/json"])) {
        const jsonResp = r200.content["application/json"] as Record<string, unknown>;
        if (jsonResp.schema) {
          response200 = expandSchemaShallow(jsonResp.schema, doc, 2, new Set());
        }
      }
    }
  }

  return {
    specFile,
    specPath,
    method: chosenMethod.toUpperCase(),
    ...(title ? { title } : {}),
    ...(tags && tags.length > 0 ? { tags } : {}),
    ...(typeof op.summary === "string" ? { summary: op.summary } : {}),
    ...(typeof op.description === "string" ? { description: op.description } : {}),
    ...(parameters && parameters.length > 0 ? { parameters } : {}),
    ...(requestBody !== undefined ? { requestBody } : {}),
    ...(response200 !== undefined ? { response200 } : {}),
  };
}

export function listUnlinkedSwaggerOperations(
  repoDir: string,
  apiIndex: ApiIndex,
): Array<{
  specFile: string;
  specPath: string;
  method: string;
  title?: string;
  tags: string[];
  summary?: string;
  description?: string;
}> {
  const linkedKeys = new Set<string>();
  for (const ep of apiIndex.endpoints) {
    if (ep.swaggerRef) {
      linkedKeys.add(`${ep.swaggerRef.specFile}::${ep.swaggerRef.specPath}`);
    }
  }

  const results: Array<{
    specFile: string;
    specPath: string;
    method: string;
    title?: string;
    tags: string[];
    summary?: string;
    description?: string;
  }> = [];

  for (const spec of scanSwaggerSpecs(repoDir)) {
    for (const op of spec.operations) {
      if (linkedKeys.has(`${op.specFile}::${op.specPath}`)) continue;
      results.push({
        specFile: op.specFile,
        specPath: op.specPath,
        method: op.method,
        ...(op.title ? { title: op.title } : {}),
        tags: op.tags,
        ...(op.summary ? { summary: op.summary } : {}),
        ...(op.description ? { description: op.description } : {}),
      });
    }
  }

  return results;
}
