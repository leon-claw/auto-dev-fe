import fs from "node:fs";
import { type ApiIndex, type PageEntry, type TermEntry } from "../schemas.js";
import { type AstNode, parseScriptAst, parseVueFile, walkAst } from "../utils/ast.js";
import { normalizeRelPath, walkFiles } from "../utils/files.js";
import { hasChinese } from "../utils/tokenizer.js";
import { type PageDependencyGraph } from "./components.js";
import { type I18nDictionary, resolveI18nKey } from "./i18n.js";

const TEMPLATE_ATTRS = new Set([
  "label",
  "placeholder",
  "title",
  "content",
  "header",
  "text",
  "alt",
  "confirm-button-text",
  "cancel-button-text",
  "active-text",
  "inactive-text",
  "empty-text",
]);

const SOURCE_EXTS = new Set([".vue", ".ts", ".tsx", ".js", ".jsx"]);

function cleanUiText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

function lineNumberAtOffset(text: string, offset: number, baseLine: number): number {
  let line = baseLine;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

function extractTemplateTerms(
  templateContent: string,
  templateStartLine: number,
  relFile: string,
  pageIds: string[],
  i18nDict: I18nDictionary,
  addTerm: (entry: TermEntry) => void,
): void {
  if (!templateContent) return;

  // Strip HTML comments while preserving line count
  const cleaned = templateContent.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));

  // 1. Static attributes with Chinese text (label="...", placeholder="...", title="...", etc.)
  const attrRe = /\b([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]+)"|'([^']+)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(cleaned)) !== null) {
    const attrName = (m[1] ?? "").toLowerCase();
    const attrVal = m[2] ?? m[3] ?? "";
    if (!attrVal) continue;

    // Resolve t('key') / $t('key') inside bound attributes like :label="$t('foo.bar')"
    const tCallRe = /\$?t\(\s*["']([^"']+)["']\s*[,)]/g;
    let tm: RegExpExecArray | null;
    while ((tm = tCallRe.exec(attrVal)) !== null) {
      const key = tm[1];
      if (!key) continue;
      const resolved = resolveI18nKey(key, i18nDict);
      if (resolved) {
        addTerm({
          text: resolved,
          file: relFile,
          line: lineNumberAtOffset(cleaned, m.index, templateStartLine),
          kind: "i18n",
          key,
          pageIds,
        });
      }
    }

    if (TEMPLATE_ATTRS.has(attrName) && hasChinese(attrVal)) {
      const text = cleanUiText(attrVal);
      if (text.length >= 2 && text.length <= 120) {
        addTerm({
          text,
          file: relFile,
          line: lineNumberAtOffset(cleaned, m.index, templateStartLine),
          kind: "template",
          pageIds,
        });
      }
    }
  }

  // 2. Text nodes between tags (> ... <)
  const textNodeRe = />([^<>]+)</g;
  while ((m = textNodeRe.exec(cleaned)) !== null) {
    const raw = m[1] ?? "";
    if (!raw.trim()) continue;

    // Resolve {{ $t('key') }} or {{ t('key') }}
    const tCallRe = /\$?t\(\s*["']([^"']+)["']\s*[,)]/g;
    let tm: RegExpExecArray | null;
    while ((tm = tCallRe.exec(raw)) !== null) {
      const key = tm[1];
      if (!key) continue;
      const resolved = resolveI18nKey(key, i18nDict);
      if (resolved) {
        addTerm({
          text: resolved,
          file: relFile,
          line: lineNumberAtOffset(cleaned, m.index, templateStartLine),
          kind: "i18n",
          key,
          pageIds,
        });
      }
    }

    // Strip mustache expressions before indexing static Chinese UI text
    const staticText = cleanUiText(raw.replace(/\{\{[\s\S]*?\}\}/g, " "));
    if (staticText.length >= 2 && staticText.length <= 120 && hasChinese(staticText)) {
      addTerm({
        text: staticText,
        file: relFile,
        line: lineNumberAtOffset(cleaned, m.index, templateStartLine),
        kind: "template",
        pageIds,
      });
    }
  }
}

function extractScriptTerms(
  code: string,
  startLineOffset: number,
  isTs: boolean,
  relFile: string,
  pageIds: string[],
  i18nDict: I18nDictionary,
  addTerm: (entry: TermEntry) => void,
): void {
  const ast = parseScriptAst(code, isTs);
  if (!ast) return;

  walkAst(ast, (node) => {
    // Capture t('key') references inside script
    if (node.type === "CallExpression") {
      const callee = node.callee as AstNode | undefined;
      const isTCall =
        (callee?.type === "Identifier" && (callee.name === "t" || callee.name === "$t")) ||
        (callee?.type === "MemberExpression" &&
          (callee.property as AstNode | undefined)?.name === "t");
      if (isTCall) {
        const arg0 = (node.arguments as AstNode[] | undefined)?.[0];
        if (arg0?.type === "StringLiteral" && typeof arg0.value === "string") {
          const resolved = resolveI18nKey(arg0.value, i18nDict);
          if (resolved) {
            addTerm({
              text: resolved,
              file: relFile,
              line: (arg0.loc?.start.line ?? 1) + startLineOffset - 1,
              kind: "i18n",
              key: arg0.value,
              pageIds,
            });
          }
        }
      }
    }

    if (node.type === "StringLiteral" && typeof node.value === "string") {
      const text = cleanUiText(node.value);
      if (text.length >= 2 && text.length <= 120 && hasChinese(text)) {
        addTerm({
          text,
          file: relFile,
          line: (node.loc?.start.line ?? 1) + startLineOffset - 1,
          kind: "script",
          pageIds,
        });
      }
    }
  });
}

export function extractRepoTerms(params: {
  repoDir: string;
  pages: readonly PageEntry[];
  apiIndex: ApiIndex;
  i18nDict: I18nDictionary;
  graph: PageDependencyGraph;
}): TermEntry[] {
  const { repoDir, pages, apiIndex, i18nDict, graph } = params;
  const terms: TermEntry[] = [];
  const dedup = new Set<string>();

  const addTerm = (entry: TermEntry): void => {
    const cleanText = cleanUiText(entry.text);
    if (!cleanText || !hasChinese(cleanText)) return;
    const key = `${entry.kind}|${entry.file}|${entry.line}|${cleanText}`;
    if (dedup.has(key)) return;
    dedup.add(key);
    terms.push({
      ...entry,
      text: cleanText,
      pageIds: Array.from(new Set(entry.pageIds)).sort(),
    });
  };

  // 1. Route titles & breadcrumbs (kind: "route")
  for (const page of pages) {
    const allRouteTitles = new Set([...page.titles, ...page.breadcrumbs]);
    for (const title of allRouteTitles) {
      if (hasChinese(title)) {
        addTerm({
          text: title,
          file: page.component,
          line: 1,
          kind: "route",
          pageIds: [page.id],
        });
      }
    }
  }

  // 2. i18n locale file definitions (kind: "i18n")
  const localeFiles = new Set<string>();
  for (const item of i18nDict.entries) {
    localeFiles.add(item.file);
    addTerm({
      text: item.text,
      file: item.file,
      line: item.line,
      kind: "i18n",
      key: item.key,
      pageIds: Array.from(graph.fileToPageIds.get(item.file) ?? []),
    });
  }

  // 3. Linked API JSDoc + linked Swagger summary/tags (kind: "api-doc")
  // Unlinked Swagger endpoints are intentionally excluded to prevent polluting page search.
  for (const ep of apiIndex.endpoints) {
    if (ep.docComment && hasChinese(ep.docComment)) {
      addTerm({
        text: ep.docComment.slice(0, 160),
        file: ep.file,
        line: ep.line,
        kind: "api-doc",
        pageIds: ep.pageIds,
      });
    }
    if (ep.swaggerRef) {
      const refTexts = [
        ep.swaggerRef.summary,
        ...(ep.swaggerRef.tags ?? []),
      ].filter((t): t is string => Boolean(t && hasChinese(t)));
      for (const t of refTexts) {
        addTerm({
          text: t,
          file: ep.file,
          line: ep.line,
          kind: "api-doc",
          pageIds: ep.pageIds,
        });
      }
    }
  }

  // 4. SFC templates and scripts + TS/JS source files
  const files = walkFiles(repoDir, { extensions: SOURCE_EXTS });
  for (const absFile of files) {
    const relFile = normalizeRelPath(repoDir, absFile);
    if (localeFiles.has(relFile)) continue;
    if (/\.d\.ts$|\.(?:test|spec)\.[tj]sx?$/i.test(relFile)) continue;

    let content: string;
    try {
      content = fs.readFileSync(absFile, "utf8");
    } catch {
      continue;
    }

    // Fast skip when file contains neither Chinese characters nor t(...) i18n calls
    if (!hasChinese(content) && !/\$?t\(\s*["']/.test(content)) {
      continue;
    }

    const pageIds = Array.from(graph.fileToPageIds.get(relFile) ?? []);

    if (relFile.endsWith(".vue")) {
      const parsed = parseVueFile(content, absFile);
      extractTemplateTerms(
        parsed.templateContent,
        parsed.templateStartLine,
        relFile,
        pageIds,
        i18nDict,
        addTerm,
      );
      for (const block of parsed.scriptBlocks) {
        extractScriptTerms(
          block.content,
          block.startLine,
          block.isTs,
          relFile,
          pageIds,
          i18nDict,
          addTerm,
        );
      }
    } else {
      extractScriptTerms(
        content,
        1,
        relFile.endsWith(".ts") || relFile.endsWith(".tsx"),
        relFile,
        pageIds,
        i18nDict,
        addTerm,
      );
    }
  }

  return terms;
}
