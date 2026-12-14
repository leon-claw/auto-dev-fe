import path from "node:path";
import {
  AdfError,
  execCommand,
  type ExecCommandResult,
  EXIT_ARG_ERROR,
  EXIT_ERROR,
  EXIT_USER_ACTION,
} from "@adf/core";
import { resolveWecomCliBin } from "../bin-resolve.js";
import { type ParsedWecomDocUrl, parseWecomDocUrl } from "./parse.js";

export type ExecRunner = (
  cmd: string,
  args: string[],
  options?: { timeoutMs?: number },
) => Promise<ExecCommandResult>;

export interface WecomAuthStatus {
  authorized: boolean;
  status: string;
  raw: string;
}

export interface WecomDocResult {
  docid: string;
  kind: ParsedWecomDocUrl["kind"];
  url?: string;
  title?: string;
  version?: string | number;
  creator?: string;
  markdownPath?: string;
  raw: unknown;
}

export interface WecomClientOptions {
  binPath?: string;
  timeoutMs?: number;
  execImpl?: ExecRunner;
}

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

function mapWecomError(combinedOutput: string, parsedJson: unknown): AdfError | null {
  const errcode =
    typeof parsedJson === "object" && parsedJson !== null && "errcode" in parsedJson
      ? Number((parsedJson as Record<string, unknown>).errcode)
      : undefined;

  if (errcode === 851008 || /851008|partial no authorization/i.test(combinedOutput)) {
    return new AdfError(
      "WECOM_851008",
      "机器人缺少企业微信文档读取权限（errcode 851008: partial no authorization）",
      {
        exitCode: EXIT_USER_ACTION,
        hint: "需在企业微信「工作台 → 智能机器人」中为该机器人申请「搜索与获取文档内容」权限",
      },
    );
  }

  if (errcode === 851003 || /851003|no authority/i.test(combinedOutput)) {
    return new AdfError("WECOM_851003", "机器人无文档访问权限（errcode 851003: no authority）", {
      exitCode: EXIT_USER_ACTION,
      hint: "请确认机器人权限配置及文档可见范围",
    });
  }

  if (errcode === 853004 || /853004|\bunauthorized\b|not authorized/i.test(combinedOutput)) {
    return new AdfError("WECOM_UNAUTHORIZED", "企业微信 CLI 未授权或 Token 已失效", {
      exitCode: EXIT_USER_ACTION,
      hint: "请运行 wecom-cli auth init 扫码完成授权",
    });
  }

  if (errcode === 301085 || /301085|invalid docid/i.test(combinedOutput)) {
    return new AdfError("WECOM_INVALID_DOCID", "企业微信 docid 无效（errcode 301085）", {
      exitCode: EXIT_ARG_ERROR,
      hint: "请确认传入完整的文档链接或未截短的 docid",
    });
  }

  return null;
}

export class WecomClient {
  private readonly binPath: string;
  private readonly timeoutMs: number;
  private readonly execImpl: ExecRunner;

  constructor(options: WecomClientOptions = {}) {
    this.binPath = options.binPath ?? resolveWecomCliBin();
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.execImpl =
      options.execImpl ??
      ((cmd, args, opts) => execCommand(cmd, args, { timeoutMs: opts?.timeoutMs ?? this.timeoutMs }));
  }

  async checkAuth(timeoutMs = 8_000): Promise<WecomAuthStatus> {
    const res = await this.execImpl(this.binPath, ["auth", "show", "--status"], { timeoutMs });
    if (res.timedOut) {
      throw new AdfError("WECOM_TIMEOUT", `wecom-cli auth show 超时（>${timeoutMs}ms）`, {
        exitCode: EXIT_ERROR,
      });
    }
    const raw = `${res.stdout}\n${res.stderr}`.trim();
    const lower = raw.toLowerCase();
    const authorized = /\bauthorized\b/.test(lower) && !/\bunauthorized\b/.test(lower);
    return {
      authorized,
      status: authorized ? "authorized" : "unauthorized",
      raw,
    };
  }

  async checkDocPermission(timeoutMs = 8_000): Promise<{
    ok: boolean;
    code?: string;
    detail?: string;
    hint?: string;
  }> {
    const res = await this.execImpl(
      this.binPath,
      ["doc", "search", "--json", JSON.stringify({ keyword: "test", limit: 1 })],
      { timeoutMs },
    );

    if (res.timedOut) {
      return {
        ok: false,
        code: "WECOM_TIMEOUT",
        detail: `wecom-cli doc search 超时（>${timeoutMs}ms）`,
        hint: "请检查网络连接或稍后重试",
      };
    }

    const combined = `${res.stdout}\n${res.stderr}`.trim();
    const parsedJson = tryParseJson(res.stdout) ?? tryParseJson(res.stderr);
    const mappedErr = mapWecomError(combined, parsedJson);
    if (mappedErr) {
      return {
        ok: false,
        code: mappedErr.code,
        detail: mappedErr.message,
        ...(mappedErr.hint ? { hint: mappedErr.hint } : {}),
      };
    }

    if (res.exitCode !== 0) {
      return {
        ok: false,
        code: "WECOM_CLI_ERROR",
        detail: combined.slice(0, 200),
        hint: "请检查 wecom-cli 权限与授权状态",
      };
    }

    return { ok: true, detail: "doc permission granted" };
  }

  async getDoc(
    urlOrDocId: string,
    options: { contentType?: "markdown" | "text" | "ooxml"; timeoutMs?: number } = {},
  ): Promise<WecomDocResult> {
    const parsed = parseWecomDocUrl(urlOrDocId);
    const contentType = options.contentType ?? "markdown";
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;

    if (parsed.kind !== "doc") {
      throw new AdfError(
        "WECOM_UNSUPPORTED_DOC_KIND",
        `当前最小封装仅支持在线文档/流程图/脑图（/doc/），收到类型: ${parsed.kind}`,
        {
          exitCode: EXIT_ARG_ERROR,
          hint: "完整智能文档/表格读取将在 P3 阶段支持",
        },
      );
    }

    const payload = JSON.stringify({
      docid: parsed.docid,
      content_type: contentType,
    });

    const res = await this.execImpl(
      this.binPath,
      ["doc", "contents", "get", "--json", payload],
      { timeoutMs },
    );

    if (res.timedOut) {
      throw new AdfError("WECOM_TIMEOUT", `wecom-cli 获取文档超时（>${timeoutMs}ms）`, {
        exitCode: EXIT_ERROR,
        hint: "请检查网络连接或稍后重试",
      });
    }

    const combined = `${res.stdout}\n${res.stderr}`.trim();
    const parsedJson = tryParseJson(res.stdout) ?? tryParseJson(res.stderr);
    const mappedErr = mapWecomError(combined, parsedJson);
    if (mappedErr) {
      throw mappedErr;
    }

    if (res.exitCode !== 0) {
      throw new AdfError(
        "WECOM_CLI_ERROR",
        `wecom-cli 执行失败（exit=${res.exitCode}）: ${combined.slice(0, 300)}`,
        {
          exitCode: EXIT_ERROR,
          hint: "请运行 adf doctor 检查企业微信授权和权限状态",
        },
      );
    }

    const obj =
      typeof parsedJson === "object" && parsedJson !== null
        ? (parsedJson as Record<string, unknown>)
        : {};
    const filePathRaw =
      (typeof obj.file_path === "string" && obj.file_path) ||
      (typeof obj.filePath === "string" && obj.filePath) ||
      (typeof obj.content_file === "string" && obj.content_file) ||
      (typeof obj.path === "string" && obj.path) ||
      undefined;

    return {
      docid: parsed.docid,
      kind: parsed.kind,
      ...(parsed.url ? { url: parsed.url } : {}),
      ...(typeof obj.title === "string" ? { title: obj.title } : {}),
      ...(typeof obj.version === "string" || typeof obj.version === "number"
        ? { version: obj.version }
        : {}),
      ...(typeof obj.creator === "string" ? { creator: obj.creator } : {}),
      ...(filePathRaw ? { markdownPath: path.resolve(filePathRaw) } : {}),
      raw: parsedJson ?? combined,
    };
  }
}

export function createWecomClient(options: WecomClientOptions = {}): WecomClient {
  return new WecomClient(options);
}
