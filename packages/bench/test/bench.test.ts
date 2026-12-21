import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@adf/config";
import { AdfError } from "@adf/core";
import {
  gradeCaseTargets,
  listCases,
  loadCase,
  matchAny,
  normalizeText,
  stripComments,
  verifyCase,
} from "../src/index.js";

const tmpDirs: string[] = [];

function createTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adf-bench-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function gitRun(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function sha256(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function writeFile(root: string, rel: string, content: string | Buffer): void {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

interface SyntheticFixture {
  workspaceRoot: string;
  casesDir: string;
  repoDir: string;
  baseSha: string;
  refSha: string;
  logo1Sha: string;
  logo2Sha: string;
}

function setupSyntheticWorkspace(): SyntheticFixture {
  const root = createTmpDir();
  const workspaceRoot = path.join(root, "ws");
  const casesDir = path.join(root, "cases");
  const repoDir = path.join(workspaceRoot, "demo-admin");
  fs.mkdirSync(repoDir, { recursive: true });

  const oldLogo = Buffer.from("OLD-PNG-BYTES");
  const logo1 = Buffer.from("LOGO1-PNG-BYTES");
  const logo2 = Buffer.from("LOGO2-PNG-BYTES");

  gitRun(repoDir, ["init", "-b", "main"]);
  gitRun(repoDir, ["config", "user.email", "tester@example.test"]);
  gitRun(repoDir, ["config", "user.name", "Bench Tester"]);

  writeFile(repoDir, "package.json", JSON.stringify({ name: "demo-admin", version: "3.5.0" }));
  writeFile(repoDir, "index.html", "<html><head><title>旧系统</title></head></html>\n");
  writeFile(repoDir, ".env.production", "VITE_API=https://old.example\n");
  writeFile(repoDir, "src/assets/old.png", oldLogo);
  writeFile(
    repoDir,
    "src/views/login/index.vue",
    [
      "<template>",
      '  <img src="@/assets/old.png" />',
      "  <!-- 注释里的 演示平台-管理中心 不应命中 -->",
      "  <span>旧系统</span>",
      "  <span>获取验证码</span>",
      "</template>",
    ].join("\n"),
  );
  writeFile(
    repoDir,
    "src/layout/Sidebar.vue",
    '<template><div>旧底部 v3.5.0</div></template>\n',
  );
  writeFile(
    repoDir,
    "src/layout/menu.ts",
    'export const menu = [{ title: "设备管理" }, { title: "评估管理" }];\n',
  );

  gitRun(repoDir, ["add", "."]);
  gitRun(repoDir, ["commit", "-m", "chore: base"]);
  const baseSha = gitRun(repoDir, ["rev-parse", "HEAD"]);

  // Reference answer commit
  writeFile(repoDir, "index.html", "<html><head><title>演示平台-管理中心</title></head></html>\n");
  writeFile(repoDir, "src/assets/brand.png", logo2);
  writeFile(
    repoDir,
    "src/views/login/index.vue",
    [
      "<template>",
      '  <img src="@/assets/brand.png" />',
      "  <span>演示平台-<br />管理中心</span>",
      "  <span>获取验证码</span>",
      "</template>",
    ].join("\n"),
  );
  writeFile(
    repoDir,
    "src/layout/Sidebar.vue",
    '<template><div><span>演示公司</span><span>v1.0.0</span></div></template>\n',
  );
  writeFile(repoDir, "src/layout/menu.ts", 'export const menu = [{ title: "评估管理" }];\n');

  gitRun(repoDir, ["add", "."]);
  gitRun(repoDir, ["commit", "-m", "feat: rebrand"]);
  const refSha = gitRun(repoDir, ["rev-parse", "HEAD"]);

  const caseDir = path.join(casesDir, "demo-case");
  fs.mkdirSync(path.join(caseDir, "reference"), { recursive: true });
  const patch = execFileSync("git", ["format-patch", "-1", refSha, "--binary", "--stdout"], {
    cwd: repoDir,
  });
  writeFile(caseDir, "reference/demo-admin.patch", patch);
  writeFile(
    caseDir,
    "case.yaml",
    [
      "version: 1",
      "id: demo-case",
      "title: 演示品牌改造",
      "repos:",
      "  - name: demo-admin",
      `    base: ${baseSha}`,
      `    reference: ${refSha}`,
      "    referencePatch: reference/demo-admin.patch",
    ].join("\n"),
  );
  writeFile(
    caseDir,
    "expect.yaml",
    [
      "version: 1",
      "repos:",
      "  demo-admin:",
      "    - id: demo.login.title",
      "      level: must",
      "      match: normalized",
      "      new: true",
      '      in: ["src/views/login/**"]',
      '      expect: "演示平台-管理中心"',
      "    - id: demo.browser.title",
      "      level: prefer",
      "      match: choice",
      "      html_title: index.html",
      "      options:",
      '        - { equals: "演示平台-管理中心", score: 1.0 }',
      '        - { contains: "管理中心", score: 0.5 }',
      "    - id: demo.footer",
      "      level: must",
      "      match: exact",
      "      new: true",
      '      in: ["src/layout/**"]',
      '      expect_all: ["演示公司", "v1.0.0"]',
      "    - id: demo.menu.removed",
      "      level: must",
      "      match: absent",
      "      menu: src/layout/menu.ts",
      '      expect_none: ["设备管理"]',
      "    - id: demo.menu.kept",
      "      level: must",
      "      match: exact",
      "      menu: src/layout/menu.ts",
      '      expect_all: ["评估管理"]',
      "    - id: demo.logo",
      "      level: prefer",
      "      weight: 2",
      "      match: choice",
      '      asset: { referencedFrom: ["src/views/login/**"] }',
      "      options:",
      `        - { sha256: "${sha256(logo2)}", score: 1.0, label: logo2 }`,
      `        - { sha256: "${sha256(logo1)}", score: 0.7, label: logo1 }`,
      "    - id: demo.sms.kept",
      "      level: must_not",
      "      match: exact",
      '      in: ["src/views/login/**"]',
      '      expect: "验证码"',
      "    - id: demo.visual.wrap",
      "      level: nice",
      "      match: rubric",
      "      rubric: 换行位置合理",
      "    - id: demo.pkg.version",
      "      level: info",
      '      json: "package.json#version"',
      "scope:",
      '  must_not_touch: ["**/.env*"]',
    ].join("\n"),
  );

  return {
    workspaceRoot,
    casesDir,
    repoDir,
    baseSha,
    refSha,
    logo1Sha: sha256(logo1),
    logo2Sha: sha256(logo2),
  };
}

describe("@adf/bench", () => {
  it("normalizes text, strips comments, and matches globs", () => {
    expect(normalizeText("脑机AI云平台-<br />系统管理中心")).toBe("脑机AI云平台-系统管理中心");
    expect(normalizeText("脑机AI云管平台-\\n机构管理中心")).toBe("脑机AI云管平台-机构管理中心");
    expect(stripComments("<!-- hidden -->ok // comment\nconst u = 'https://a.test';")).toContain(
      "https://a.test",
    );
    expect(stripComments("<!-- hidden -->ok")).not.toContain("hidden");
    expect(matchAny("src/views/login/index.vue", ["src/views/login/**"])).toBe(true);
    expect(matchAny(".env.production", ["**/.env*"])).toBe(true);
    expect(matchAny("src/i18n/common.ts", ["src/{i18n,layout}/**"])).toBe(true);
  });

  it("lists, loads, and passes L0 verifyCase on a valid case (reference PASS, base FAIL)", () => {
    const fx = setupSyntheticWorkspace();
    const config = loadConfig({
      env: { ADF_WORKSPACE_ROOT: fx.workspaceRoot, ADF_CASES_DIR: fx.casesDir },
    });

    const list = listCases(config.paths.casesDir);
    expect(list.map((c) => c.id)).toEqual(["demo-case"]);

    const loaded = loadCase(config.paths.casesDir, "demo-case");
    expect(loaded.caseFile.repos[0]?.name).toBe("demo-admin");

    const res = verifyCase(config, "demo-case");
    expect(res.ok).toBe(true);
    expect(res.baseRejected).toBe(true);
    expect(res.referencePassed).toBe(true);
    expect(res.referenceReport.verdict).toBe("PASS");
    expect(res.referenceReport.score).toBe(1);
    expect(res.referenceReport.results.find((r) => r.id === "demo.pkg.version")?.observed).toBe(
      "3.5.0",
    );
  });

  it("scores logo1 lower than logo2, fails on forbidden scope edits, and writes artifacts", () => {
    const fx = setupSyntheticWorkspace();
    const config = loadConfig({
      env: { ADF_WORKSPACE_ROOT: fx.workspaceRoot, ADF_CASES_DIR: fx.casesDir },
    });

    // Replace logo with logo1 in working tree (uncommitted)
    writeFile(fx.repoDir, "src/assets/brand.png", Buffer.from("LOGO1-PNG-BYTES"));
    const outDir = path.join(createTmpDir(), "run-1");
    const out1 = gradeCaseTargets(config, "demo-case", {
      worktrees: { "demo-admin": fx.repoDir },
      outDir,
    });
    expect(out1.report.verdict).toBe("PASS");
    // prefer: browser (w=1, s=1.0) + logo (w=2, s=0.7) => (1 + 1.4)/3 = 0.8
    expect(out1.report.score).toBe(0.8);
    expect(fs.existsSync(path.join(outDir, "report.json"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "report.md"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "demo-admin.diff"))).toBe(true);

    // Touching forbidden .env.production must fail with null score
    writeFile(fx.repoDir, ".env.production", "VITE_API=https://changed.example\n");
    const out2 = gradeCaseTargets(config, "demo-case", {
      worktrees: { "demo-admin": fx.repoDir },
    });
    expect(out2.report.verdict).toBe("FAIL");
    expect(out2.report.score).toBeNull();
  });

  it("throws exitCode 3 when base SHA is missing locally", () => {
    const fx = setupSyntheticWorkspace();
    const config = loadConfig({
      env: { ADF_WORKSPACE_ROOT: fx.workspaceRoot, ADF_CASES_DIR: fx.casesDir },
    });
    const casePath = path.join(fx.casesDir, "demo-case", "case.yaml");
    const broken = fs
      .readFileSync(casePath, "utf8")
      .replace(fx.baseSha, "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef");
    fs.writeFileSync(casePath, broken, "utf8");

    try {
      verifyCase(config, "demo-case");
      expect.unreachable("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(AdfError);
      expect((err as AdfError).exitCode).toBe(3);
      expect((err as AdfError).code).toBe("CASE_BASE_MISSING");
    }
  });

  it("verifies using referencePatch when reference SHA is omitted and returns PASS_PENDING for must rubric", () => {
    const fx = setupSyntheticWorkspace();
    const config = loadConfig({
      env: { ADF_WORKSPACE_ROOT: fx.workspaceRoot, ADF_CASES_DIR: fx.casesDir },
    });
    const casePath = path.join(fx.casesDir, "demo-case", "case.yaml");
    const withoutRef = fs
      .readFileSync(casePath, "utf8")
      .split("\n")
      .filter((line) => !line.includes("reference:"))
      .join("\n");
    fs.writeFileSync(casePath, withoutRef, "utf8");

    const expectPath = path.join(fx.casesDir, "demo-case", "expect.yaml");
    const withRubric = fs
      .readFileSync(expectPath, "utf8")
      .replace(
        "scope:",
        [
          "    - id: demo.visual.fontsize",
          "      level: must",
          "      match: rubric",
          "      rubric: 字号不变",
          "scope:",
        ].join("\n"),
      );
    fs.writeFileSync(expectPath, withRubric, "utf8");

    const res = verifyCase(config, "demo-case");
    expect(res.ok).toBe(true);
    expect(res.referenceReport.verdict).toBe("PASS_PENDING");
    expect(res.referenceReport.summary.must.unverified).toBe(1);
  });
});
