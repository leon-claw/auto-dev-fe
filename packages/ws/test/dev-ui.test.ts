import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@adf/config";
import { execCommand } from "@adf/core";
import {
  cleanWorktree,
  createWorktree,
  findFreePort,
  isPortOpen,
  parseViewport,
  startDevServer,
  stopDevServer,
} from "../src/index.js";

const tmpDirs: string[] = [];

function createTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adf-dev-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@adf/ws dev server and ui helpers", () => {
  it("parses viewport dimensions and finds free ports", async () => {
    expect(parseViewport()).toEqual({ width: 1440, height: 900 });
    expect(parseViewport("1280x720")).toEqual({ width: 1280, height: 720 });
    expect(() => parseViewport("bad")).toThrow();

    const port = await findFreePort(5350);
    expect(port).toBeGreaterThanOrEqual(5350);
  });

  it("starts a dev server in worktree, detects ready port, and stops releasing the port", async () => {
    const root = createTmpDir();
    const wsRoot = path.join(root, "workspace");
    const repoDir = path.join(wsRoot, "demo-srv");
    fs.mkdirSync(repoDir, { recursive: true });

    await execCommand("git", ["init", "-b", "main"], { cwd: repoDir });
    await execCommand("git", ["config", "user.email", "tester@example.test"], { cwd: repoDir });
    await execCommand("git", ["config", "user.name", "ADF Tester"], { cwd: repoDir });

    fs.writeFileSync(
      path.join(repoDir, "server.mjs"),
      [
        'import http from "node:http";',
        "const port = Number(process.env.PORT || 5399);",
        'const srv = http.createServer((_req, res) => { res.writeHead(200, {"content-type":"text/html"}); res.end("<h1>ADF Ready</h1>"); });',
        'srv.listen(port, "127.0.0.1", () => console.log(`Local: http://127.0.0.1:${port}/`));',
      ].join("\n"),
      "utf8",
    );
    fs.writeFileSync(
      path.join(repoDir, "package.json"),
      JSON.stringify({
        name: "demo-srv",
        scripts: { dev: `${process.execPath} server.mjs` },
      }),
      "utf8",
    );
    fs.writeFileSync(path.join(repoDir, "pnpm-lock.yaml"), "", "utf8");

    await execCommand("git", ["add", "."], { cwd: repoDir });
    await execCommand("git", ["commit", "-m", "init"], { cwd: repoDir });

    const config = loadConfig({
      homeDir: root,
      env: { ADF_WORKSPACE_ROOT: wsRoot },
    });

    // Override dev cmd to run node directly without pnpm wrapper overhead
    const overridePath = config.paths.reposOverrideFile;
    fs.mkdirSync(path.dirname(overridePath), { recursive: true });
    fs.writeFileSync(
      overridePath,
      `demo-srv:\n  dev:\n    cmd: "${process.execPath} server.mjs"\n`,
      "utf8",
    );

    await createWorktree(config, "demo-srv", { taskId: "dev-test", installDeps: false });

    const started = await startDevServer(config, "dev-test", { timeoutMs: 15_000 });
    expect(started.port).toBeGreaterThanOrEqual(5300);
    expect(started.url).toContain(String(started.port));
    expect(await isPortOpen(started.port)).toBe(true);

    const stopped = await stopDevServer(config, "dev-test");
    expect(stopped.stopped).toBe(true);
    expect(stopped.portReleased).toBe(true);
    expect(await isPortOpen(started.port)).toBe(false);

    await cleanWorktree(config, "dev-test");
  });
});
