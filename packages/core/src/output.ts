import { type AdfExitCode, toAdfError } from "./errors.js";
import { redactObject, redactString } from "./redact.js";

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    hint?: string;
    details?: unknown;
  };
}

export interface OutputOptions {
  md?: boolean;
  stream?: Pick<NodeJS.WriteStream, "write">;
  extraSecrets?: readonly string[];
}

export function formatErrorEnvelope(
  err: unknown,
  extraSecrets: readonly string[] = [],
): { envelope: ErrorEnvelope; exitCode: AdfExitCode } {
  const adfErr = toAdfError(err);
  const errorBody: ErrorEnvelope["error"] = {
    code: adfErr.code,
    message: redactString(adfErr.message, extraSecrets),
  };
  if (adfErr.hint) {
    errorBody.hint = redactString(adfErr.hint, extraSecrets);
  }
  if (adfErr.details !== undefined) {
    errorBody.details = redactObject(adfErr.details, extraSecrets);
  }
  return {
    envelope: { error: errorBody },
    exitCode: adfErr.exitCode,
  };
}

export function formatErrorMarkdown(envelope: ErrorEnvelope): string {
  const lines = [`## 错误：\`${envelope.error.code}\``, "", envelope.error.message];
  if (envelope.error.hint) {
    lines.push("", `> **提示**：${envelope.error.hint}`);
  }
  if (envelope.error.details !== undefined) {
    lines.push("", "```json", JSON.stringify(envelope.error.details, null, 2), "```");
  }
  return `${lines.join("\n")}\n`;
}

export function printJson(data: unknown, options: OutputOptions = {}): void {
  const stream = options.stream ?? process.stdout;
  const safeData = options.extraSecrets?.length
    ? redactObject(data, options.extraSecrets)
    : data;
  stream.write(`${JSON.stringify(safeData, null, 2)}\n`);
}

export function printMarkdown(markdown: string, options: OutputOptions = {}): void {
  const stream = options.stream ?? process.stdout;
  const safeText = options.extraSecrets?.length
    ? redactString(markdown, options.extraSecrets)
    : markdown;
  const normalized = safeText.endsWith("\n") ? safeText : `${safeText}\n`;
  stream.write(normalized);
}

export function printResult<T>(
  data: T,
  toMarkdown: (data: T) => string,
  options: OutputOptions = {},
): void {
  if (options.md) {
    printMarkdown(toMarkdown(data), options);
  } else {
    printJson(data, options);
  }
}

export function printError(err: unknown, options: OutputOptions = {}): AdfExitCode {
  const { envelope, exitCode } = formatErrorEnvelope(err, options.extraSecrets);
  if (options.md) {
    printMarkdown(formatErrorMarkdown(envelope), options);
  } else {
    printJson(envelope, options);
  }
  return exitCode;
}
