import path from "node:path";
import { loadLanhuCredentials, type ResolvedAdfConfig } from "@adf/config";
import {
  AdfError,
  createLogger,
  ensureDir,
  EXIT_ERROR,
  EXIT_USER_ACTION,
  type Logger,
  withTimeout,
} from "@adf/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolveMcpLanhuServerPath } from "../bin-resolve.js";
import { type ParsedLanhuUrl, parseLanhuUrl } from "./parse.js";

export interface LanhuDesignItem {
  index?: number;
  id: string;
  name: string;
  width?: number;
  height?: number;
  source?: string;
}

export interface LanhuDesignResult {
  url: string;
  parsed: ParsedLanhuUrl;
  projectName?: string;
  totalDesigns: number;
  designs: LanhuDesignItem[];
  rawText?: string;
}

export interface LanhuClientOptions {
  cookie: string;
  cookiePathHint: string;
  cacheDir: string;
  serverPath?: string;
  timeoutMs?: number;
  logger?: Logger;
}

const COOKIE_EXPIRED_RE =
  /cookie|unauthorized|401|403|418|未登录|请登录|登录过期|invalid.*session|not.*logged|token.*invalid|权限|permission|auth/i;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export class LanhuClient {
  private readonly cookie: string;
  private readonly cookiePathHint: string;
  private readonly cacheDir: string;
  private readonly serverPath: string;
  private readonly timeoutMs: number;
  private readonly logger: Logger;

  constructor(options: LanhuClientOptions) {
    this.cookie = options.cookie;
    this.cookiePathHint = options.cookiePathHint;
    this.cacheDir = options.cacheDir;
    const resolved = options.serverPath ?? resolveMcpLanhuServerPath();
    if (!resolved) {
      throw new AdfError("LANHU_MCP_NOT_FOUND", "未找到 mcp-lanhu 服务端脚本", {
        exitCode: EXIT_ERROR,
        hint: "请在 auto-dev-fe 根目录运行 pnpm install",
      });
    }
    this.serverPath = resolved;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.logger = options.logger ?? createLogger("lanhu");
    this.logger.addSecret(this.cookie);
  }

  private async withMcpClient<T>(
    timeoutMs: number,
    fn: (client: Client) => Promise<T>,
  ): Promise<T> {
    const lanhuDataDir = path.join(this.cacheDir, "lanhu-data");
    ensureDir(lanhuDataDir);

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [this.serverPath],
      env: {
        ...process.env,
        LANHU_COOKIE: this.cookie,
        LANHU_DATA_DIR: lanhuDataDir,
        LANHU_REQUEST_TIMEOUT_MS: String(timeoutMs),
        LOG_LEVEL: "error",
      },
      stderr: "pipe",
    });

    const client = new Client(
      {
        name: "adf-lanhu-client",
        version: "0.1.0",
      },
      { capabilities: {} },
    );

    try {
      await withTimeout(client.connect(transport), timeoutMs, "连接 mcp-lanhu");
      return await withTimeout(fn(client), timeoutMs, "调用 mcp-lanhu");
    } finally {
      try {
        await client.close();
      } catch {
        // ignore close errors
      }
      try {
        await transport.close();
      } catch {
        // ignore close errors
      }
    }
  }

  async checkCookieViaApi(timeoutMs = 8_000): Promise<{
    ok: boolean;
    code?: string;
    detail?: string;
    hint?: string;
  }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch("https://lanhuapp.com/api/account/user_profile?group=base", {
        method: "GET",
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
          Referer: "https://lanhuapp.com/web/",
          Accept: "application/json, text/plain, */*",
          "request-from": "web",
          Cookie: this.cookie,
        },
        signal: controller.signal,
      });

      const text = await res.text();
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }

      if (res.status === 401 || res.status === 403 || res.status === 418) {
        return {
          ok: false,
          code: "LANHU_COOKIE_EXPIRED",
          detail:
            isRecord(json) && typeof json.msg === "string"
              ? json.msg
              : `HTTP ${res.status}`,
          hint: `重新从浏览器复制 Cookie 到 ${this.cookiePathHint}`,
        };
      }

      if (isRecord(json)) {
        const code = json.code;
        if (code === "00000" || code === 0 || code === "0") {
          return { ok: true, detail: "authenticated" };
        }
        return {
          ok: false,
          code: "LANHU_COOKIE_EXPIRED",
          detail: typeof json.msg === "string" ? json.msg : `code=${String(code)}`,
          hint: `重新从浏览器复制 Cookie 到 ${this.cookiePathHint}`,
        };
      }

      return {
        ok: false,
        code: "LANHU_COOKIE_EXPIRED",
        detail: `HTTP ${res.status}`,
        hint: `重新从浏览器复制 Cookie 到 ${this.cookiePathHint}`,
      };
    } catch (error) {
      const isAbort = error instanceof Error && error.name === "AbortError";
      return {
        ok: false,
        code: isAbort ? "LANHU_TIMEOUT" : "LANHU_NETWORK_ERROR",
        detail: error instanceof Error ? error.message : String(error),
        hint: "请检查网络是否可访问 lanhuapp.com",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async getDesign(
    url: string,
    options: { mode?: "list" | "analyze" | "tokens" | "slices"; designNames?: string; timeoutMs?: number } = {},
  ): Promise<LanhuDesignResult> {
    const parsed = parseLanhuUrl(url);
    const mode = options.mode ?? "list";
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;

    const callLanhuTool = async (targetUrl: string) => {
      const toolArgs: Record<string, unknown> = {
        url: targetUrl,
        mode,
      };
      if (mode !== "list") {
        toolArgs.design_names = options.designNames ?? "all";
      }
      return this.withMcpClient(timeoutMs, async (client) => {
        return client.callTool({
          name: "lanhu_design",
          arguments: toolArgs,
        });
      });
    };

    const extractText = (res: Awaited<ReturnType<typeof callLanhuTool>>): string => {
      const contentItems = Array.isArray(res.content) ? res.content : [];
      return contentItems
        .filter(
          (item): item is { type: "text"; text: string } =>
            isRecord(item) && item.type === "text" && typeof item.text === "string",
        )
        .map((item) => item.text)
        .join("\n")
        .trim();
    };

    let result = await callLanhuTool(parsed.rawUrl);
    let combinedText = extractText(result);

    // For detailDetach URLs with teamId/tid, Lanhu may return HTTP 418 on team-scoped
    // /api/project/multi_info even when the user can access the detached single image via pid+image_id.
    if (
      result.isError &&
      /418/.test(combinedText) &&
      parsed.route?.includes("/detailDetach") &&
      parsed.pid &&
      parsed.imageId &&
      parsed.tid
    ) {
      const fallbackUrl = `https://lanhuapp.com/web/#/item/project/detailDetach?pid=${encodeURIComponent(parsed.pid)}&image_id=${encodeURIComponent(parsed.imageId)}&type=image`;
      this.logger.info("Lanhu returned 418 on team-scoped detailDetach; retrying via pid+image_id");
      const retryResult = await callLanhuTool(fallbackUrl);
      if (!retryResult.isError) {
        result = retryResult;
        combinedText = extractText(retryResult);
      }
    }

    if (result.isError) {
      if (COOKIE_EXPIRED_RE.test(combinedText)) {
        throw new AdfError("LANHU_COOKIE_EXPIRED", `蓝湖 Cookie 已失效或无权限: ${combinedText}`, {
          exitCode: EXIT_USER_ACTION,
          hint: `请重新从浏览器复制 Cookie 到 ${this.cookiePathHint}（LANHU_COOKIE）`,
        });
      }
      throw new AdfError("LANHU_TOOL_ERROR", `调用 mcp-lanhu 失败: ${combinedText || "未知错误"}`, {
        exitCode: EXIT_ERROR,
      });
    }

    let structured: Record<string, unknown> | undefined;
    if (isRecord(result.structuredContent)) {
      structured = result.structuredContent;
    } else if (combinedText) {
      // mcp-lanhu may embed JSON inside the text content block
      const jsonMatch = /\{[\s\S]*\}/.exec(combinedText);
      if (jsonMatch) {
        try {
          const maybe = JSON.parse(jsonMatch[0]);
          if (isRecord(maybe)) {
            structured = maybe;
          }
        } catch {
          // keep undefined
        }
      }
    }

    const rawDesigns = Array.isArray(structured?.designs) ? structured.designs : [];
    const designs: LanhuDesignItem[] = rawDesigns
      .filter((d): d is Record<string, unknown> => isRecord(d))
      .map((d) => ({
        ...(typeof d.index === "number" ? { index: d.index } : {}),
        id: typeof d.id === "string" ? d.id : String(d.id ?? ""),
        name: typeof d.name === "string" ? d.name : "",
        ...(typeof d.width === "number" ? { width: d.width } : {}),
        ...(typeof d.height === "number" ? { height: d.height } : {}),
        ...(typeof d.source === "string" ? { source: d.source } : {}),
      }))
      .filter((d) => Boolean(d.id || d.name));

    const projectName =
      typeof structured?.projectName === "string" && structured.projectName.trim()
        ? structured.projectName.trim()
        : undefined;
    const totalDesigns =
      typeof structured?.totalDesigns === "number" ? structured.totalDesigns : designs.length;

    return {
      url: parsed.rawUrl,
      parsed,
      ...(projectName ? { projectName } : {}),
      totalDesigns,
      designs,
      ...(combinedText ? { rawText: combinedText } : {}),
    };
  }
}

export function createLanhuClient(
  config: ResolvedAdfConfig,
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv; logger?: Logger } = {},
): LanhuClient {
  const creds = loadLanhuCredentials(config, options.env);
  return new LanhuClient({
    cookie: creds.cookie,
    cookiePathHint: config.credentials.lanhuEnv,
    cacheDir: config.paths.cacheDir,
    timeoutMs: options.timeoutMs,
    logger: options.logger,
  });
}
