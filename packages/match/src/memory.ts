import fs from "node:fs";
import path from "node:path";
import { type ResolvedAdfConfig } from "@adf/config";
import { appendJsonl, ensureDir, readJsonFile, writeJsonFile } from "@adf/core";
import {
  type LanhuRepoMap,
  LanhuRepoMapSchema,
  type MatchRecord,
  MatchRecordSchema,
  type ModulePrior,
  ModulePriorSchema,
} from "./schemas.js";

export function getMemoryPaths(memoryDir: string): {
  matchesFile: string;
  modulePriorFile: string;
  lanhuRepoFile: string;
} {
  const abs = path.resolve(memoryDir);
  return {
    matchesFile: path.join(abs, "matches.jsonl"),
    modulePriorFile: path.join(abs, "module-prior.json"),
    lanhuRepoFile: path.join(abs, "lanhu-repo.json"),
  };
}

export function loadMatchRecords(memoryDir: string): MatchRecord[] {
  const { matchesFile } = getMemoryPaths(memoryDir);
  if (!fs.existsSync(matchesFile)) return [];

  const records: MatchRecord[] = [];
  const raw = fs.readFileSync(matchesFile, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = MatchRecordSchema.safeParse(JSON.parse(trimmed));
      if (parsed.success) {
        records.push(parsed.data);
      }
    } catch {
      // skip malformed line
    }
  }
  return records;
}

export function rebuildModulePrior(records: readonly MatchRecord[]): ModulePrior {
  const byProduct: ModulePrior["byProduct"] = {};
  const byProject: ModulePrior["byProject"] = {};
  const byModule: ModulePrior["byModule"] = {};

  const bump = (
    table: Record<string, { total: number; repos: Record<string, number> }>,
    key: string | undefined,
    repo: string,
  ): void => {
    const clean = key?.trim();
    if (!clean) return;
    const bucket = table[clean] ?? { total: 0, repos: {} };
    bucket.total += 1;
    bucket.repos[repo] = (bucket.repos[repo] ?? 0) + 1;
    table[clean] = bucket;
  };

  for (const r of records) {
    bump(byProduct, r.productName ?? (r.product ? String(r.product) : undefined), r.repo);
    bump(byProject, r.projectName ?? (r.project ? String(r.project) : undefined), r.repo);
    bump(byModule, r.moduleName ?? (r.module ? String(r.module) : undefined), r.repo);
  }

  return {
    updatedAt: new Date().toISOString(),
    recordCount: records.length,
    byProduct,
    byProject,
    byModule,
  };
}

export function loadModulePrior(memoryDir: string): ModulePrior | null {
  const { modulePriorFile } = getMemoryPaths(memoryDir);
  if (!fs.existsSync(modulePriorFile)) {
    const records = loadMatchRecords(memoryDir);
    if (records.length === 0) return null;
    return rebuildModulePrior(records);
  }
  try {
    return readJsonFile(modulePriorFile, ModulePriorSchema);
  } catch {
    return null;
  }
}

export function loadLanhuRepoMap(memoryDir: string): LanhuRepoMap {
  const { lanhuRepoFile } = getMemoryPaths(memoryDir);
  if (!fs.existsSync(lanhuRepoFile)) return {};
  try {
    return readJsonFile(lanhuRepoFile, LanhuRepoMapSchema);
  } catch {
    return {};
  }
}

export interface ConfirmMatchResult {
  record: MatchRecord;
  matchesFile: string;
  modulePriorFile: string;
  lanhuRepoFile: string;
  totalRecords: number;
}

export function saveConfirmedMatch(
  config: ResolvedAdfConfig,
  recordInput: Omit<MatchRecord, "at"> & { at?: string },
): ConfirmMatchResult {
  const memoryDir = config.paths.memoryDir;
  ensureDir(memoryDir);
  const { matchesFile, modulePriorFile, lanhuRepoFile } = getMemoryPaths(memoryDir);

  const record: MatchRecord = MatchRecordSchema.parse({
    ...recordInput,
    at: recordInput.at ?? new Date().toISOString(),
  });

  appendJsonl(matchesFile, record);

  const allRecords = loadMatchRecords(memoryDir);
  const prior = rebuildModulePrior(allRecords);
  writeJsonFile(modulePriorFile, prior);

  const lanhuMap = loadLanhuRepoMap(memoryDir);
  if (record.lanhuPids && record.lanhuPids.length > 0) {
    for (const pid of record.lanhuPids) {
      lanhuMap[pid] = record.repo;
    }
    writeJsonFile(lanhuRepoFile, lanhuMap);
  }

  return {
    record,
    matchesFile,
    modulePriorFile,
    lanhuRepoFile,
    totalRecords: allRecords.length,
  };
}
