import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@adf/config";
import { AdfError, execCommand } from "@adf/core";
import {
  checkWorktree,
  cleanWorktree,
  commitWorktree,
  createWorktree,
  diffWorktree,
  listWorktrees,
} from "../src/index.js";

const tmpDirs: string[] = [];

function createTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adf-wt-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function initSampleGitRepo(repoDir: string): Promise<void> {
  fs.mkdirSync(repoDir, { recursive: true });
  await execCommand("git", ["init", "-b", "main"], { cwd: repoDir });
  await execCommand("git", ["config", "user.email", "tester@example.test"], { cwd: repoDir });
  await execCommand("git", ["config", "user.name", "ADF Tester"], { cwd: repoDir });

  fs.writeFileSync(
    path.join(repoDir, "package.json"),
    JSON.stringify({ name: "sample-repo", scripts: {} }),
    "utf8",
  );
  fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
  fs.writeFileSync(path.join(repoDir, "src", "app.ts"), "export const tab = 'multi';\n", "utf8");

  await execCommand("git", ["add", "."], { cwd: repoDir });
  await execCommand("git", ["commit", "-m", "chore: init"], { cwd: repoDir });
}

describe("@adf/ws worktree lifecycle", () => {
  it("isolates edits from dirty main worktree, enforces --confirm on commit, and cleans safely", async () => {
    const root = createTmpDir();
    const wsRoot = path.join(root, "workspace");
    const repoDir = path.join(wsRoot, "demo-app");
    await initSampleGitRepo(repoDir);

    // Dirty the main worktree to verify complete isolation
    fs.writeFileSync(path.join(repoDir, "MAIN_DIRTY.txt"), "do not touch\n", "utf8");
    const beforeMainStatus = (await execCommand("git", ["status", "--porcelain"], { cwd: repoDir }))
      .stdout;

    const config = loadConfig({
      homeDir: root,
      env: { ADF_WORKSPACE_ROOT: wsRoot },
    });

    // 1. Create worktree (skipping npm install in offline test)
    const created = await createWorktree(config, "demo-app", {
      taskId: "zentao-9001",
      installDeps: false,
    });
    expect(created.branch).toBe("adf/zentao-9001");
    expect(created.baseBranch).toBe("main");
    expect(created.mainWorktreeDirty).toBe(true);
    expect(fs.existsSync(created.worktreePath)).toBe(true);
    expect(fs.existsSync(path.join(created.worktreePath, "MAIN_DIRTY.txt"))).toBe(false);

    // 2. List worktrees
    const listed = await listWorktrees(config);
    expect(listed.worktrees).toHaveLength(1);
    expect(listed.worktrees[0]?.taskId).toBe("zentao-9001");

    // 3. Edit file inside isolated worktree & inspect diff/check
    fs.writeFileSync(
      path.join(created.worktreePath, "src", "app.ts"),
      "export const tab = 'single';\n",
      "utf8",
    );
    const diff = await diffWorktree(config, "zentao-9001");
    expect(diff.empty).toBe(false);
    expect(diff.files.map((f) => f.file)).toContain("src/app.ts");
    expect(fs.existsSync(diff.diffPatchPath)).toBe(true);
    expect(fs.readFileSync(diff.diffPatchPath, "utf8")).toContain("single");

    const checked = await checkWorktree(config, "zentao-9001");
    expect(checked.ok).toBe(true);
    expect(checked.changedFiles).toContain("src/app.ts");

    // 4. Commit without --confirm MUST throw CONFIRM_REQUIRED (exitCode 3)
    try {
      await commitWorktree(config, "zentao-9001", {
        message: "fix(zentao#9001): default tab",
        confirm: false,
      });
      expect.unreachable("should require --confirm");
    } catch (err) {
      expect(err).toBeInstanceOf(AdfError);
      expect((err as AdfError).code).toBe("CONFIRM_REQUIRED");
      expect((err as AdfError).exitCode).toBe(3);
    }

    // 5. Commit with --confirm commits locally
    const committed = await commitWorktree(config, "zentao-9001", {
      message: "fix(zentao#9001): default tab",
      confirm: true,
    });
    expect(committed.commitSha).toMatch(/^[0-9a-f]{40}$/);

    // 6. Clean worktree with commits MUST retain branch
    const cleaned = await cleanWorktree(config, "zentao-9001");
    expect(cleaned.worktreeRemoved).toBe(true);
    expect(cleaned.branchDeleted).toBe(false);
    expect(cleaned.branchRetained).toBe(true);
    expect(cleaned.aheadCommits).toBe(1);

    // 7. Create another worktree with 0 commits -> clean deletes branch safely
    await createWorktree(config, "demo-app", {
      taskId: "zentao-9002",
      installDeps: false,
    });
    const cleanedEmpty = await cleanWorktree(config, "zentao-9002");
    expect(cleanedEmpty.worktreeRemoved).toBe(true);
    expect(cleanedEmpty.branchDeleted).toBe(true);
    expect(cleanedEmpty.aheadCommits).toBe(0);

    // 8. Main worktree status is 100% identical before & after
    const afterMainStatus = (await execCommand("git", ["status", "--porcelain"], { cwd: repoDir }))
      .stdout;
    expect(afterMainStatus).toBe(beforeMainStatus);
  });
});
