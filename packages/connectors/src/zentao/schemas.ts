import TurndownService from "turndown";
import { z } from "zod";

export const ZentaoUserRefSchema = z.object({
  id: z.number().optional(),
  account: z.string(),
  realname: z.string(),
});

export type ZentaoUserRef = z.infer<typeof ZentaoUserRefSchema>;

export const RawUserFieldSchema = z.union([
  z.string(),
  z.null(),
  z.undefined(),
  z
    .object({
      id: z.union([z.number(), z.string()]).optional(),
      account: z.string().optional(),
      realname: z.string().optional(),
      name: z.string().optional(),
    })
    .passthrough(),
]);

export function normalizeUserRef(raw: unknown): ZentaoUserRef | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    return { account: trimmed, realname: trimmed };
  }
  if (typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const account = typeof obj.account === "string" ? obj.account.trim() : "";
    const realname =
      typeof obj.realname === "string" && obj.realname.trim()
        ? obj.realname.trim()
        : typeof obj.name === "string" && obj.name.trim()
          ? obj.name.trim()
          : account;
    if (!account && !realname) {
      return null;
    }
    const idNum =
      typeof obj.id === "number"
        ? obj.id
        : typeof obj.id === "string" && /^\d+$/.test(obj.id)
          ? Number(obj.id)
          : undefined;
    return {
      ...(idNum !== undefined ? { id: idNum } : {}),
      account: account || realname,
      realname: realname || account,
    };
  }
  return null;
}

export function coerceNumber(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    return Number(raw.trim());
  }
  return undefined;
}

export function coerceString(raw: unknown): string {
  if (typeof raw === "string") {
    return raw;
  }
  if (typeof raw === "number" || typeof raw === "boolean") {
    return String(raw);
  }
  return "";
}

export const ZentaoMeSchema = z.object({
  id: z.number().optional(),
  account: z.string(),
  realname: z.string(),
  role: z.string().optional(),
  dept: z.union([z.number(), z.string()]).optional(),
});

export type ZentaoMe = z.infer<typeof ZentaoMeSchema>;

export const ZentaoProductSchema = z.object({
  id: z.number(),
  name: z.string(),
  code: z.string().optional(),
  status: z.string().optional(),
  activeBugs: z.number().optional(),
});

export type ZentaoProduct = z.infer<typeof ZentaoProductSchema>;

export const ZentaoProjectSchema = z.object({
  id: z.number(),
  name: z.string(),
  code: z.string().optional(),
  status: z.string().optional(),
  model: z.string().optional(),
});

export type ZentaoProject = z.infer<typeof ZentaoProjectSchema>;

export const ZentaoAttachmentSchema = z.object({
  id: z.number().optional(),
  title: z.string(),
  extension: z.string().optional(),
  size: z.number().optional(),
  url: z.string(),
  source: z.enum(["inline", "file"]),
  localPath: z.string().optional(),
});

export type ZentaoAttachment = z.infer<typeof ZentaoAttachmentSchema>;

export const ZentaoBugSummarySchema = z.object({
  id: z.number(),
  title: z.string(),
  status: z.string(),
  statusName: z.string().optional(),
  severity: z.number().optional(),
  pri: z.number().optional(),
  type: z.string().optional(),
  product: z.number().optional(),
  productName: z.string().optional(),
  project: z.number().optional(),
  projectName: z.string().optional(),
  execution: z.number().optional(),
  module: z.number().optional(),
  moduleName: z.string().optional(),
  assignedTo: ZentaoUserRefSchema.nullable(),
  openedBy: ZentaoUserRefSchema.nullable(),
  openedDate: z.string().optional(),
  resolvedBy: ZentaoUserRefSchema.nullable().optional(),
  resolvedDate: z.string().optional(),
  resolution: z.string().optional(),
  confirmed: z.boolean().optional(),
  activatedCount: z.number().optional(),
  url: z.string(),
});

export type ZentaoBugSummary = z.infer<typeof ZentaoBugSummarySchema>;

export const ZentaoBugDetailSchema = ZentaoBugSummarySchema.extend({
  stepsHtml: z.string(),
  stepsMarkdown: z.string(),
  extractedUrls: z.array(z.string()),
  attachments: z.array(ZentaoAttachmentSchema),
  bugJsonPath: z.string().optional(),
  bugMdPath: z.string().optional(),
  attachmentsDir: z.string().optional(),
});

export type ZentaoBugDetail = z.infer<typeof ZentaoBugDetailSchema>;

export const TokenResponseSchema = z.object({
  token: z.string().min(1),
});

export const TokenCacheSchema = z.object({
  url: z.string().url(),
  account: z.string().min(1),
  token: z.string().min(1),
  savedAt: z.string(),
});

export function normalizeZentaoBugSummary(
  raw: Record<string, unknown>,
  baseUrl: string,
  extra?: { productName?: string; projectName?: string },
): ZentaoBugSummary {
  const id = coerceNumber(raw.id) ?? 0;
  const product = coerceNumber(raw.product);
  const project = coerceNumber(raw.project);
  const execution = coerceNumber(raw.execution);
  const moduleId = coerceNumber(raw.module);
  const severity = coerceNumber(raw.severity);
  const pri = coerceNumber(raw.pri);
  const activatedCount = coerceNumber(raw.activatedCount);

  const productName =
    (typeof raw.productName === "string" && raw.productName.trim()) ||
    extra?.productName ||
    undefined;
  const projectName =
    (typeof raw.projectName === "string" && raw.projectName.trim()) ||
    extra?.projectName ||
    undefined;
  const moduleName =
    typeof raw.moduleTitle === "string" && raw.moduleTitle.trim()
      ? raw.moduleTitle.trim()
      : typeof raw.moduleName === "string" && raw.moduleName.trim()
        ? raw.moduleName.trim()
        : undefined;

  const confirmedRaw = raw.confirmed;
  const confirmed =
    typeof confirmedRaw === "boolean"
      ? confirmedRaw
      : typeof confirmedRaw === "number"
        ? confirmedRaw === 1
        : typeof confirmedRaw === "string"
          ? confirmedRaw === "1" || confirmedRaw === "true"
          : undefined;

  const normalizedUrl = `${baseUrl.replace(/\/+$/, "")}/bug-view-${id}.html`;

  return {
    id,
    title: coerceString(raw.title).trim(),
    status: coerceString(raw.status).trim(),
    ...(typeof raw.statusName === "string" && raw.statusName.trim()
      ? { statusName: raw.statusName.trim() }
      : {}),
    ...(severity !== undefined ? { severity } : {}),
    ...(pri !== undefined ? { pri } : {}),
    ...(typeof raw.type === "string" && raw.type.trim() ? { type: raw.type.trim() } : {}),
    ...(product !== undefined ? { product } : {}),
    ...(productName ? { productName } : {}),
    ...(project !== undefined ? { project } : {}),
    ...(projectName ? { projectName } : {}),
    ...(execution !== undefined ? { execution } : {}),
    ...(moduleId !== undefined ? { module: moduleId } : {}),
    ...(moduleName ? { moduleName } : {}),
    assignedTo: normalizeUserRef(raw.assignedTo),
    openedBy: normalizeUserRef(raw.openedBy),
    ...(typeof raw.openedDate === "string" && raw.openedDate.trim()
      ? { openedDate: raw.openedDate.trim() }
      : {}),
    resolvedBy: normalizeUserRef(raw.resolvedBy),
    ...(typeof raw.resolvedDate === "string" && raw.resolvedDate.trim()
      ? { resolvedDate: raw.resolvedDate.trim() }
      : {}),
    ...(typeof raw.resolution === "string" && raw.resolution.trim()
      ? { resolution: raw.resolution.trim() }
      : {}),
    ...(confirmed !== undefined ? { confirmed } : {}),
    ...(activatedCount !== undefined ? { activatedCount } : {}),
    url: normalizedUrl,
  };
}

export function resolveZentaoMediaUrl(rawSrc: string, baseUrl: string): string {
  const trimmed = rawSrc.trim().replace(/&amp;/g, "&");
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const parsedBase = new URL(baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  const basePath = parsedBase.pathname.replace(/\/+$/, "");

  if (trimmed.startsWith("/")) {
    // Zentao hosted under a subpath like /zentao often emits /file-read-8540.png
    // OR /zentao/file-read-8540.png. Preserve subpath when missing.
    if (basePath && !trimmed.startsWith(`${basePath}/`) && /^\/file-read-/i.test(trimmed)) {
      return `${parsedBase.origin}${basePath}${trimmed}`;
    }
    return `${parsedBase.origin}${trimmed}`;
  }

  return `${parsedBase.origin}${basePath}/${trimmed.replace(/^\.?\//, "")}`;
}

export function extractInlineImageUrls(stepsHtml: string, baseUrl: string): ZentaoAttachment[] {
  const results: ZentaoAttachment[] = [];
  const seen = new Set<string>();

  const imgTagRegex = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>/gi;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = imgTagRegex.exec(stepsHtml)) !== null) {
    const rawSrc = match[1] ?? match[2] ?? match[3] ?? "";
    if (!rawSrc || rawSrc.startsWith("data:")) {
      continue;
    }
    const resolved = resolveZentaoMediaUrl(rawSrc, baseUrl);
    if (!resolved || seen.has(resolved)) {
      continue;
    }
    seen.add(resolved);
    index += 1;
    const cleanPath = resolved.split(/[?#]/)[0] ?? resolved;
    const baseName = cleanPath.split("/").pop() || `inline-${index}.png`;
    const extMatch = /\.([a-zA-Z0-9]+)$/.exec(baseName);
    results.push({
      title: baseName,
      extension: extMatch?.[1]?.toLowerCase(),
      url: resolved,
      source: "inline",
    });
  }

  // Also handle Zentao shorthand placeholders like {8540.png} if present
  const braceFileRegex = /\{(\d+\.(?:png|jpg|jpeg|gif|webp|bmp))\}/gi;
  while ((match = braceFileRegex.exec(stepsHtml)) !== null) {
    const fileRef = match[1];
    if (!fileRef) continue;
    const resolved = resolveZentaoMediaUrl(`/file-read-${fileRef}`, baseUrl);
    if (!resolved || seen.has(resolved)) continue;
    seen.add(resolved);
    const extMatch = /\.([a-zA-Z0-9]+)$/.exec(fileRef);
    results.push({
      title: `file-read-${fileRef}`,
      extension: extMatch?.[1]?.toLowerCase(),
      url: resolved,
      source: "inline",
    });
  }

  return results;
}

export function extractFileAttachments(
  rawFiles: unknown,
  baseUrl: string,
): ZentaoAttachment[] {
  if (!rawFiles) return [];
  const list: Record<string, unknown>[] = Array.isArray(rawFiles)
    ? rawFiles.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null)
    : typeof rawFiles === "object"
      ? Object.values(rawFiles as Record<string, unknown>).filter(
          (x): x is Record<string, unknown> => typeof x === "object" && x !== null,
        )
      : [];

  const results: ZentaoAttachment[] = [];
  for (const item of list) {
    const id = coerceNumber(item.id);
    const extension =
      typeof item.extension === "string" && item.extension.trim()
        ? item.extension.trim().toLowerCase()
        : undefined;
    const titleRaw =
      (typeof item.title === "string" && item.title.trim()) ||
      (typeof item.pathname === "string" && item.pathname.split("/").pop()) ||
      (id !== undefined ? `file-${id}${extension ? `.${extension}` : ""}` : "attachment");
    const rawUrl =
      (typeof item.webPath === "string" && item.webPath.trim()) ||
      (typeof item.url === "string" && item.url.trim()) ||
      (id !== undefined ? `/file-read-${id}${extension ? `.${extension}` : ""}` : "");
    if (!rawUrl) continue;

    const url = resolveZentaoMediaUrl(rawUrl, baseUrl);
    const size = coerceNumber(item.size);
    results.push({
      ...(id !== undefined ? { id } : {}),
      title: titleRaw,
      ...(extension ? { extension } : {}),
      ...(size !== undefined ? { size } : {}),
      url,
      source: "file",
    });
  }

  return results;
}

export function extractUrlsFromText(text: string): string[] {
  const regex = /https?:\/\/[^\s"'<>)\]]+/gi;
  const seen = new Set<string>();
  const urls: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const cleaned = match[0].replace(/[.,;!?]+$/, "");
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      urls.push(cleaned);
    }
  }
  return urls;
}

export function convertStepsHtmlToMarkdown(
  stepsHtml: string,
  baseUrl: string,
  localUrlMap: ReadonlyMap<string, string> = new Map(),
): string {
  if (!stepsHtml.trim()) {
    return "";
  }

  const normalizedHtml = stepsHtml.replace(
    /\{(\d+\.(?:png|jpg|jpeg|gif|webp|bmp))\}/gi,
    (_m, fileRef: string) => {
      const resolved = resolveZentaoMediaUrl(`/file-read-${fileRef}`, baseUrl);
      const target = localUrlMap.get(resolved) ?? resolved;
      return `<img src="${target}" alt="${fileRef}" />`;
    },
  );

  const turndown = new TurndownService({
    headingStyle: "atx",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
  });

  turndown.addRule("zentaoImage", {
    filter: "img",
    replacement: (_content, node) => {
      const el = node as { getAttribute?: (attr: string) => string | null };
      const rawSrc = el.getAttribute?.("src") ?? "";
      const alt = (el.getAttribute?.("alt") ?? "").trim();
      if (!rawSrc) return "";
      const resolved = rawSrc.startsWith("/") && localUrlMap.has(rawSrc)
        ? rawSrc
        : resolveZentaoMediaUrl(rawSrc, baseUrl);
      const mapped = localUrlMap.get(resolved) ?? localUrlMap.get(rawSrc) ?? resolved;
      return `\n\n![${alt || "image"}](${mapped})\n\n`;
    },
  });

  return turndown
    .turndown(normalizedHtml)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function formatBugDetailMarkdown(bug: ZentaoBugDetail): string {
  const lines: string[] = [
    `# 禅道 Bug #${bug.id}: ${bug.title}`,
    "",
    `- **链接**：${bug.url}`,
    `- **状态**：${bug.statusName ? `${bug.status} (${bug.statusName})` : bug.status}`,
    `- **严重程度 / 优先级**：S${bug.severity ?? "-"} / P${bug.pri ?? "-"}`,
    `- **产品**：${bug.productName ? `${bug.productName} (#${bug.product ?? "-"})` : (bug.product ?? "-")}`,
    `- **项目**：${bug.projectName ? `${bug.projectName} (#${bug.project ?? "-"})` : (bug.project ?? "-")}`,
    `- **模块**：${bug.moduleName ? `${bug.moduleName} (#${bug.module ?? "-"})` : (bug.module ?? "-")}`,
    `- **指派给**：${bug.assignedTo ? `${bug.assignedTo.realname} (${bug.assignedTo.account})` : "-"}`,
    `- **创建人**：${bug.openedBy ? `${bug.openedBy.realname} (${bug.openedBy.account})` : "-"}`,
    `- **创建时间**：${bug.openedDate ?? "-"}`,
  ];

  if (bug.resolvedBy || bug.resolution) {
    lines.push(
      `- **解决方案 / 解决人**：${bug.resolution ?? "-"} / ${bug.resolvedBy ? `${bug.resolvedBy.realname} (${bug.resolvedBy.account})` : "-"}`,
    );
  }

  lines.push("", "## 重现步骤与描述", "", bug.stepsMarkdown || "（无文字描述，请查看下方图片/附件）");

  if (bug.extractedUrls.length > 0) {
    lines.push("", "## 正文链接", "");
    for (const u of bug.extractedUrls) {
      lines.push(`- ${u}`);
    }
  }

  if (bug.attachments.length > 0) {
    lines.push("", "## 图片与附件", "");
    for (const att of bug.attachments) {
      const target = att.localPath ?? att.url;
      lines.push(`- [${att.source}] ${att.title}: ${target}`);
    }
  }

  return `${lines.join("\n")}\n`;
}
