import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { AdfError, EXIT_ARG_ERROR, EXIT_ERROR } from "./errors.js";
import { ensureDir, readJsonFile, writeJsonFile } from "./fs.js";

export const RUN_STAGES = [
  "fetched",
  "matched",
  "workspace_ready",
  "fixing",
  "verifying",
  "awaiting_review",
  "committed",
  "written_back",
  "failed",
] as const;

export const RunStageSchema = z.enum(RUN_STAGES);
export type RunStage = z.infer<typeof RunStageSchema>;

export const RunHistoryEntrySchema = z.object({
  stage: RunStageSchema,
  at: z.string(),
  note: z.string().optional(),
});

export type RunHistoryEntry = z.infer<typeof RunHistoryEntrySchema>;

export const RunStateSchema = z.object({
  runId: z.string(),
  type: z.string(),
  ref: z.string(),
  stage: RunStageSchema,
  repo: z.string().optional(),
  worktree: z.string().optional(),
  branch: z.string().optional(),
  startedAt: z.string(),
  updatedAt: z.string(),
  runDir: z.string(),
  stateFile: z.string(),
  history: z.array(RunHistoryEntrySchema),
});

export type RunState = z.infer<typeof RunStateSchema>;

function sanitizeToken(raw: string, label: string): string {
  const clean = raw.trim().replace(/[^a-zA-Z0-9._-]/g, "-");
  if (!clean || clean.includes("..")) {
    throw new AdfError("INVALID_ARGUMENT", `${label} 不合法: ${raw}`, {
      exitCode: EXIT_ARG_ERROR,
    });
  }
  return clean;
}

function formatRunTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}T${pad(date.getHours())}${pad(date.getMinutes())}`;
}

export interface RunArtifacts {
  inputDir: string;
  attachmentsDir: string;
  shotsDir: string;
  bugJson: string;
  bugMd: string;
  visualJson: string;
  matchJson: string;
  diffPatch: string;
  checksJson: string;
  devLog: string;
  reportMd: string;
}

export function getRunArtifactPaths(runDir: string): RunArtifacts {
  const abs = path.resolve(runDir);
  return {
    inputDir: path.join(abs, "input"),
    attachmentsDir: path.join(abs, "input", "attachments"),
    shotsDir: path.join(abs, "shots"),
    bugJson: path.join(abs, "input", "bug.json"),
    bugMd: path.join(abs, "input", "bug.md"),
    visualJson: path.join(abs, "input", "visual.json"),
    matchJson: path.join(abs, "match.json"),
    diffPatch: path.join(abs, "diff.patch"),
    checksJson: path.join(abs, "checks.json"),
    devLog: path.join(abs, "dev.log"),
    reportMd: path.join(abs, "report.md"),
  };
}

export interface RunDetailResult {
  state: RunState;
  artifacts: RunArtifacts;
  existingArtifacts: string[];
}

export function initRun(
  runsDir: string,
  type: string,
  ref: string,
  options: { runId?: string; note?: string } = {},
): RunDetailResult {
  const cleanType = sanitizeToken(type, "type");
  const cleanRef = sanitizeToken(ref, "ref");
  const baseRunId = options.runId
    ? sanitizeToken(options.runId, "runId")
    : `${cleanType}-${cleanRef}-${formatRunTimestamp()}`;

  let runId = baseRunId;
  let runDir = path.join(path.resolve(runsDir), runId);
  let suffix = 1;
  while (fs.existsSync(runDir) && !options.runId) {
    suffix += 1;
    runId = `${baseRunId}-${suffix}`;
    runDir = path.join(path.resolve(runsDir), runId);
  }

  const artifacts = getRunArtifactPaths(runDir);
  ensureDir(runDir);
  ensureDir(artifacts.inputDir);
  ensureDir(artifacts.attachmentsDir);
  ensureDir(artifacts.shotsDir);

  const now = new Date().toISOString();
  const stateFile = path.join(runDir, "state.json");
  const state: RunState = {
    runId,
    type: cleanType,
    ref: cleanRef,
    stage: "fetched",
    startedAt: now,
    updatedAt: now,
    runDir,
    stateFile,
    history: [
      {
        stage: "fetched",
        at: now,
        ...(options.note ? { note: options.note } : { note: "run initialized" }),
      },
    ],
  };

  writeJsonFile(stateFile, state);

  return {
    state,
    artifacts,
    existingArtifacts: [stateFile],
  };
}

export function getOrUpdateRunStatus(
  runsDir: string,
  runId: string,
  update?: {
    stage?: string;
    repo?: string;
    worktree?: string;
    branch?: string;
    note?: string;
  },
): RunDetailResult {
  const cleanRunId = sanitizeToken(runId, "runId");
  const runDir = path.join(path.resolve(runsDir), cleanRunId);
  const stateFile = path.join(runDir, "state.json");

  if (!fs.existsSync(stateFile)) {
    throw new AdfError("RUN_NOT_FOUND", `未找到任务状态文件: ${stateFile}`, {
      exitCode: EXIT_ERROR,
      hint: "请先运行 adf run init <type> <ref> 创建任务目录",
    });
  }

  const state = readJsonFile(stateFile, RunStateSchema);
  let mutated = false;

  if (update?.stage) {
    const parsedStage = RunStageSchema.safeParse(update.stage);
    if (!parsedStage.success) {
      throw new AdfError(
        "INVALID_RUN_STAGE",
        `无效的 stage: ${update.stage}（允许值: ${RUN_STAGES.join(", ")}）`,
        { exitCode: EXIT_ARG_ERROR },
      );
    }
    const now = new Date().toISOString();
    state.stage = parsedStage.data;
    state.updatedAt = now;
    state.history.push({
      stage: parsedStage.data,
      at: now,
      ...(update.note ? { note: update.note } : {}),
    });
    mutated = true;
  }

  if (update?.repo !== undefined) {
    state.repo = update.repo;
    state.updatedAt = new Date().toISOString();
    mutated = true;
  }
  if (update?.worktree !== undefined) {
    state.worktree = path.resolve(update.worktree);
    state.updatedAt = new Date().toISOString();
    mutated = true;
  }
  if (update?.branch !== undefined) {
    state.branch = update.branch;
    state.updatedAt = new Date().toISOString();
    mutated = true;
  }

  if (mutated) {
    writeJsonFile(stateFile, state);
  }

  const artifacts = getRunArtifactPaths(runDir);
  const checkFiles = [
    stateFile,
    artifacts.bugJson,
    artifacts.bugMd,
    artifacts.visualJson,
    artifacts.matchJson,
    artifacts.diffPatch,
    artifacts.checksJson,
    artifacts.devLog,
    artifacts.reportMd,
  ];
  const existingArtifacts = checkFiles.filter((f) => fs.existsSync(f));

  return {
    state,
    artifacts,
    existingArtifacts,
  };
}
