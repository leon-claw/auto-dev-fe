import type { Command } from "commander";
import {
  analyzeFileImpact,
  buildKb,
  type BuildRepoKbResult,
  getKbOverview,
  getKbPage,
  getKbStats,
  type KbApiQueryResult,
  type KbImpactResult,
  type KbOverviewResult,
  type KbPageDetailResult,
  type KbSearchResult,
  queryKbApi,
  type RepoKbStatEntry,
  searchKb,
} from "@adf/kb";
import { loadCliConfig, parsePositiveInt, runCommandAction } from "../helpers.js";

function formatBuildMarkdown(data: { incremental: boolean; repos: BuildRepoKbResult[] }): string {
  const lines = [
    `# 代码知识索引${data.incremental ? "增量刷新" : "全量构建"}完成（${data.repos.length} 个仓库）`,
    "",
    "| 仓库 | 状态 | 页面 | 有标题页面 | 文案 | API 封装 | Swagger 关联 | 耗时 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const r of data.repos) {
    const status = r.skipped ? "跳过（无变更）" : "已重建";
    lines.push(
      `| \`${r.repo}\` | ${status} | ${r.stats.pages} | ${r.stats.pagesWithTitles} | ${r.stats.terms} | ${r.stats.apis} | ${r.stats.linkedApis}/${r.stats.specs} spec | ${r.durationMs}ms |`,
    );
  }
  return lines.join("\n");
}

function formatSearchMarkdown(data: KbSearchResult): string {
  const lines = [`# 知识库检索：\`${data.query}\``, "", "## 命中页面", ""];
  if (data.pages.length === 0) {
    lines.push("（无命中页面）");
  } else {
    lines.push("| 分数 | 页面 ID | 标题 | 组件 | 关键命中 |", "| --- | --- | --- | --- | --- |");
    for (const p of data.pages) {
      const topHit = p.hits[0] ? `[${p.hits[0].kind}] ${p.hits[0].text}` : "-";
      lines.push(
        `| ${p.score} | \`${p.id}\` | ${(p.titles.join(" / ") || "-").replace(/\|/g, "\\|")} | \`${p.component}\` | ${topHit.replace(/\|/g, "\\|")} |`,
      );
    }
  }
  lines.push("", "## 命中文件", "");
  if (data.files.length === 0) {
    lines.push("（无命中文件）");
  } else {
    for (const f of data.files.slice(0, 10)) {
      const hitPreview = f.hits
        .slice(0, 2)
        .map((h) => `L${h.line} [${h.kind}] ${h.text}`)
        .join("；");
      lines.push(`- **${f.score}** \`${f.absPath}\` — ${hitPreview}`);
    }
  }
  return lines.join("\n");
}

function formatPageMarkdown(data: KbPageDetailResult): string {
  const { page } = data;
  const lines = [
    `# 页面详情：\`${page.id}\``,
    "",
    `- **路由**：\`${page.fullPath}\``,
    `- **标题**：${page.titles.join(" / ") || "-"}`,
    `- **面包屑**：${page.breadcrumbs.join(" > ") || "-"}`,
    `- **组件**：\`${data.componentAbsPath}\``,
    `- **来源 / 置信度**：${page.source} / ${page.confidence}`,
    `- **子组件（${page.childComponents.length}）**：${page.childComponents.slice(0, 10).join(", ") || "-"}`,
    `- **调用接口（${data.apis.length}）**：${data.apis.map((a) => `\`${a.normalizedPath}\``).join(", ") || "-"}`,
  ];
  return lines.join("\n");
}

function formatApiMarkdown(data: KbApiQueryResult): string {
  const lines = [
    `# API 契约查询：\`${data.query}\``,
    "",
    `> ${data.note}`,
    "",
    `## 前端 API 封装命中（${data.endpoints.length}）`,
    "",
  ];
  if (data.endpoints.length === 0) {
    lines.push("（未命中前端 API 封装）");
  } else {
    for (const item of data.endpoints) {
      const ep = item.endpoint;
      lines.push(
        `### ${ep.method ?? "REQ"} \`${ep.normalizedPath}\` (\`${ep.exportName}\`)`,
        `- **封装文件**：\`${item.fileAbsPath}:${ep.line}\``,
        `- **关联页面**：${ep.pageIds.join(", ") || "-"}`,
        ...(ep.docComment ? [`- **代码注释**：${ep.docComment}`] : []),
        ...(ep.swaggerRef
          ? [
              `- **关联 Swagger**（${ep.swaggerRef.matchType}）：\`${ep.swaggerRef.specFile}\` → \`${ep.swaggerRef.specPath}\`${ep.swaggerRef.summary ? `（${ep.swaggerRef.summary}）` : ""}`,
            ]
          : ["- **关联 Swagger**：无"]),
        "",
      );
    }
  }
  if (data.unlinkedSpecs && data.unlinkedSpecs.length > 0) {
    lines.push(`## 未调用的 Swagger 契约（${data.unlinkedSpecs.length}）`, "");
    for (const u of data.unlinkedSpecs) {
      lines.push(
        `- **${u.method}** \`${u.specPath}\` — ${u.summary ?? "-"}（\`${u.specFileAbsPath}\`）`,
      );
    }
  }
  return lines.join("\n");
}

function formatStatsMarkdown(data: { repos: RepoKbStatEntry[] }): string {
  const lines = [
    `# 代码知识索引覆盖率（${data.repos.length} 个仓库）`,
    "",
    "| 仓库 | 页面数 | 标题覆盖率 | 文案数 | API 封装 | Swagger 文档 | 已关联 API | 过期 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const r of data.repos) {
    lines.push(
      `| \`${r.repo}\` | ${r.pages} | ${r.pagesWithTitles}/${r.pages} (${r.titleCoveragePct}%) | ${r.terms} | ${r.apis} | ${r.specs} | ${r.linkedApis} | ${r.stale ? "是" : "否"} |`,
    );
  }
  return lines.join("\n");
}

function formatOverviewMarkdown(data: KbOverviewResult): string {
  const lines = [
    "# 工作区代码知识总览",
    "",
    `- **L0 总览文件**：\`${data.overviewFile}\`（${data.overviewExists ? "已存在" : "尚未生成"}）`,
    "",
    data.overviewContent || "（尚未生成 L0 总览，可使用 kb-maintain Skill 起草）",
    "",
    "## L1 仓库手册",
    "",
  ];
  for (const hb of data.handbooks) {
    lines.push(`- \`${hb.repo}\`：\`${hb.path}\`（${hb.exists ? "已存在" : "未生成"}）`);
  }
  return lines.join("\n");
}

function formatImpactMarkdown(data: KbImpactResult): string {
  const lines = [
    `# 文件影响面分析：\`${data.repo}\` / \`${data.targetFile}\``,
    "",
    `- **分析策略**：\`${data.strategy}\``,
    `- **直接引用方**：${data.directImporters.length} 个文件`,
    `- **受影响页面**：${data.affectedPages.length} 个页面`,
    "",
    "## 受影响页面",
    "",
  ];
  if (data.affectedPages.length === 0) {
    lines.push("（未映射到页面地图中的页面）");
  } else {
    for (const p of data.affectedPages) {
      lines.push(
        `- \`${p.id}\`（${p.titles.join(" / ") || "-"}）经由 \`${p.viaFiles.join(", ")}\``,
      );
    }
  }
  lines.push("", "## 直接引用文件", "");
  if (data.directImporters.length === 0) {
    lines.push("（未发现直接引用该文件的本地模块）");
  } else {
    for (const imp of data.directImporters.slice(0, 30)) {
      lines.push(`- \`${imp.absPath}\``);
    }
  }
  return lines.join("\n");
}

export function attachKbSubcommands(kb: Command): void {
  kb.command("build [repo]")
    .description("全量构建全部或指定仓库的代码知识索引（页面地图、文案、API 与可选 Swagger 关联）")
    .action(async function (this: Command, repo?: string) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return buildKb(config, { repo, incremental: false });
        },
        formatBuildMarkdown,
      );
    });

  kb.command("refresh [repo]")
    .description("增量刷新全部或指定仓库的代码知识索引（无变更则跳过）")
    .action(async function (this: Command, repo?: string) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return buildKb(config, { repo, incremental: true });
        },
        formatBuildMarkdown,
      );
    });

  kb.command("overview [repo]")
    .description("输出 L0 仓库总览（AGENTS.md 标记区间）以及 L1 仓库手册绝对路径")
    .action(async function (this: Command, repo?: string) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return getKbOverview(config, repo);
        },
        formatOverviewMarkdown,
      );
    });

  kb.command("search <query>")
    .description("混合检索页面地图与中文文案索引（BM25 + 中文 bigram）")
    .option("--repo <repo>", "限定在指定仓库内检索")
    .option("--limit <n>", "返回条数上限（默认 20）", "20")
    .action(async function (
      this: Command,
      query: string,
      opts: { repo?: string; limit?: string },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          const limit = opts.limit ? parsePositiveInt(opts.limit, "--limit") : 20;
          return searchKb(config, query, { repo: opts.repo, limit });
        },
        formatSearchMarkdown,
      );
    });

  kb.command("page <repo> <routePath>")
    .description("查看指定仓库中某个路由（或页面 ID）的完整组件、子组件与 API 详情")
    .action(async function (this: Command, repo: string, routePath: string) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return getKbPage(config, repo, routePath);
        },
        formatPageMarkdown,
      );
    });

  kb.command("api <query>")
    .description("按路径、函数名或中文说明查询 API 封装及关联的 Swagger 契约局部展开")
    .option("--repo <repo>", "限定在指定仓库内查询")
    .option("--limit <n>", "返回条数上限（默认 10）", "10")
    .option("--include-unlinked", "同时检索 Swagger 中尚未被前端封装调用的接口", false)
    .action(async function (
      this: Command,
      query: string,
      opts: { repo?: string; limit?: string; includeUnlinked?: boolean },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          const limit = opts.limit ? parsePositiveInt(opts.limit, "--limit") : 10;
          return queryKbApi(config, query, {
            repo: opts.repo,
            limit,
            includeUnlinked: Boolean(opts.includeUnlinked),
          });
        },
        formatApiMarkdown,
      );
    });

  kb.command("impact <repo> <file>")
    .description("分析谁引用了指定文件及受影响页面（优先读取 graphify-out/graph.json，无则单层 import 反向扫描）")
    .action(async function (this: Command, repo: string, file: string) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return analyzeFileImpact(config, repo, file);
        },
        formatImpactMarkdown,
      );
    });

  kb.command("stats")
    .description("输出每个仓库的索引覆盖率（页面数、标题覆盖率、文案数、API 与 Swagger 关联数）")
    .action(async function (this: Command) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return getKbStats(config);
        },
        formatStatsMarkdown,
      );
    });
}

export function registerKbCommands(program: Command): void {
  const kb = program
    .command("kb")
    .description("代码知识库：构建索引、混合检索、页面详情、API 契约与覆盖率统计");
  attachKbSubcommands(kb);
}
