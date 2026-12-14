import fs from "node:fs";
import YAML from "yaml";
import { z } from "zod";
import { ConfigError } from "./errors.js";

export const RepoOverrideEntrySchema = z
  .object({
    aliases: z.array(z.string().min(1)).optional(),
    domains: z.array(z.string().min(1)).optional(),
    dev: z
      .object({
        cmd: z.string().min(1).optional(),
        port: z.number().int().min(1).max(65535).optional(),
        mode: z.string().min(1).optional(),
      })
      .optional(),
    login: z
      .object({
        profile: z.string().min(1).optional(),
      })
      .optional(),
    checks: z.array(z.string().min(1)).optional(),
  })
  .strict();

export const ReposOverrideSchema = z.record(z.string(), RepoOverrideEntrySchema);

export type RepoOverrideEntry = z.infer<typeof RepoOverrideEntrySchema>;
export type ReposOverrideMap = z.infer<typeof ReposOverrideSchema>;

export function loadReposOverride(overridePath: string): ReposOverrideMap {
  if (!fs.existsSync(overridePath)) {
    return {};
  }

  let rawText: string;
  try {
    rawText = fs.readFileSync(overridePath, "utf8");
  } catch (error) {
    throw new ConfigError("REPOS_OVERRIDE_READ_FAILED", `无法读取仓库覆盖文件: ${overridePath}`, {
      exitCode: 3,
      hint: "请检查 repos.override.yaml 文件权限",
      cause: error,
    });
  }

  let rawYaml: unknown;
  try {
    rawYaml = YAML.parse(rawText);
  } catch (error) {
    throw new ConfigError("REPOS_OVERRIDE_INVALID", `repos.override.yaml 语法错误: ${overridePath}`, {
      exitCode: 2,
      hint: "请检查 YAML 缩进和语法",
      cause: error,
    });
  }

  if (rawYaml === null || rawYaml === undefined) {
    return {};
  }

  const result = ReposOverrideSchema.safeParse(rawYaml);
  if (!result.success) {
    throw new ConfigError("REPOS_OVERRIDE_INVALID", `repos.override.yaml 校验失败: ${overridePath}`, {
      exitCode: 2,
      hint: "请对照 docs/DESIGN.md §7.2 检查覆盖字段",
      details: result.error.issues,
    });
  }

  return result.data;
}
