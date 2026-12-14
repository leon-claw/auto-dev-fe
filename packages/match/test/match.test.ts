import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@adf/config";
import { buildKb } from "@adf/kb";
import {
  confirmZentaoBugMatch,
  loadLanhuRepoMap,
  loadModulePrior,
  loadVisualEvidenceFile,
  matchBugEvidence,
} from "../src/index.js";

const tmpDirs: string[] = [];

function createMatchFixtureWorkspace(): { root: string; wsRoot: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adf-match-test-"));
  tmpDirs.push(root);
  const wsRoot = path.join(root, "workspace");
  fs.mkdirSync(wsRoot, { recursive: true });

  const fixtureRoot = path.resolve(process.cwd(), "tests/fixtures/repos");
  for (const name of ["sample-vite-multi", "sample-nuxt", "sample-monorepo"]) {
    const dest = path.join(wsRoot, name);
    fs.cpSync(path.join(fixtureRoot, name), dest, { recursive: true });
    fs.mkdirSync(path.join(dest, ".git"), { recursive: true });
  }

  // Write L0 AGENTS.md overview with generic test aliases
  fs.writeFileSync(
    path.join(wsRoot, "AGENTS.md"),
    [
      "<!-- adf:overview:start -->",
      "# 测试总览",
      "",
      "## 1. `sample-vite-multi`",
      "- **业务别名**：采集门户、权限控制台",
      "",
      "## 2. `sample-nuxt`",
      "- **业务别名**：官网静态站",
      "",
      "## 3. `sample-monorepo`",
      "- **业务别名**：评测微前端",
      "<!-- adf:overview:end -->",
      "",
    ].join("\n"),
    "utf8",
  );

  return { root, wsRoot };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@adf/match multi-signal scoring and L3 memory", () => {
  it("ranks the right repo and page on cold start using S1/S2/S3 + VisualEvidence", async () => {
    const { root, wsRoot } = createMatchFixtureWorkspace();
    const config = loadConfig({
      homeDir: root,
      env: { ADF_WORKSPACE_ROOT: wsRoot },
    });
    await buildKb(config);

    const evidencePath = path.join(root, "visual.json");
    fs.writeFileSync(
      evidencePath,
      JSON.stringify({
        urls: ["https://demo.example.com/#/collect/panel"],
        pageTitles: ["数据采集"],
        uiTexts: ["单模态", "多模态"],
        annotations: ["默认 Tab 切换异常"],
        description: "进入数据采集页面后默认选中项错误",
      }),
      "utf8",
    );

    const visual = loadVisualEvidenceFile(evidencePath);
    const result = matchBugEvidence(config, {
      bugId: 7001,
      title: "【采集门户】【数据采集】进入页面默认选中多模态 Tab",
      stepsText: "打开 https://demo.example.com/#/collect/panel 查看默认 Tab",
      urls: ["https://demo.example.com/#/collect/panel"],
      visualEvidence: visual,
    });

    expect(result.repos[0]?.repo).toBe("sample-vite-multi");
    expect(result.repos[0]?.evidence.some((e) => e.signal === "S1")).toBe(true);
    expect(result.repos[0]?.evidence.some((e) => e.signal === "S2")).toBe(true);
    expect(result.repos[0]?.evidence.some((e) => e.signal === "S3")).toBe(true);
    expect(result.pages[0]?.id).toBe("sample-vite-multi:main:/collect/panel");
    expect(result.gaps.some((g) => g.includes("L3 经验库为空"))).toBe(true);
  });

  it("writes L3 memory on confirm and activates S4/S5/S6 signals on subsequent match", async () => {
    const { root, wsRoot } = createMatchFixtureWorkspace();
    const config = loadConfig({
      homeDir: root,
      env: { ADF_WORKSPACE_ROOT: wsRoot },
    });
    await buildKb(config);

    const confirmRes = await confirmZentaoBugMatch(config, {
      bugId: 8001,
      title: "评测微前端页面加载骨架屏异常",
      product: 10,
      productName: "评测平台",
      project: 20,
      projectName: "评估看板重构",
      module: 30,
      moduleName: "行为评估",
      lanhuPids: ["pid-eval-123"],
      repo: "sample-monorepo",
      page: "/eval",
      files: ["apps/eval-web/src/views/EvalHome.vue"],
      confirmedBy: "user",
    });

    expect(confirmRes.totalRecords).toBe(1);
    const prior = loadModulePrior(config.paths.memoryDir);
    expect(prior?.recordCount).toBe(1);
    expect(prior?.byModule["行为评估"]?.repos["sample-monorepo"]).toBe(1);
    expect(loadLanhuRepoMap(config.paths.memoryDir)["pid-eval-123"]).toBe("sample-monorepo");

    // Next bug in same module + similar title + same Lanhu pid triggers S4, S5, S6
    const nextMatch = matchBugEvidence(config, {
      bugId: 8002,
      title: "评测微前端页面加载按钮无响应",
      product: 10,
      productName: "评测平台",
      project: 20,
      projectName: "评估看板重构",
      module: 30,
      moduleName: "行为评估",
      urls: ["https://lanhuapp.com/web/#/item/project/detailDetach?pid=pid-eval-123&image_id=img-1"],
    });

    const top = nextMatch.repos[0];
    expect(top?.repo).toBe("sample-monorepo");
    const signals = new Set(top?.evidence.map((e) => e.signal));
    expect(signals.has("S4")).toBe(true);
    expect(signals.has("S5")).toBe(true);
    expect(signals.has("S6")).toBe(true);
    expect(nextMatch.gaps.some((g) => g.includes("L3 经验库为空"))).toBe(false);
  });
});
