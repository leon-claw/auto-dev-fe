import fs from "node:fs";
import path from "node:path";
import { type AstNode, parseScriptAst, stripJsonComments, walkAst } from "../utils/ast.js";
import { normalizeRelPath, walkFiles } from "../utils/files.js";
import { hasChinese } from "../utils/tokenizer.js";

export interface I18nEntry {
  key: string;
  text: string;
  file: string;
  line: number;
}

export interface I18nDictionary {
  byKey: Map<string, I18nEntry>;
  entries: I18nEntry[];
}

const ZH_FILE_RE = /(?:^|[/._-])(zh(?:[-_]?cn|[-_]?hans)?|cn)\.(?:ts|js|json|mjs)$/i;
const I18N_DIR_RE = /(?:^|\/)(?:locales?|i18n|lang|langs|language|languages)\//i;

function isCandidateI18nFile(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  if (ZH_FILE_RE.test(lower)) return true;
  if (I18N_DIR_RE.test(lower) && !/(?:^|[/._-])en(?:[-_]?us|[-_]?gb)?\./i.test(lower)) {
    return true;
  }
  return false;
}

function flattenJsonObject(
  obj: unknown,
  prefix: string,
  fileRel: string,
  out: I18nEntry[],
): void {
  if (typeof obj === "string") {
    const trimmed = obj.trim();
    if (trimmed && hasChinese(trimmed)) {
      out.push({ key: prefix, text: trimmed, file: fileRel, line: 1 });
    }
    return;
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const nextKey = prefix ? `${prefix}.${k}` : k;
    flattenJsonObject(v, nextKey, fileRel, out);
  }
}

function extractObjectLiteralI18n(
  node: AstNode,
  prefix: string,
  fileRel: string,
  out: I18nEntry[],
): void {
  if (node.type !== "ObjectExpression" || !Array.isArray(node.properties)) return;
  for (const prop of node.properties as AstNode[]) {
    if (prop.type !== "ObjectProperty") continue;
    const keyNode = prop.key as AstNode | undefined;
    const valNode = prop.value as AstNode | undefined;
    if (!keyNode || !valNode) continue;

    let keyName: string | null = null;
    if (keyNode.type === "Identifier" && typeof keyNode.name === "string") {
      keyName = keyNode.name;
    } else if (keyNode.type === "StringLiteral" && typeof keyNode.value === "string") {
      keyName = keyNode.value;
    } else if (keyNode.type === "NumericLiteral" && typeof keyNode.value === "number") {
      keyName = String(keyNode.value);
    }
    if (!keyName) continue;

    const fullKey = prefix ? `${prefix}.${keyName}` : keyName;
    if (valNode.type === "StringLiteral" && typeof valNode.value === "string") {
      const trimmed = valNode.value.trim();
      if (trimmed && hasChinese(trimmed)) {
        out.push({
          key: fullKey,
          text: trimmed,
          file: fileRel,
          line: valNode.loc?.start.line ?? 1,
        });
      }
    } else if (valNode.type === "TemplateLiteral" && Array.isArray(valNode.expressions) && valNode.expressions.length === 0) {
      const quasis = valNode.quasis as AstNode[];
      const cooked = ((quasis[0]?.value as { cooked?: string } | undefined)?.cooked ?? "").trim();
      if (cooked && hasChinese(cooked)) {
        out.push({
          key: fullKey,
          text: cooked,
          file: fileRel,
          line: valNode.loc?.start.line ?? 1,
        });
      }
    } else if (valNode.type === "ObjectExpression") {
      extractObjectLiteralI18n(valNode, fullKey, fileRel, out);
    }
  }
}

export function extractI18nDictionary(repoDir: string): I18nDictionary {
  const files = walkFiles(repoDir, {
    extensions: new Set([".ts", ".js", ".json", ".mjs"]),
  });

  const entries: I18nEntry[] = [];
  const byKey = new Map<string, I18nEntry>();

  for (const absFile of files) {
    const rel = normalizeRelPath(repoDir, absFile);
    if (!isCandidateI18nFile(rel)) continue;

    let content: string;
    try {
      content = fs.readFileSync(absFile, "utf8");
    } catch {
      continue;
    }
    if (!hasChinese(content)) continue;

    const baseName = path.basename(rel, path.extname(rel));
    const isNamedModule =
      !ZH_FILE_RE.test(rel.toLowerCase()) && baseName !== "index" && baseName !== "zh";
    const fileEntries: I18nEntry[] = [];

    if (rel.endsWith(".json")) {
      try {
        const parsed = JSON.parse(stripJsonComments(content));
        flattenJsonObject(parsed, "", rel, fileEntries);
      } catch {
        // ignore invalid json
      }
    } else {
      const ast = parseScriptAst(content, rel.endsWith(".ts"));
      if (ast) {
        walkAst(ast, (node) => {
          if (node.type === "ExportDefaultDeclaration") {
            const decl = node.declaration as AstNode | undefined;
            const obj =
              decl?.type === "ObjectExpression"
                ? decl
                : (decl?.type === "TSAsExpression" || decl?.type === "SatisfiesExpression") &&
                    (decl.expression as AstNode | undefined)?.type === "ObjectExpression"
                  ? (decl.expression as AstNode)
                  : null;
            if (obj) {
              extractObjectLiteralI18n(obj, "", rel, fileEntries);
              return false;
            }
          }
          if (node.type === "VariableDeclarator") {
            const id = node.id as AstNode | undefined;
            const init = node.init as AstNode | undefined;
            if (init?.type === "ObjectExpression") {
              const varName = id?.type === "Identifier" && typeof id.name === "string" ? id.name : "";
              // Skip explicit English-only exports like enRouter / enCommon
              if (/^en(?:[A-Z_]|$)/.test(varName)) {
                return false;
              }
              extractObjectLiteralI18n(init, "", rel, fileEntries);
              return false;
            }
          }
          return undefined;
        });
      }
    }

    for (const entry of fileEntries) {
      entries.push(entry);
      if (!byKey.has(entry.key)) {
        byKey.set(entry.key, entry);
      }
      if (isNamedModule) {
        const namespacedKey = `${baseName}.${entry.key}`;
        if (!byKey.has(namespacedKey)) {
          byKey.set(namespacedKey, { ...entry, key: namespacedKey });
        }
      }
    }
  }

  return { byKey, entries };
}

export function resolveI18nKey(raw: string, dict: I18nDictionary): string | undefined {
  const direct = dict.byKey.get(raw);
  if (direct) return direct.text;
  // Also allow matching suffix keys when locale modules are namespaced by filename
  for (const [k, v] of dict.byKey) {
    if (k.endsWith(`.${raw}`)) {
      return v.text;
    }
  }
  return undefined;
}
