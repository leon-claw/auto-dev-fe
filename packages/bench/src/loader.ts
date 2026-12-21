import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { AdfError, EXIT_ARG_ERROR, EXIT_ERROR } from "@adf/core";
import {
  type CaseFile,
  CaseFileSchema,
  type ExpectFile,
  ExpectFileSchema,
} from "./schemas.js";

export interface CaseSummary {
  id: string;
  title: string;
  kind: string;
  dir: string;
  caseFile: string;
  expectFile: string;
  hasExpect: boolean;
  repos: string[];
}

export interface LoadedCase {
  dir: string;
  caseFilePath: string;
  expectFilePath: string;
  caseFile: CaseFile;
  expectFile: ExpectFile;
  requirementFile?: string;
  assetFiles: string[];
}

function parseYamlFile(filePath: string, label: string): unknown {
  if (!fs.existsSync(filePath)) {
    throw new AdfError("CASE_FILE_MISSING", `缺少 ${label}: ${filePath}`, {
      exitCode: EXIT_ERROR,
      hint: `请确认用例目录下存在 ${path.basename(filePath)}`,
    });
  }
  const raw = fs.readFileSync(filePath, "utf8");
  try {
    return YAML.parse(raw);
  } catch (err) {
    throw new AdfError("CASE_INVALID", `${label} YAML 语法错误: ${filePath}`, {
      exitCode: EXIT_ARG_ERROR,
      cause: err,
    });
  }
}

export function resolveCaseDir(casesDir: string, caseIdOrDir: string): string {
  const direct = path.resolve(caseIdOrDir);
  if (fs.existsSync(path.join(direct, "case.yaml"))) {
    return direct;
  }

  const byId = path.resolve(casesDir, caseIdOrDir);
  if (fs.existsSync(path.join(byId, "case.yaml"))) {
    return byId;
  }

  throw new AdfError("CASE_NOT_FOUND", `找不到测试用例: ${caseIdOrDir}`, {
    exitCode: EXIT_ERROR,
    hint: `请检查用例目录 ${path.resolve(casesDir)}（或通过 --cases-dir / ADF_CASES_DIR 指定）`,
  });
}

export function listCases(casesDir: string): CaseSummary[] {
  const root = path.resolve(casesDir);
  if (!fs.existsSync(root)) {
    return [];
  }

  const entries = fs.readdirSync(root, { withFileTypes: true });
  const list: CaseSummary[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    const caseFilePath = path.join(dir, "case.yaml");
    if (!fs.existsSync(caseFilePath)) continue;

    const raw = parseYamlFile(caseFilePath, "case.yaml");
    const parsed = CaseFileSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AdfError("CASE_INVALID", `case.yaml 校验失败: ${caseFilePath}`, {
        exitCode: EXIT_ARG_ERROR,
        details: parsed.error.issues,
      });
    }

    const expectFilePath = path.join(dir, "expect.yaml");
    list.push({
      id: parsed.data.id,
      title: parsed.data.title,
      kind: parsed.data.kind,
      dir,
      caseFile: caseFilePath,
      expectFile: expectFilePath,
      hasExpect: fs.existsSync(expectFilePath),
      repos: parsed.data.repos.map((r) => r.name),
    });
  }

  return list.sort((a, b) => a.id.localeCompare(b.id));
}

export function loadCase(casesDir: string, caseIdOrDir: string): LoadedCase {
  const dir = resolveCaseDir(casesDir, caseIdOrDir);
  const caseFilePath = path.join(dir, "case.yaml");
  const expectFilePath = path.join(dir, "expect.yaml");

  const rawCase = parseYamlFile(caseFilePath, "case.yaml");
  const caseRes = CaseFileSchema.safeParse(rawCase);
  if (!caseRes.success) {
    throw new AdfError("CASE_INVALID", `case.yaml 校验失败: ${caseFilePath}`, {
      exitCode: EXIT_ARG_ERROR,
      details: caseRes.error.issues,
    });
  }

  const rawExpect = parseYamlFile(expectFilePath, "expect.yaml");
  const expectRes = ExpectFileSchema.safeParse(rawExpect);
  if (!expectRes.success) {
    throw new AdfError("CASE_INVALID", `expect.yaml 校验失败: ${expectFilePath}`, {
      exitCode: EXIT_ARG_ERROR,
      details: expectRes.error.issues,
    });
  }

  const declaredRepos = new Set(caseRes.data.repos.map((r) => r.name));
  const unknownRepos = Object.keys(expectRes.data.repos).filter((r) => !declaredRepos.has(r));
  if (unknownRepos.length > 0) {
    throw new AdfError(
      "CASE_INVALID",
      `expect.yaml 引用了未在 case.yaml 中声明的仓库: ${unknownRepos.join(", ")}`,
      { exitCode: EXIT_ARG_ERROR },
    );
  }

  const requirementFile = caseRes.data.requirement
    ? path.resolve(dir, caseRes.data.requirement)
    : undefined;
  const assetFiles = caseRes.data.assets.map((a) => path.resolve(dir, a));

  return {
    dir,
    caseFilePath,
    expectFilePath,
    caseFile: caseRes.data,
    expectFile: expectRes.data,
    requirementFile,
    assetFiles,
  };
}
