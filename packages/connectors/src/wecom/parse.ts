import { AdfError, EXIT_ARG_ERROR } from "@adf/core";

export type WecomDocKind = "doc" | "smartpage" | "sheet" | "smartsheet";

export interface ParsedWecomDocUrl {
  rawInput: string;
  docid: string;
  kind: WecomDocKind;
  url?: string;
}

const PATH_KIND_PATTERNS: Array<{ re: RegExp; kind: WecomDocKind }> = [
  { re: /\/(?:doc|flowchart|mind)\/([^/?#]+)/i, kind: "doc" },
  { re: /\/smartpage\/([^/?#]+)/i, kind: "smartpage" },
  { re: /\/smartsheet\/([^/?#]+)/i, kind: "smartsheet" },
  { re: /\/sheet\/([^/?#]+)/i, kind: "sheet" },
];

export function parseWecomDocUrl(input: string): ParsedWecomDocUrl {
  const rawInput = input.trim();
  if (!rawInput) {
    throw new AdfError("WECOM_INVALID_URL", "企业微信文档链接或 docid 不能为空", {
      exitCode: EXIT_ARG_ERROR,
    });
  }

  if (/^https?:\/\//i.test(rawInput)) {
    let parsed: URL;
    try {
      parsed = new URL(rawInput);
    } catch {
      throw new AdfError("WECOM_INVALID_URL", `不合法的企业微信文档链接: ${rawInput}`, {
        exitCode: EXIT_ARG_ERROR,
      });
    }

    for (const { re, kind } of PATH_KIND_PATTERNS) {
      const m = re.exec(parsed.pathname);
      if (m?.[1]) {
        const docid = m[1];
        const finalKind: WecomDocKind =
          docid.startsWith("a1_") || docid.startsWith("b1_") ? "smartpage" : kind;
        return {
          rawInput,
          docid,
          kind: finalKind,
          url: rawInput,
        };
      }
    }

    throw new AdfError(
      "WECOM_INVALID_URL",
      `无法从链接中解析企业微信 docid: ${rawInput}`,
      {
        exitCode: EXIT_ARG_ERROR,
        hint: "支持 /doc/<docid>、/flowchart/<docid>、/mind/<docid>、/smartpage/<docid>、/sheet/<docid>、/smartsheet/<docid>",
      },
    );
  }

  // Raw docid passed directly (never truncate)
  const docid = rawInput.split("?")[0]?.trim() ?? "";
  if (!docid) {
    throw new AdfError("WECOM_INVALID_URL", `无效的 docid: ${rawInput}`, {
      exitCode: EXIT_ARG_ERROR,
    });
  }
  const kind: WecomDocKind =
    docid.startsWith("a1_") || docid.startsWith("b1_") ? "smartpage" : "doc";
  return { rawInput, docid, kind };
}
