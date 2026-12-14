import fs from "node:fs";
import { z } from "zod";
import { type ResolvedAdfConfig } from "./config.js";
import { ConfigError } from "./errors.js";

export const ZentaoCredentialsSchema = z.object({
  url: z.string().url(),
  username: z.string().min(1),
  password: z.string().min(1),
});

export type ZentaoCredentials = z.infer<typeof ZentaoCredentialsSchema>;

const EnvJsonSchema = z
  .object({
    zentao: z
      .object({
        url: z.string().optional(),
        username: z.string().optional(),
        password: z.string().optional(),
      })
      .optional(),
  })
  .passthrough();

export function parseDotEnv(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const cleanLine = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eqIndex = cleanLine.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = cleanLine.slice(0, eqIndex).trim();
    let value = cleanLine.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

function readEnvJsonZentao(envJsonPath: string): {
  url?: string;
  username?: string;
  password?: string;
} {
  if (!fs.existsSync(envJsonPath)) {
    return {};
  }

  let rawText: string;
  try {
    rawText = fs.readFileSync(envJsonPath, "utf8");
  } catch (error) {
    throw new ConfigError("ZENTAO_CREDENTIALS_READ_FAILED", `无法读取凭证文件: ${envJsonPath}`, {
      exitCode: 3,
      hint: `请检查 ${envJsonPath} 的读取权限，或通过环境变量 ADF_ZENTAO_URL / ADF_ZENTAO_USERNAME / ADF_ZENTAO_PASSWORD 提供凭证`,
      cause: error,
    });
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(rawText);
  } catch (error) {
    throw new ConfigError("ZENTAO_CREDENTIALS_INVALID", `凭证文件 JSON 解析失败: ${envJsonPath}`, {
      exitCode: 3,
      hint: `请检查 ${envJsonPath} 的 JSON 格式`,
      cause: error,
    });
  }

  const parsed = EnvJsonSchema.safeParse(parsedRaw);
  if (!parsed.success) {
    return {};
  }
  return parsed.data.zentao ?? {};
}

export function loadZentaoCredentials(
  config: ResolvedAdfConfig,
  env: NodeJS.ProcessEnv = process.env,
): ZentaoCredentials {
  const envUrl = env.ADF_ZENTAO_URL?.trim();
  const envUser = env.ADF_ZENTAO_USERNAME?.trim();
  const envPass = env.ADF_ZENTAO_PASSWORD?.trim();

  const fileCreds =
    envUrl && envUser && envPass ? {} : readEnvJsonZentao(config.credentials.envJson);

  const url = (envUrl || fileCreds.url || "").trim().replace(/\/+$/, "");
  const username = (envUser || fileCreds.username || "").trim();
  const password = (envPass || fileCreds.password || "").trim();

  if (!url || !username || !password) {
    const missing: string[] = [];
    if (!url) missing.push("url");
    if (!username) missing.push("username");
    if (!password) missing.push("password");

    throw new ConfigError(
      "ZENTAO_CREDENTIALS_MISSING",
      `缺少禅道登录凭证字段: ${missing.join(", ")}`,
      {
        exitCode: 3,
        hint: `请设置环境变量 ADF_ZENTAO_URL / ADF_ZENTAO_USERNAME / ADF_ZENTAO_PASSWORD，或在 ${config.credentials.envJson} 中配置 zentao 对象`,
      },
    );
  }

  const checked = ZentaoCredentialsSchema.safeParse({ url, username, password });
  if (!checked.success) {
    throw new ConfigError("ZENTAO_CREDENTIALS_INVALID", "禅道凭证格式不合法（请检查 URL 格式）", {
      exitCode: 3,
      hint: `请检查环境变量或 ${config.credentials.envJson} 中的 zentao.url`,
    });
  }

  return checked.data;
}

export interface LanhuCredentials {
  cookie: string;
  source: "env" | "file";
}

export function loadLanhuCredentials(
  config: ResolvedAdfConfig,
  env: NodeJS.ProcessEnv = process.env,
): LanhuCredentials {
  const envCookie = env.LANHU_COOKIE?.trim();
  if (envCookie) {
    return { cookie: envCookie, source: "env" };
  }

  const lanhuEnvPath = config.credentials.lanhuEnv;
  if (fs.existsSync(lanhuEnvPath)) {
    let content: string;
    try {
      content = fs.readFileSync(lanhuEnvPath, "utf8");
    } catch (error) {
      throw new ConfigError("LANHU_CREDENTIALS_MISSING", `无法读取蓝湖凭证文件: ${lanhuEnvPath}`, {
        exitCode: 3,
        hint: `请检查 ${lanhuEnvPath} 权限，或通过环境变量 LANHU_COOKIE 提供 Cookie`,
        cause: error,
      });
    }
    const parsed = parseDotEnv(content);
    const fileCookie = parsed.LANHU_COOKIE?.trim();
    if (fileCookie) {
      return { cookie: fileCookie, source: "file" };
    }
  }

  throw new ConfigError("LANHU_CREDENTIALS_MISSING", "未找到蓝湖 LANHU_COOKIE 凭证", {
    exitCode: 3,
    hint: `请设置环境变量 LANHU_COOKIE，或在 ${lanhuEnvPath} 中配置 LANHU_COOKIE`,
  });
}
