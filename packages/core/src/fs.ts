import fs from "node:fs";
import path from "node:path";
import { type ZodType, type ZodTypeDef } from "zod";
import { AdfError, EXIT_ERROR } from "./errors.js";

export function ensureDir(dirPath: string, mode?: number): string {
  const abs = path.resolve(dirPath);
  fs.mkdirSync(abs, { recursive: true, mode });
  return abs;
}

export function readJsonFile<T>(
  filePath: string,
  schema: ZodType<T, ZodTypeDef, unknown>,
): T {
  const abs = path.resolve(filePath);
  let rawText: string;
  try {
    rawText = fs.readFileSync(abs, "utf8");
  } catch (error) {
    throw new AdfError("FILE_READ_FAILED", `无法读取 JSON 文件: ${abs}`, {
      exitCode: EXIT_ERROR,
      cause: error,
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new AdfError("JSON_PARSE_FAILED", `JSON 解析失败: ${abs}`, {
      exitCode: EXIT_ERROR,
      cause: error,
    });
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new AdfError("JSON_SCHEMA_INVALID", `JSON 结构校验失败: ${abs}`, {
      exitCode: EXIT_ERROR,
      details: result.error.issues,
    });
  }

  return result.data;
}

export function writeJsonFile(filePath: string, data: unknown, mode?: number): string {
  const abs = path.resolve(filePath);
  ensureDir(path.dirname(abs));
  const tmpFile = `${abs}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, `${JSON.stringify(data, null, 2)}\n`, {
    encoding: "utf8",
    mode,
  });
  fs.renameSync(tmpFile, abs);
  if (mode !== undefined) {
    fs.chmodSync(abs, mode);
  }
  return abs;
}

export function appendJsonl(filePath: string, record: unknown): string {
  const abs = path.resolve(filePath);
  ensureDir(path.dirname(abs));
  fs.appendFileSync(abs, `${JSON.stringify(record)}\n`, "utf8");
  return abs;
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new AdfError("TIMEOUT", `${label} 超时（>${timeoutMs}ms）`, {
          exitCode: EXIT_ERROR,
          hint: "请检查网络连接或稍后重试",
        }),
      );
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
