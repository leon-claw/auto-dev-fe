import fs from "node:fs";
import path from "node:path";
import {
  loadZentaoCredentials,
  type ResolvedAdfConfig,
  type ZentaoCredentials,
} from "@adf/config";
import {
  AdfError,
  createLogger,
  ensureDir,
  EXIT_ARG_ERROR,
  EXIT_ERROR,
  EXIT_USER_ACTION,
  type Logger,
  readJsonFile,
  requireConfirm,
  writeJsonFile,
} from "@adf/core";
import {
  coerceNumber,
  coerceString,
  convertStepsHtmlToMarkdown,
  extractFileAttachments,
  extractInlineImageUrls,
  extractUrlsFromText,
  formatBugDetailMarkdown,
  normalizeUserRef,
  normalizeZentaoBugSummary,
  TokenCacheSchema,
  TokenResponseSchema,
  type ZentaoAttachment,
  type ZentaoBugDetail,
  type ZentaoBugSummary,
  type ZentaoMe,
  type ZentaoProduct,
  type ZentaoProject,
} from "./schemas.js";

export type FetchLike = typeof fetch;

export interface ZentaoClientOptions {
  credentials: ZentaoCredentials;
  tokenCacheFile: string;
  runsDir: string;
  defaultMe?: string | null;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
  logger?: Logger;
}

export interface ListBugsOptions {
  mine?: boolean;
  status?: string;
  productId?: number;
  projectId?: number;
  limit?: number;
}

export interface GetBugOptions {
  download?: boolean;
  outDir?: string;
}

export const ZENTAO_RESOLUTIONS = [
  "fixed",
  "bydesign",
  "duplicate",
  "external",
  "notrepro",
  "postponed",
  "willnotfix",
  "tostory",
] as const;

export type ZentaoResolution = (typeof ZENTAO_RESOLUTIONS)[number];

export interface CommentBugOptions {
  comment: string;
  confirm?: boolean;
  sourceFile?: string;
}

export interface ZentaoCommentResult {
  bugId: number;
  action: "comment";
  endpointUsed: string;
  commentLength: number;
  status: "ok";
  rawResponse: Record<string, unknown>;
}

export interface ResolveBugOptions {
  resolution: ZentaoResolution | string;
  comment?: string;
  resolvedBuild?: string;
  duplicateBug?: number;
  assignedTo?: string;
  confirm?: boolean;
  commentFile?: string;
}

export interface ZentaoResolveResult {
  bugId: number;
  action: "resolve";
  resolution: ZentaoResolution;
  resolvedBuild: string;
  endpointUsed: string;
  status: "ok";
  rawResponse: Record<string, unknown>;
}

function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, "_").replace(/_{2,}/g, "_");
  return cleaned || "attachment.bin";
}

function extensionFromContentType(contentType: string | null): string | undefined {
  if (!contentType) return undefined;
  const ct = contentType.split(";")[0]?.trim().toLowerCase();
  const map: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/bmp": "bmp",
    "application/pdf": "pdf",
    "text/plain": "txt",
    "application/zip": "zip",
  };
  return ct ? map[ct] : undefined;
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function loop(): Promise<void> {
    while (nextIdx < items.length) {
      const current = nextIdx;
      nextIdx += 1;
      const item = items[current];
      if (item !== undefined) {
        results[current] = await worker(item);
      }
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => loop());
  await Promise.all(workers);
  return results;
}

export class ZentaoClient {
  private readonly credentials: ZentaoCredentials;
  private readonly baseUrl: string;
  private readonly tokenCacheFile: string;
  private readonly runsDir: string;
  private readonly defaultMe: string | null;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchLike;
  private readonly logger: Logger;
  private cachedToken: string | null = null;

  constructor(options: ZentaoClientOptions) {
    this.credentials = options.credentials;
    this.baseUrl = options.credentials.url.replace(/\/+$/, "");
    this.tokenCacheFile = options.tokenCacheFile;
    this.runsDir = options.runsDir;
    this.defaultMe = options.defaultMe ?? null;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.logger = options.logger ?? createLogger("zentao");
    this.logger.addSecret(this.credentials.password);
  }

  private readCachedToken(): string | null {
    if (this.cachedToken) {
      return this.cachedToken;
    }
    if (!fs.existsSync(this.tokenCacheFile)) {
      return null;
    }
    try {
      const cached = readJsonFile(this.tokenCacheFile, TokenCacheSchema);
      if (cached.url === this.baseUrl && cached.account === this.credentials.username) {
        this.cachedToken = cached.token;
        this.logger.addSecret(cached.token);
        return cached.token;
      }
    } catch {
      return null;
    }
    return null;
  }

  private clearCachedToken(): void {
    this.cachedToken = null;
    try {
      if (fs.existsSync(this.tokenCacheFile)) {
        fs.unlinkSync(this.tokenCacheFile);
      }
    } catch {
      // ignore
    }
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number = this.timeoutMs,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } catch (error) {
      const isAbort = error instanceof Error && error.name === "AbortError";
      throw new AdfError(
        isAbort ? "ZENTAO_TIMEOUT" : "ZENTAO_NETWORK_ERROR",
        isAbort
          ? `请求禅道超时（>${timeoutMs}ms）: ${url}`
          : `请求禅道网络失败: ${error instanceof Error ? error.message : String(error)}`,
        {
          exitCode: EXIT_ERROR,
          hint: "请检查内网连通性或禅道服务地址是否可达",
          cause: error,
        },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async login(force = false): Promise<string> {
    if (!force) {
      const existing = this.readCachedToken();
      if (existing) {
        return existing;
      }
    }

    const endpoint = `${this.baseUrl}/api.php/v1/tokens`;
    this.logger.debug("Logging in to Zentao REST v1", { endpoint, account: this.credentials.username });

    const res = await this.fetchWithTimeout(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        account: this.credentials.username,
        password: this.credentials.password,
      }),
    });

    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new AdfError("ZENTAO_AUTH_FAILED", `禅道登录返回非 JSON 响应（HTTP ${res.status}）`, {
        exitCode: EXIT_USER_ACTION,
        hint: "请检查禅道 URL 与账号密码是否正确",
      });
    }

    if (res.status !== 200 && res.status !== 201) {
      const msg =
        typeof json === "object" && json !== null && "error" in json
          ? String((json as Record<string, unknown>).error)
          : `HTTP ${res.status}`;
      throw new AdfError("ZENTAO_AUTH_FAILED", `禅道登录失败: ${msg}`, {
        exitCode: EXIT_USER_ACTION,
        hint: "请检查 ~/Documents/env.json 或环境变量中的禅道账号密码",
      });
    }

    const parsed = TokenResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new AdfError("ZENTAO_AUTH_FAILED", "禅道登录响应中缺少 token 字段", {
        exitCode: EXIT_USER_ACTION,
        hint: "请确认目标站点支持 REST API v1 (/api.php/v1/tokens)",
      });
    }

    const token = parsed.data.token;
    this.cachedToken = token;
    this.logger.addSecret(token);

    try {
      writeJsonFile(
        this.tokenCacheFile,
        {
          url: this.baseUrl,
          account: this.credentials.username,
          token,
          savedAt: new Date().toISOString(),
        },
        0o600,
      );
    } catch (error) {
      this.logger.warn("Failed to persist Zentao token cache", {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    return token;
  }

  private async requestJson(
    apiPath: string,
    init: { method?: string; body?: unknown; timeoutMs?: number } = {},
    allowRetry = true,
  ): Promise<Record<string, unknown>> {
    const token = await this.login(false);
    const url = `${this.baseUrl}/api.php/v1${apiPath.startsWith("/") ? apiPath : `/${apiPath}`}`;

    const headers: Record<string, string> = {
      Token: token,
      Accept: "application/json",
    };
    let body: string | undefined;
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(init.body);
    }

    const res = await this.fetchWithTimeout(
      url,
      {
        method: init.method ?? "GET",
        headers,
        body,
      },
      init.timeoutMs,
    );

    if (res.status === 401 && allowRetry) {
      this.logger.info("Zentao token expired (401), re-authenticating once");
      this.clearCachedToken();
      await this.login(true);
      return this.requestJson(apiPath, init, false);
    }

    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new AdfError(
        "ZENTAO_API_ERROR",
        `禅道接口返回非 JSON 响应（HTTP ${res.status}）: ${apiPath}`,
        {
          exitCode: EXIT_ERROR,
          details: { status: res.status, snippet: text.slice(0, 200) },
        },
      );
    }

    if (res.status === 401) {
      throw new AdfError("ZENTAO_AUTH_FAILED", "禅道 Token 验证失败（401）", {
        exitCode: EXIT_USER_ACTION,
        hint: "请检查禅道账号密码是否已修改",
      });
    }

    if (!res.ok) {
      const errMsg =
        typeof parsed === "object" && parsed !== null && "error" in parsed
          ? String((parsed as Record<string, unknown>).error)
          : `HTTP ${res.status}`;
      throw new AdfError("ZENTAO_API_ERROR", `禅道接口调用失败 (${apiPath}): ${errMsg}`, {
        exitCode: EXIT_ERROR,
        details: { status: res.status, apiPath },
      });
    }

    if (typeof parsed !== "object" || parsed === null) {
      throw new AdfError("ZENTAO_API_ERROR", `禅道接口响应不是对象: ${apiPath}`, {
        exitCode: EXIT_ERROR,
      });
    }

    return parsed as Record<string, unknown>;
  }

  private async fetchPaginatedArray(
    basePath: string,
    arrayKey: string,
    pageLimit = 100,
    maxPages = 50,
  ): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    const seenIds = new Set<string>();

    for (let page = 1; page <= maxPages; page += 1) {
      const sep = basePath.includes("?") ? "&" : "?";
      const data = await this.requestJson(`${basePath}${sep}page=${page}&limit=${pageLimit}`);
      const rawList = data[arrayKey];
      if (!Array.isArray(rawList) || rawList.length === 0) {
        break;
      }

      let addedThisPage = 0;
      for (const entry of rawList) {
        if (typeof entry !== "object" || entry === null) continue;
        const obj = entry as Record<string, unknown>;
        const key = obj.id !== undefined ? String(obj.id) : JSON.stringify(obj);
        if (!seenIds.has(key)) {
          seenIds.add(key);
          items.push(obj);
          addedThisPage += 1;
        }
      }

      const total = coerceNumber(data.total);
      const limit = coerceNumber(data.limit) ?? pageLimit;
      if (addedThisPage === 0) {
        break;
      }
      if (total !== undefined && items.length >= total) {
        break;
      }
      if (rawList.length < limit) {
        break;
      }
    }

    return items;
  }

  async getMe(): Promise<ZentaoMe> {
    const data = await this.requestJson("/user");
    const rawUser =
      typeof data.profile === "object" && data.profile !== null
        ? (data.profile as Record<string, unknown>)
        : data;
    const normalized = normalizeUserRef(rawUser);
    if (!normalized) {
      throw new AdfError("ZENTAO_API_ERROR", "无法解析禅道当前用户信息 (/user)", {
        exitCode: EXIT_ERROR,
      });
    }
    const role = typeof rawUser.role === "string" ? rawUser.role : undefined;
    const dept =
      typeof rawUser.dept === "number" || typeof rawUser.dept === "string"
        ? rawUser.dept
        : undefined;
    return {
      ...(normalized.id !== undefined ? { id: normalized.id } : {}),
      account: normalized.account,
      realname: normalized.realname,
      ...(role ? { role } : {}),
      ...(dept !== undefined ? { dept } : {}),
    };
  }

  async listProducts(): Promise<ZentaoProduct[]> {
    const rawItems = await this.fetchPaginatedArray("/products", "products", 100);
    return rawItems
      .map((item): ZentaoProduct | null => {
        const id = coerceNumber(item.id);
        const name = coerceString(item.name).trim();
        if (id === undefined || !name) return null;
        const code = typeof item.code === "string" ? item.code : undefined;
        const status = typeof item.status === "string" ? item.status : undefined;
        const activeBugs = coerceNumber(item.activeBugs);
        return {
          id,
          name,
          ...(code ? { code } : {}),
          ...(status ? { status } : {}),
          ...(activeBugs !== undefined ? { activeBugs } : {}),
        };
      })
      .filter((x): x is ZentaoProduct => x !== null);
  }

  async listProjects(): Promise<ZentaoProject[]> {
    const rawItems = await this.fetchPaginatedArray("/projects", "projects", 100);
    return rawItems
      .map((item): ZentaoProject | null => {
        const id = coerceNumber(item.id);
        const name = coerceString(item.name).trim();
        if (id === undefined || !name) return null;
        const code = typeof item.code === "string" ? item.code : undefined;
        const status = typeof item.status === "string" ? item.status : undefined;
        const model = typeof item.model === "string" ? item.model : undefined;
        return {
          id,
          name,
          ...(code ? { code } : {}),
          ...(status ? { status } : {}),
          ...(model ? { model } : {}),
        };
      })
      .filter((x): x is ZentaoProject => x !== null);
  }

  async listProductBugs(productId: number, productName?: string): Promise<ZentaoBugSummary[]> {
    const rawBugs = await this.fetchPaginatedArray(`/products/${productId}/bugs`, "bugs", 100);
    return rawBugs.map((raw) => normalizeZentaoBugSummary(raw, this.baseUrl, { productName }));
  }

  async listProjectBugs(projectId: number, projectName?: string): Promise<ZentaoBugSummary[]> {
    const rawBugs = await this.fetchPaginatedArray(`/projects/${projectId}/bugs`, "bugs", 100);
    return rawBugs.map((raw) => normalizeZentaoBugSummary(raw, this.baseUrl, { projectName }));
  }

  async listBugs(options: ListBugsOptions = {}): Promise<{
    total: number;
    bugs: ZentaoBugSummary[];
    meAccount?: string;
    scannedProducts: number;
    scannedProjects: number;
  }> {
    let meAccount: string | undefined;
    if (options.mine) {
      meAccount = this.defaultMe ?? (await this.getMe()).account;
    }

    const pickRicherUser = (
      a: ZentaoBugSummary["assignedTo"],
      b: ZentaoBugSummary["assignedTo"],
    ): ZentaoBugSummary["assignedTo"] => {
      if (!a) return b;
      if (!b) return a;
      const score = (u: NonNullable<ZentaoBugSummary["assignedTo"]>) =>
        (u.id !== undefined ? 2 : 0) + (u.realname && u.realname !== u.account ? 2 : 0);
      return score(b) > score(a) ? b : a;
    };

    const byId = new Map<number, ZentaoBugSummary>();
    const mergeBug = (bug: ZentaoBugSummary): void => {
      const existing = byId.get(bug.id);
      if (!existing) {
        byId.set(bug.id, bug);
        return;
      }
      byId.set(bug.id, {
        ...existing,
        ...bug,
        assignedTo: pickRicherUser(existing.assignedTo, bug.assignedTo),
        openedBy: pickRicherUser(existing.openedBy, bug.openedBy),
        resolvedBy: pickRicherUser(existing.resolvedBy ?? null, bug.resolvedBy ?? null),
        productName: bug.productName ?? existing.productName,
        projectName: bug.projectName ?? existing.projectName,
        moduleName: bug.moduleName ?? existing.moduleName,
      });
    };

    let scannedProducts = 0;
    let scannedProjects = 0;

    if (options.productId !== undefined || options.projectId !== undefined) {
      if (options.productId !== undefined) {
        scannedProducts = 1;
        const list = await this.listProductBugs(options.productId);
        list.forEach(mergeBug);
      }
      if (options.projectId !== undefined) {
        scannedProjects = 1;
        const list = await this.listProjectBugs(options.projectId);
        list.forEach(mergeBug);
      }
    } else {
      const [products, projects] = await Promise.all([this.listProducts(), this.listProjects()]);
      const productNameMap = new Map(products.map((p) => [p.id, p.name]));
      const projectNameMap = new Map(projects.map((p) => [p.id, p.name]));
      scannedProducts = products.length;
      scannedProjects = projects.length;

      const productResults = await runWithConcurrency(products, 4, async (prod) => {
        try {
          return await this.listProductBugs(prod.id, prod.name);
        } catch (err) {
          this.logger.warn(`Failed to fetch bugs for product ${prod.id}`, {
            error: err instanceof Error ? err.message : String(err),
          });
          return [];
        }
      });

      const projectResults = await runWithConcurrency(projects, 4, async (proj) => {
        try {
          return await this.listProjectBugs(proj.id, proj.name);
        } catch (err) {
          this.logger.warn(`Failed to fetch bugs for project ${proj.id}`, {
            error: err instanceof Error ? err.message : String(err),
          });
          return [];
        }
      });

      for (const batch of [...productResults, ...projectResults]) {
        for (const bug of batch) {
          const enriched: ZentaoBugSummary = {
            ...bug,
            productName:
              bug.productName ?? (bug.product ? productNameMap.get(bug.product) : undefined),
            projectName:
              bug.projectName ?? (bug.project ? projectNameMap.get(bug.project) : undefined),
          };
          mergeBug(enriched);
        }
      }
    }

    let filtered = Array.from(byId.values());

    if (options.productId !== undefined) {
      filtered = filtered.filter((b) => b.product === options.productId);
    }
    if (options.projectId !== undefined) {
      filtered = filtered.filter((b) => b.project === options.projectId);
    }
    if (options.status) {
      const wanted = options.status.toLowerCase();
      filtered = filtered.filter((b) => b.status.toLowerCase() === wanted);
    }
    if (meAccount) {
      const target = meAccount.toLowerCase();
      filtered = filtered.filter((b) => b.assignedTo?.account.toLowerCase() === target);
    }

    filtered.sort((a, b) => b.id - a.id);
    const total = filtered.length;
    if (options.limit !== undefined && options.limit > 0) {
      filtered = filtered.slice(0, options.limit);
    }

    return {
      total,
      bugs: filtered,
      ...(meAccount ? { meAccount } : {}),
      scannedProducts,
      scannedProjects,
    };
  }

  private async downloadBinary(url: string, allowRetry = true): Promise<{ buffer: Buffer; contentType: string | null }> {
    const token = await this.login(false);
    const res = await this.fetchWithTimeout(url, {
      method: "GET",
      headers: {
        Token: token,
      },
    });

    if (res.status === 401 && allowRetry) {
      this.clearCachedToken();
      await this.login(true);
      return this.downloadBinary(url, false);
    }

    if (!res.ok) {
      throw new AdfError("ZENTAO_DOWNLOAD_FAILED", `附件下载失败（HTTP ${res.status}）: ${url}`, {
        exitCode: EXIT_ERROR,
      });
    }

    const arrayBuf = await res.arrayBuffer();
    return {
      buffer: Buffer.from(arrayBuf),
      contentType: res.headers.get("content-type"),
    };
  }

  async getBug(id: number, options: GetBugOptions = {}): Promise<ZentaoBugDetail> {
    const raw = await this.requestJson(`/bugs/${id}`);
    const summary = normalizeZentaoBugSummary(raw, this.baseUrl);
    const stepsHtml = coerceString(raw.steps);

    const inlineAttachments = extractInlineImageUrls(stepsHtml, this.baseUrl);
    const fileAttachments = extractFileAttachments(raw.files, this.baseUrl);

    const attachments: ZentaoAttachment[] = [];
    const seenUrls = new Set<string>();
    for (const att of [...inlineAttachments, ...fileAttachments]) {
      if (!seenUrls.has(att.url)) {
        seenUrls.add(att.url);
        attachments.push(att);
      }
    }

    const shouldDownload = options.download !== false;
    const outDir = path.resolve(options.outDir ?? path.join(this.runsDir, `zentao-${id}`));
    const attachmentsDir = path.join(outDir, "attachments");
    const localUrlMap = new Map<string, string>();

    if (shouldDownload) {
      ensureDir(outDir);
      if (attachments.length > 0) {
        ensureDir(attachmentsDir);
      }

      for (let i = 0; i < attachments.length; i += 1) {
        const att = attachments[i];
        if (!att) continue;
        try {
          const { buffer, contentType } = await this.downloadBinary(att.url);
          const inferredExt = att.extension ?? extensionFromContentType(contentType);
          let fileName = sanitizeFileName(att.title);
          if (inferredExt && !fileName.toLowerCase().endsWith(`.${inferredExt}`)) {
            fileName = `${fileName}.${inferredExt}`;
          }
          const prefixed = `${String(i + 1).padStart(2, "0")}-${fileName}`;
          const destPath = path.join(attachmentsDir, prefixed);
          fs.writeFileSync(destPath, buffer);
          att.localPath = path.resolve(destPath);
          localUrlMap.set(att.url, att.localPath);
        } catch (err) {
          this.logger.warn(`Failed to download attachment ${att.url}`, {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    const stepsMarkdown = convertStepsHtmlToMarkdown(stepsHtml, this.baseUrl, localUrlMap);
    const extractedUrls = extractUrlsFromText(`${stepsHtml}\n${stepsMarkdown}`);

    const detail: ZentaoBugDetail = {
      ...summary,
      stepsHtml,
      stepsMarkdown,
      extractedUrls,
      attachments,
    };

    if (shouldDownload) {
      const bugJsonPath = path.join(outDir, "bug.json");
      const bugMdPath = path.join(outDir, "bug.md");
      detail.bugJsonPath = bugJsonPath;
      detail.bugMdPath = bugMdPath;
      detail.attachmentsDir = attachmentsDir;

      writeJsonFile(bugJsonPath, detail);
      fs.writeFileSync(bugMdPath, formatBugDetailMarkdown(detail), "utf8");
    }

    return detail;
  }

  async commentBug(id: number, options: CommentBugOptions): Promise<ZentaoCommentResult> {
    const comment = options.comment.trim();
    if (!comment) {
      throw new AdfError("INVALID_ARGUMENT", "备注内容不能为空", {
        exitCode: EXIT_ARG_ERROR,
      });
    }

    const primaryPath = `/bugs/${id}/comment`;
    const fallbackPath = `/bugs/${id}`;

    requireConfirm(Boolean(options.confirm), `向禅道 Bug #${id} 添加备注`, {
      action: "zentao.comment",
      bugId: id,
      endpoint: `${this.baseUrl}/api.php/v1${primaryPath}`,
      fallbackEndpoint: `${this.baseUrl}/api.php/v1${fallbackPath}`,
      commentLength: comment.length,
      commentPreview: comment.slice(0, 300),
      ...(options.sourceFile ? { sourceFile: path.resolve(options.sourceFile) } : {}),
    });

    let endpointUsed = primaryPath;
    let rawResponse: Record<string, unknown>;
    try {
      rawResponse = await this.requestJson(primaryPath, {
        method: "POST",
        body: { comment },
      });
    } catch (error) {
      const details =
        error instanceof AdfError && typeof error.details === "object" && error.details !== null
          ? (error.details as Record<string, unknown>)
          : undefined;
      const status = typeof details?.status === "number" ? details.status : undefined;
      if (status === 404 || status === 405) {
        this.logger.info(`Endpoint ${primaryPath} returned HTTP ${status}, falling back to PUT ${fallbackPath}`);
        endpointUsed = fallbackPath;
        rawResponse = await this.requestJson(fallbackPath, {
          method: "PUT",
          body: { comment },
        });
      } else {
        throw error;
      }
    }

    return {
      bugId: id,
      action: "comment",
      endpointUsed,
      commentLength: comment.length,
      status: "ok",
      rawResponse,
    };
  }

  async resolveBug(id: number, options: ResolveBugOptions): Promise<ZentaoResolveResult> {
    if (!ZENTAO_RESOLUTIONS.includes(options.resolution as ZentaoResolution)) {
      throw new AdfError(
        "INVALID_ARGUMENT",
        `无效的 resolution: ${options.resolution}（允许值: ${ZENTAO_RESOLUTIONS.join(", ")}）`,
        { exitCode: EXIT_ARG_ERROR },
      );
    }
    const resolution = options.resolution as ZentaoResolution;
    const resolvedBuild = (options.resolvedBuild ?? "trunk").trim() || "trunk";
    const comment = options.comment?.trim();

    const payload: Record<string, unknown> = {
      resolution,
      resolvedBuild,
      ...(comment ? { comment } : {}),
      ...(options.duplicateBug !== undefined ? { duplicateBug: options.duplicateBug } : {}),
      ...(options.assignedTo ? { assignedTo: options.assignedTo } : {}),
    };

    const endpointPath = `/bugs/${id}/resolve`;
    requireConfirm(Boolean(options.confirm), `解决禅道 Bug #${id}（resolution=${resolution}）`, {
      action: "zentao.resolve",
      bugId: id,
      endpoint: `${this.baseUrl}/api.php/v1${endpointPath}`,
      payloadPreview: {
        ...payload,
        ...(comment ? { comment: comment.slice(0, 300) } : {}),
      },
      ...(options.commentFile ? { commentFile: path.resolve(options.commentFile) } : {}),
    });

    const rawResponse = await this.requestJson(endpointPath, {
      method: "POST",
      body: payload,
    });

    return {
      bugId: id,
      action: "resolve",
      resolution,
      resolvedBuild,
      endpointUsed: endpointPath,
      status: "ok",
      rawResponse,
    };
  }
}

export function createZentaoClient(
  config: ResolvedAdfConfig,
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv; logger?: Logger } = {},
): ZentaoClient {
  const credentials = loadZentaoCredentials(config, options.env);
  return new ZentaoClient({
    credentials,
    tokenCacheFile: config.paths.zentaoTokenCacheFile,
    runsDir: config.paths.runsDir,
    defaultMe: config.zentao.me,
    timeoutMs: options.timeoutMs,
    logger: options.logger,
  });
}
