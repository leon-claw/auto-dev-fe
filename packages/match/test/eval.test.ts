import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@adf/config";
import { type ZentaoBugSummary } from "@adf/connectors";
import { buildKb } from "@adf/kb";
import {
  buildEvalCandidates,
  evaluateGoldMatch,
} from "../src/index.js";

const tmpDirs: string[] = [];

function runGit(cwd: string, args: string[], env?: Record<string, string>): void {
  execFileSync("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "alice.dev",
      GIT_AUTHOR_EMAIL: "alice.dev@example.test",
      GIT_COMMITTER_NAME: "alice.dev",
      GIT_COMMITTER_EMAIL: "alice.dev@example.test",
      ...(env ?? {}),
    },
    stdio: "pipe",
  });
}

function createEvalWorkspace(): { root: string; wsRoot: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adf-eval-test-"));
  tmpDirs.push(root);
  const wsRoot = path.join(root, "workspace");
  fs.mkdirSync(wsRoot, { recursive: true });

  const fixtureRoot = path.resolve(process.cwd(), "tests/fixtures/repos");
  for (const name of ["sample-vite-multi", "sample-nuxt"]) {
    const dest = path.join(wsRoot, name);
    fs.cpSync(path.join(fixtureRoot, name), dest, { recursive: true });
    runGit(dest, ["init", "-b", "main"]);
    runGit(dest, ["add", "."]);
    runGit(dest, ["commit", "-m", "chore: initial fixture"]);
  }

  // Add recent fix commits in sample-vite-multi:
  // 1) bug-id-ref commit (mentions #5001)
  // 2) author-window commit (within 3 days of resolvedDate by alice.dev)
  const viteDir = path.join(wsRoot, "sample-vite-multi");
  const collectFile = path.join(viteDir, "src/views/collect/components/CollectTabs.vue");
  fs.appendFileSync(collectFile, "\n<!-- fix 5001 -->\n", "utf8");
  runGit(viteDir, ["add", "."]);
  runGit(viteDir, ["commit", "-m", "fix(zentao#5001): adjust default collect tab"]);

  const rightFile = path.join(viteDir, "src/views/right/index.vue");
  fs.appendFileSync(rightFile, "\n<!-- fix 5002 -->\n", "utf8");
  runGit(viteDir, ["add", "."]);
  runGit(viteDir, ["commit", "-m", "fix: permission table empty state"]);

  return { root, wsRoot };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@adf/match P1.5 eval build and eval match", () => {
  it("builds candidates.jsonl and draft authors.json from git history and injected bugs", async () => {
    const { root, wsRoot } = createEvalWorkspace();
    const config = loadConfig({
      homeDir: root,
      env: { ADF_WORKSPACE_ROOT: wsRoot },
    });

    const nowIso = new Date().toISOString();
    const bugs: ZentaoBugSummary[] = [
      {
        id: 5001,
        title: "数据采集页面默认 tab 错误",
        status: "resolved",
        resolution: "fixed",
        assignedTo: { account: "alice", realname: "Alice" },
        openedBy: { account: "qa", realname: "QA" },
        resolvedBy: { account: "alice", realname: "Alice" },
        resolvedDate: nowIso,
        url: "http://zt.example.test/zentao/bug-view-5001.html",
      },
      {
        id: 5002,
        title: "权限管理列表空白问题",
        status: "closed",
        resolution: "fixed",
        assignedTo: { account: "alice", realname: "Alice" },
        openedBy: { account: "qa", realname: "QA" },
        resolvedBy: { account: "alice", realname: "Alice" },
        resolvedDate: nowIso,
        url: "http://zt.example.test/zentao/bug-view-5002.html",
      },
      {
        id: 5003,
        title: "未解决的活跃 Bug",
        status: "active",
        assignedTo: { account: "alice", realname: "Alice" },
        openedBy: { account: "qa", realname: "QA" },
        resolvedBy: null,
        url: "http://zt.example.test/zentao/bug-view-5003.html",
      },
    ];

    const buildRes = await buildEvalCandidates(config, { months: 12, bugs });
    expect(buildRes.totalResolvedOrClosed).toBe(2);
    expect(buildRes.candidateBugCount).toBe(2);
    expect(buildRes.authorsConfirmed).toBe(false);
    expect(fs.existsSync(buildRes.candidatesFile)).toBe(true);
    expect(fs.existsSync(buildRes.authorsFile)).toBe(true);

    const lines = fs
      .readFileSync(buildRes.candidatesFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { bugId: number; candidates: Array<{ matchReasons: string[] }> });

    const bug5001 = lines.find((l) => l.bugId === 5001)!;
    expect(bug5001.candidates[0]?.matchReasons).toContain("bug-id-ref");

    const bug5002 = lines.find((l) => l.bugId === 5002)!;
    expect(bug5002.candidates.some((c) => c.matchReasons.includes("author-window"))).toBe(true);
  });

  it("evaluates gold.jsonl metrics (Repo Top-1, Page Top-3, File Top-5) and compares consecutive runs", async () => {
    const { root, wsRoot } = createEvalWorkspace();
    const config = loadConfig({
      homeDir: root,
      env: { ADF_WORKSPACE_ROOT: wsRoot },
    });
    await buildKb(config);

    const goldFile = path.join(config.paths.evalDir, "gold.jsonl");
    fs.mkdirSync(path.dirname(goldFile), { recursive: true });
    const goldRows = [
      {
        bugId: 5001,
        title: "数据采集页面单模态切换按钮问题",
        repo: "sample-vite-multi",
        page: "/collect/panel",
        files: ["src/views/collect/components/CollectTabs.vue"],
      },
      {
        bugId: 5002,
        title: "权限管理列表样式错位",
        repo: "sample-vite-multi",
        page: "/right/list",
        files: ["src/views/right/index.vue"],
      },
    ];
    fs.writeFileSync(goldFile, `${goldRows.map((r) => JSON.stringify(r)).join("\n")}\n`, "utf8");

    const run1 = evaluateGoldMatch(config);
    expect(run1.comparison).toBeNull();
    expect(run1.report.totalCases).toBe(2);
    expect(run1.report.metrics.repoTop1.rate).toBe(1);
    expect(run1.report.metrics.pageTop3.rate).toBe(1);
    expect(run1.report.metrics.fileTop5.rate).toBeGreaterThanOrEqual(0.5);
    expect(fs.existsSync(run1.resultFile)).toBe(true);

    // Run a second time -> produces comparison delta against run1
    const run2 = evaluateGoldMatch(config);
    expect(run2.comparison).not.toBeNull();
    expect(run2.comparison?.previousFile).toBe(run1.resultFile);
    expect(run2.comparison?.delta.repoTop1).toBe(0);
    expect(run2.resultFile).not.toBe(run1.resultFile);
  });
});
