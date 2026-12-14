import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AdfError, getOrUpdateRunStatus, initRun } from "../src/index.js";

const tmpDirs: string[] = [];

function createTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adf-run-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@adf/core run state machine", () => {
  it("initializes run directory structure and records stage history transitions", () => {
    const runsDir = path.join(createTmpDir(), "runs");

    const init = initRun(runsDir, "zentao", "1001");
    expect(init.state.runId).toMatch(/^zentao-1001-\d{8}T\d{4}$/);
    expect(init.state.stage).toBe("fetched");
    expect(init.state.history).toHaveLength(1);
    expect(fs.existsSync(init.artifacts.inputDir)).toBe(true);
    expect(fs.existsSync(init.artifacts.attachmentsDir)).toBe(true);
    expect(fs.existsSync(init.artifacts.shotsDir)).toBe(true);
    expect(fs.existsSync(init.state.stateFile)).toBe(true);

    const matched = getOrUpdateRunStatus(runsDir, init.state.runId, {
      stage: "matched",
      repo: "demo-repo",
      note: "confidence 0.9",
    });
    expect(matched.state.stage).toBe("matched");
    expect(matched.state.repo).toBe("demo-repo");
    expect(matched.state.history).toHaveLength(2);
    expect(matched.state.history[1]?.note).toBe("confidence 0.9");

    const review = getOrUpdateRunStatus(runsDir, init.state.runId, {
      stage: "awaiting_review",
      branch: "adf/zentao-1001",
    });
    expect(review.state.stage).toBe("awaiting_review");
    expect(review.state.branch).toBe("adf/zentao-1001");
    expect(review.state.history).toHaveLength(3);

    expect(() =>
      getOrUpdateRunStatus(runsDir, init.state.runId, { stage: "invalid_stage" }),
    ).toThrowError(AdfError);
  });
});
