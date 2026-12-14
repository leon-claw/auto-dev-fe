import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { type ResolvedAdfConfig } from "@adf/config";
import {
  AdfError,
  ensureDir,
  EXIT_ERROR,
  readJsonFile,
  writeJsonFile,
} from "@adf/core";
import { discoverRepos, inspectRepository, type RepoInfo } from "./repos.js";
import {
  type DevServerState,
  DevServerStateSchema,
  getDevStateFilePath,
  isProcessAlive,
  resolveWorktreeMeta,
  stopDevServerIfRunning,
} from "./worktree.js";

export function isPortOpen(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    socket.setTimeout(500);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

export function isPortFree(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen({ port, host }, () => {
      server.close(() => resolve(true));
    });
  });
}

export async function findFreePort(startPort = 5300, maxAttempts = 200): Promise<number> {
  for (let p = startPort; p < startPort + maxAttempts; p += 1) {
    if (await isPortFree(p)) {
      return p;
    }
  }
  throw new AdfError("NO_FREE_PORT", `无法从端口 ${startPort} 起找到空闲端口`, {
    exitCode: EXIT_ERROR,
  });
}

function getRepoInfoForWorktree(config: ResolvedAdfConfig, repoName: string, repoPath: string): RepoInfo {
  const index = discoverRepos(config, { refresh: false });
  return index.repos.find((r) => r.name === repoName) ?? inspectRepository(repoPath, repoName);
}

function resolveDevCommand(
  repoInfo: RepoInfo,
  port: number,
  app?: string,
): { bin: string; args: string[]; displayCmd: string; env: NodeJS.ProcessEnv } {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
    BROWSER: "none",
  };

  if (repoInfo.override?.dev?.cmd) {
    const parts = repoInfo.override.dev.cmd.trim().split(/\s+/).filter(Boolean);
    const bin = parts[0] ?? "pnpm";
    const args = parts.slice(1);
    if (!args.includes("--port") && repoInfo.type !== "nuxt") {
      args.push("--port", String(port));
    }
    if (repoInfo.override.dev.mode && !args.includes("--mode")) {
      args.push("--mode", repoInfo.override.dev.mode);
    }
    return { bin, args, displayCmd: `${bin} ${args.join(" ")}`, env };
  }

  const pm = repoInfo.packageManager === "unknown" ? "pnpm" : repoInfo.packageManager;

  // Monorepo sub-app script selection (e.g. dev:cbti or dev:<app>)
  if (app) {
    const matchedScript = repoInfo.scripts.available.find(
      (s) => s === `dev:${app}` || s === `dev:${app.replace(/-report$/, "")}`,
    );
    if (matchedScript) {
      const args =
        pm === "pnpm"
          ? [matchedScript, "--", "--port", String(port), "--host", "127.0.0.1"]
          : ["run", matchedScript, "--", "--port", String(port), "--host", "127.0.0.1"];
      return { bin: pm, args, displayCmd: `${pm} ${args.join(" ")}`, env };
    }
  }

  const baseCmd = repoInfo.scripts.dev ?? `${pm} dev`;
  const parts = baseCmd.trim().split(/\s+/).filter(Boolean);
  const bin = parts[0] ?? pm;
  const args = parts.slice(1);

  if (repoInfo.type === "nuxt") {
    args.push("--port", String(port), "--host", "127.0.0.1");
  } else {
    // pnpm forwards trailing flags directly to underlying vite script; npm needs `--`
    if (bin === "npm" && !args.includes("--")) {
      args.push("--");
    }
    args.push("--port", String(port), "--host", "127.0.0.1");
  }

  return { bin, args, displayCmd: `${bin} ${args.join(" ")}`, env };
}

function extractUrlFromDevLog(logText: string): string | null {
  // Strip ANSI escape codes
  const clean = logText.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g"), "");
  const m = /https?:\/\/(?:localhost|127\.0\.0\.1):(\d+)(\/[^\s]*)?/i.exec(clean);
  return m?.[0] ?? null;
}

export interface StartDevServerResult extends DevServerState {
  repo: string;
  taskId: string;
  worktreePath: string;
  alreadyRunning: boolean;
}

export async function startDevServer(
  config: ResolvedAdfConfig,
  taskId: string,
  options: {
    repo?: string;
    port?: number;
    app?: string;
    runId?: string;
    timeoutMs?: number;
  } = {},
): Promise<StartDevServerResult> {
  const meta = resolveWorktreeMeta(config, taskId, options.repo);
  const statePath = getDevStateFilePath(meta.worktreePath);

  if (fs.existsSync(statePath)) {
    try {
      const existing = readJsonFile(statePath, DevServerStateSchema);
      if (isProcessAlive(existing.pid) && (await isPortOpen(existing.port))) {
        return {
          ...existing,
          repo: meta.repo,
          taskId: meta.taskId,
          worktreePath: meta.worktreePath,
          alreadyRunning: true,
        };
      }
    } catch {
      // stale state file, continue
    }
    stopDevServerIfRunning(meta.worktreePath);
  }

  const repoInfo = getRepoInfoForWorktree(config, meta.repo, meta.repoPath);
  const preferredPort = options.port ?? repoInfo.override?.dev?.port;
  const port =
    preferredPort && (await isPortFree(preferredPort))
      ? preferredPort
      : await findFreePort(preferredPort ?? 5300);

  const logDir = options.runId
    ? path.join(config.paths.runsDir, options.runId)
    : path.join(config.paths.runsDir, `ws-${meta.taskId}`);
  ensureDir(logDir);
  const logPath = path.join(logDir, "dev.log");

  const { bin, args, displayCmd, env } = resolveDevCommand(repoInfo, port, options.app);
  const logFd = fs.openSync(logPath, "w");

  const child = spawn(bin, args, {
    cwd: meta.worktreePath,
    env,
    detached: true,
    stdio: ["ignore", logFd, logFd],
  });
  fs.closeSync(logFd);

  const pid = child.pid;
  if (!pid) {
    throw new AdfError("DEV_SERVER_SPAWN_FAILED", `无法启动 dev server: ${displayCmd}`, {
      exitCode: EXIT_ERROR,
    });
  }

  let exitedEarly = false;
  let exitCode: number | null = null;
  child.once("exit", (code) => {
    exitedEarly = true;
    exitCode = code;
  });
  child.unref();

  const timeoutMs = options.timeoutMs ?? 120_000;
  const deadline = Date.now() + timeoutMs;
  let detectedUrl: string | null = null;

  while (Date.now() < deadline) {
    if (exitedEarly) {
      const tail = fs.existsSync(logPath)
        ? fs.readFileSync(logPath, "utf8").slice(-1000)
        : "";
      throw new AdfError(
        "DEV_SERVER_EXITED",
        `dev server 启动后提前退出（exit=${exitCode}）`,
        {
          exitCode: EXIT_ERROR,
          hint: `请查看日志 ${logPath}`,
          details: { logPath, tail },
        },
      );
    }

    if (fs.existsSync(logPath)) {
      const logContent = fs.readFileSync(logPath, "utf8");
      const found = extractUrlFromDevLog(logContent);
      if (found) {
        detectedUrl = found;
        const parsedPort = Number(new URL(found).port) || port;
        if (await isPortOpen(parsedPort)) {
          const state: DevServerState = {
            pid,
            port: parsedPort,
            url: found,
            cmd: displayCmd,
            logPath,
            startedAt: new Date().toISOString(),
            ...(options.app ? { app: options.app } : {}),
          };
          writeJsonFile(statePath, state);
          return {
            ...state,
            repo: meta.repo,
            taskId: meta.taskId,
            worktreePath: meta.worktreePath,
            alreadyRunning: false,
          };
        }
      }
    }

    if (await isPortOpen(port)) {
      const url = detectedUrl ?? `http://127.0.0.1:${port}/`;
      const state: DevServerState = {
        pid,
        port,
        url,
        cmd: displayCmd,
        logPath,
        startedAt: new Date().toISOString(),
        ...(options.app ? { app: options.app } : {}),
      };
      writeJsonFile(statePath, state);
      return {
        ...state,
        repo: meta.repo,
        taskId: meta.taskId,
        worktreePath: meta.worktreePath,
        alreadyRunning: false,
      };
    }

    await new Promise((r) => setTimeout(r, 400));
  }

  // Timeout: kill spawned process group cleanly
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // ignore
    }
  }

  const tail = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8").slice(-1000) : "";
  throw new AdfError("DEV_SERVER_TIMEOUT", `dev server 启动超时（>${timeoutMs}ms）`, {
    exitCode: EXIT_ERROR,
    hint: `请查看启动日志: ${logPath}`,
    details: { logPath, tail },
  });
}

export interface StopDevServerResult {
  repo: string;
  taskId: string;
  worktreePath: string;
  stopped: boolean;
  pid?: number;
  port?: number;
  portReleased: boolean;
}

export async function stopDevServer(
  config: ResolvedAdfConfig,
  taskId: string,
  options: { repo?: string } = {},
): Promise<StopDevServerResult> {
  const meta = resolveWorktreeMeta(config, taskId, options.repo);
  const res = stopDevServerIfRunning(meta.worktreePath);

  let portReleased = true;
  if (res.port) {
    const deadline = Date.now() + 4_000;
    while (Date.now() < deadline) {
      if (!(await isPortOpen(res.port))) {
        portReleased = true;
        break;
      }
      portReleased = false;
      await new Promise((r) => setTimeout(r, 200));
    }

    if (!portReleased && res.pid && isProcessAlive(res.pid)) {
      try {
        process.kill(-res.pid, "SIGKILL");
      } catch {
        try {
          process.kill(res.pid, "SIGKILL");
        } catch {
          // ignore
        }
      }
      await new Promise((r) => setTimeout(r, 300));
      portReleased = !(await isPortOpen(res.port));
    }
  }

  return {
    repo: meta.repo,
    taskId: meta.taskId,
    worktreePath: meta.worktreePath,
    stopped: res.stopped,
    ...(res.pid !== undefined ? { pid: res.pid } : {}),
    ...(res.port !== undefined ? { port: res.port } : {}),
    portReleased,
  };
}
