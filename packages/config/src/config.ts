import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { ConfigError } from "./errors.js";
import {
  type AdfPaths,
  buildAdfPaths,
  DEFAULT_BROWSER_DIR,
  DEFAULT_CACHE_DIR,
  DEFAULT_CONFIG_PATH,
  DEFAULT_ENV_JSON_PATH,
  DEFAULT_LANHU_ENV_PATH,
  DEFAULT_WORKSPACE_ROOT,
  expandHome,
} from "./paths.js";

export const AdfConfigFileSchema = z
  .object({
    workspaceRoot: z.string().min(1).optional(),
    dataDir: z.string().min(1).optional(),
    casesDir: z.string().min(1).optional(),
    cacheDir: z.string().min(1).optional(),
    browserDir: z.string().min(1).optional(),
    credentials: z
      .object({
        envJson: z.string().min(1).optional(),
        lanhuEnv: z.string().min(1).optional(),
      })
      .optional(),
    zentao: z
      .object({
        me: z.string().min(1).nullable().optional(),
      })
      .optional(),
    fixBug: z
      .object({
        maxVerifyRounds: z.number().int().min(1).max(20).optional(),
      })
      .optional(),
  })
  .strict();

export type AdfConfigFile = z.infer<typeof AdfConfigFileSchema>;

export interface ResolvedAdfConfig {
  configFile: string;
  configExists: boolean;
  workspaceRoot: string;
  dataDir: string;
  credentials: {
    envJson: string;
    lanhuEnv: string;
  };
  zentao: {
    me: string | null;
  };
  fixBug: {
    maxVerifyRounds: number;
  };
  paths: AdfPaths;
}

export interface LoadConfigOptions {
  configPath?: string;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

export function loadConfig(options: LoadConfigOptions = {}): ResolvedAdfConfig {
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const configFile = expandHome(
    options.configPath ?? env.ADF_CONFIG_PATH ?? DEFAULT_CONFIG_PATH,
    homeDir,
  );

  let parsed: AdfConfigFile = {};
  let configExists = false;

  if (fs.existsSync(configFile)) {
    configExists = true;
    let rawText: string;
    try {
      rawText = fs.readFileSync(configFile, "utf8");
    } catch (error) {
      throw new ConfigError("CONFIG_READ_FAILED", `无法读取配置文件: ${configFile}`, {
        exitCode: 3,
        hint: "请检查配置文件权限或通过 ADF_CONFIG_PATH 指定有效路径",
        cause: error,
      });
    }

    let rawYaml: unknown;
    try {
      rawYaml = YAML.parse(rawText);
    } catch (error) {
      throw new ConfigError("CONFIG_INVALID", `配置文件 YAML 语法错误: ${configFile}`, {
        exitCode: 2,
        hint: "请检查 config.yaml 格式是否正确",
        cause: error,
      });
    }

    if (rawYaml !== null && rawYaml !== undefined) {
      const result = AdfConfigFileSchema.safeParse(rawYaml);
      if (!result.success) {
        throw new ConfigError("CONFIG_INVALID", `配置文件字段校验失败: ${configFile}`, {
          exitCode: 2,
          hint: "请对照 docs/DESIGN.md §7.1 检查配置项类型和名称",
          details: result.error.issues,
        });
      }
      parsed = result.data;
    }
  }

  const workspaceRoot = expandHome(
    env.ADF_WORKSPACE_ROOT ?? parsed.workspaceRoot ?? DEFAULT_WORKSPACE_ROOT,
    homeDir,
  );
  const dataDir = expandHome(
    env.ADF_DATA_DIR ?? parsed.dataDir ?? path.join(workspaceRoot, ".adf"),
    homeDir,
  );
  const casesDir = expandHome(
    env.ADF_CASES_DIR ?? parsed.casesDir ?? path.join(dataDir, "cases"),
    homeDir,
  );
  const cacheDir = expandHome(
    env.ADF_CACHE_DIR ?? parsed.cacheDir ?? DEFAULT_CACHE_DIR,
    homeDir,
  );
  const browserDir = expandHome(
    env.ADF_BROWSER_DIR ?? parsed.browserDir ?? DEFAULT_BROWSER_DIR,
    homeDir,
  );

  const envJson = expandHome(
    env.ADF_ENV_JSON ?? parsed.credentials?.envJson ?? DEFAULT_ENV_JSON_PATH,
    homeDir,
  );
  const lanhuEnv = expandHome(
    env.ADF_LANHU_ENV ?? parsed.credentials?.lanhuEnv ?? DEFAULT_LANHU_ENV_PATH,
    homeDir,
  );

  const paths = buildAdfPaths({
    configFile,
    workspaceRoot,
    dataDir,
    casesDir,
    cacheDir,
    browserDir,
    homeDir,
  });

  return {
    configFile,
    configExists,
    workspaceRoot,
    dataDir,
    credentials: {
      envJson,
      lanhuEnv,
    },
    zentao: {
      me: parsed.zentao?.me ?? null,
    },
    fixBug: {
      maxVerifyRounds: parsed.fixBug?.maxVerifyRounds ?? 3,
    },
    paths,
  };
}
