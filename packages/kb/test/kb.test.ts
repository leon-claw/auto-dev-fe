import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@adf/config";
import {
  analyzeFileImpact,
  buildKb,
  getKbOverview,
  getKbPage,
  getKbStats,
  nuxtPageFileToRoute,
  queryKbApi,
  searchKb,
  tokenizeText,
} from "../src/index.js";

const tmpDirs: string[] = [];

function createFixtureWorkspace(): { root: string; wsRoot: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adf-kb-test-"));
  tmpDirs.push(root);
  const wsRoot = path.join(root, "workspace");
  fs.mkdirSync(wsRoot, { recursive: true });

  const fixtureRoot = path.resolve(process.cwd(), "tests/fixtures/repos");
  for (const name of ["sample-vite-multi", "sample-nuxt", "sample-monorepo"]) {
    const dest = path.join(wsRoot, name);
    fs.cpSync(path.join(fixtureRoot, name), dest, { recursive: true });
    // Mark as git repo for generic workspace discovery
    fs.mkdirSync(path.join(dest, ".git"), { recursive: true });
  }
  return { root, wsRoot };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@adf/kb tokenizer and nuxt route mapping", () => {
  it("tokenizes Chinese bigrams and English/route segments", () => {
    const tokens = tokenizeText("数据采集面板 /right/list getSleepReport");
    expect(tokens).toContain("面板");
    expect(tokens).toContain("数据");
    expect(tokens).toContain("采集");
    expect(tokens).toContain("/right/list");
    expect(tokens).toContain("sleep");
    expect(tokens).toContain("report");
  });

  it("maps Nuxt pages to routes", () => {
    expect(nuxtPageFileToRoute("index.vue")).toBe("/");
    expect(nuxtPageFileToRoute("articles/[id].vue")).toBe("/articles/:id");
    expect(nuxtPageFileToRoute("docs/[...slug].vue")).toBe("/docs/:slug(.*)*");
  });
});

describe("@adf/kb extractors, search, API+Swagger alignment, and incremental refresh", () => {
  it("builds indexes across vite+multi-entry, nuxt, and monorepo repos", async () => {
    const { root, wsRoot } = createFixtureWorkspace();
    const config = loadConfig({
      homeDir: root,
      env: { ADF_WORKSPACE_ROOT: wsRoot },
    });

    const buildRes = await buildKb(config);
    expect(buildRes.repos).toHaveLength(3);

    const stats = await getKbStats(config);
    const viteStats = stats.repos.find((r) => r.repo === "sample-vite-multi")!;
    // 3 root pages (/right/list, /collect/panel, /static) + 1 sub-app page (report-sub:/list)
    expect(viteStats.pages).toBe(4);
    expect(viteStats.apis).toBe(1);
    expect(viteStats.specs).toBe(1);
    expect(viteStats.linkedApis).toBe(1);

    const nuxtStats = stats.repos.find((r) => r.repo === "sample-nuxt")!;
    expect(nuxtStats.pages).toBe(2);
    expect(nuxtStats.specs).toBe(0);

    const monoStats = stats.repos.find((r) => r.repo === "sample-monorepo")!;
    // Only apps/eval-web produces pages; packages/ui contributes terms only
    expect(monoStats.pages).toBe(1);

    // Search "权限管理" -> /right/list ranks #1
    const rightSearch = searchKb(config, "权限管理");
    expect(rightSearch.pages[0]?.id).toBe("sample-vite-multi:main:/right/list");

    // Search i18n-resolved term "单模态" -> hits CollectTabs.vue & /collect/panel page
    const singleModeSearch = searchKb(config, "单模态");
    expect(singleModeSearch.pages.some((p) => p.id === "sample-vite-multi:main:/collect/panel")).toBe(
      true,
    );

    // Unlinked Swagger admin endpoint must NOT pollute page search!
    const unlinkedSearch = searchKb(config, "管理端批量清空全部测试记录");
    expect(
      unlinkedSearch.pages.some((p) => p.id === "sample-vite-multi:report-sub:/list"),
    ).toBe(false);

    // Shared library term in monorepo is searchable in files
    const sharedSearch = searchKb(config, "暂无通用组件数据");
    expect(sharedSearch.files.some((f) => f.file.includes("packages/ui"))).toBe(true);

    // API query: matches gateway-prefixed wrapper to prefix-less Swagger 2.0 via suffix match
    const apiRes = queryKbApi(config, "get-sleep-report-list");
    expect(apiRes.note).toContain("重要参考");
    expect(apiRes.endpoints).toHaveLength(1);
    const epItem = apiRes.endpoints[0]!;
    expect(epItem.endpoint.exportName).toBe("getSleepReportList");
    expect(epItem.endpoint.normalizedPath).toBe(
      "/sleepapi/webdata/data/v1/agency-user/get-sleep-report-list",
    );
    expect(epItem.endpoint.swaggerRef?.matchType).toBe("suffix");
    expect(epItem.endpoint.swaggerRef?.specPath).toBe(
      "/data/v1/agency-user/get-sleep-report-list",
    );
    expect(epItem.endpoint.pageIds).toContain("sample-vite-multi:report-sub:/list");
    expect(epItem.swaggerDetail?.parameters?.[0]?.name).toBe("mode");
    expect(epItem.swaggerDetail?.response200).toBeTruthy();

    // Unlinked Swagger endpoint is discoverable only with includeUnlinked: true
    const withUnlinked = queryKbApi(config, "purge-all-records", { includeUnlinked: true });
    expect(withUnlinked.endpoints).toHaveLength(0);
    expect(withUnlinked.unlinkedSpecs).toHaveLength(1);
    expect(withUnlinked.unlinkedSpecs?.[0]?.specPath).toBe(
      "/data/v1/agency-admin/purge-all-records",
    );

    // Page detail includes childComponents & linked APIs
    const collectPage = getKbPage(config, "sample-vite-multi", "/collect/panel");
    expect(collectPage.page.childComponents).toContain(
      "src/views/collect/components/CollectTabs.vue",
    );
    expect(collectPage.page.breadcrumbs).toContain("数据采集");

    // Incremental refresh skips unchanged repos
    const refresh1 = await buildKb(config, { incremental: true });
    expect(refresh1.repos.every((r) => r.skipped)).toBe(true);

    // Modify one file -> only that repo rebuilds
    const targetVue = path.join(wsRoot, "sample-nuxt", "pages", "about.vue");
    fs.writeFileSync(targetVue, "<template><h1>关于我们</h1></template>\n", "utf8");
    const refresh2 = await buildKb(config, { incremental: true });
    expect(refresh2.repos.find((r) => r.repo === "sample-nuxt")?.skipped).toBe(false);
    expect(refresh2.repos.find((r) => r.repo === "sample-nuxt")?.stats.pages).toBe(3);
    expect(refresh2.repos.find((r) => r.repo === "sample-monorepo")?.skipped).toBe(true);

    // Overview extracts content inside adf:overview markers
    fs.writeFileSync(
      path.join(wsRoot, "AGENTS.md"),
      "header\n<!-- adf:overview:start -->\n# 总览测试\n<!-- adf:overview:end -->\nfooter\n",
      "utf8",
    );
    const overview = getKbOverview(config);
    expect(overview.overviewExists).toBe(true);
    expect(overview.overviewContent).toBe("# 总览测试");
  });

  it("analyzes reverse import impact via import-scan fallback and graphify graph.json", async () => {
    const { root, wsRoot } = createFixtureWorkspace();
    const config = loadConfig({
      homeDir: root,
      env: { ADF_WORKSPACE_ROOT: wsRoot },
    });
    await buildKb(config);

    // 1. Without graphify-out/graph.json -> import-scan fallback
    const scanRes = analyzeFileImpact(
      config,
      "sample-vite-multi",
      "src/views/collect/components/CollectTabs.vue",
    );
    expect(scanRes.strategy).toBe("import-scan");
    expect(scanRes.directImporters.map((i) => i.file)).toContain("src/views/collect/index.vue");
    expect(scanRes.affectedPages.map((p) => p.id)).toContain("sample-vite-multi:main:/collect/panel");

    // 2. With graphify-out/graph.json -> graphify strategy
    const graphDir = path.join(wsRoot, "sample-vite-multi", "graphify-out");
    fs.mkdirSync(graphDir, { recursive: true });
    fs.writeFileSync(
      path.join(graphDir, "graph.json"),
      JSON.stringify({
        nodes: [
          { id: "n_target", source_file: "src/views/collect/components/CollectTabs.vue" },
          { id: "n_page", source_file: "src/views/collect/index.vue" },
          { id: "n_right", source_file: "src/views/right/index.vue" },
        ],
        links: [
          { source: "n_page", target: "n_target", relation: "imports" },
          { source: "n_right", target: "n_target", relation: "calls" },
          { source: "n_right", target: "n_target", relation: "rationale_for" },
        ],
      }),
      "utf8",
    );

    const graphRes = analyzeFileImpact(
      config,
      "sample-vite-multi",
      "src/views/collect/components/CollectTabs.vue",
    );
    expect(graphRes.strategy).toBe("graphify");
    expect(graphRes.directImporters.map((i) => i.file)).toEqual([
      "src/views/collect/index.vue",
      "src/views/right/index.vue",
    ]);
    expect(graphRes.affectedPages.map((p) => p.id)).toContain("sample-vite-multi:main:/collect/panel");
    expect(graphRes.affectedPages.map((p) => p.id)).toContain("sample-vite-multi:main:/right/list");
  });
});
