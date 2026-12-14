import fs from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { AdfError, EXIT_ARG_ERROR } from "@adf/core";
import {
  createZentaoClient,
  formatBugDetailMarkdown,
  ZENTAO_RESOLUTIONS,
  type ZentaoBugSummary,
  type ZentaoCommentResult,
  type ZentaoMe,
  type ZentaoProduct,
  type ZentaoProject,
  type ZentaoResolveResult,
} from "@adf/connectors";
import { loadCliConfig, parsePositiveInt, runCommandAction } from "../helpers.js";

function formatMeMarkdown(me: ZentaoMe): string {
  return [
    "# 禅道当前用户",
    "",
    `- **账号**：\`${me.account}\``,
    `- **姓名**：${me.realname}`,
    ...(me.id !== undefined ? [`- **ID**：${me.id}`] : []),
    ...(me.role ? [`- **角色**：${me.role}`] : []),
  ].join("\n");
}

function formatProductsMarkdown(products: ZentaoProduct[]): string {
  const lines = [
    `# 禅道产品列表（${products.length}）`,
    "",
    "| ID | 名称 | 状态 | 活跃 Bug |",
    "| --- | --- | --- | --- |",
  ];
  for (const p of products) {
    lines.push(`| ${p.id} | ${p.name} | ${p.status ?? "-"} | ${p.activeBugs ?? "-"} |`);
  }
  return lines.join("\n");
}

function formatProjectsMarkdown(projects: ZentaoProject[]): string {
  const lines = [
    `# 禅道项目列表（${projects.length}）`,
    "",
    "| ID | 名称 | 状态 | 模式 |",
    "| --- | --- | --- | --- |",
  ];
  for (const p of projects) {
    lines.push(`| ${p.id} | ${p.name} | ${p.status ?? "-"} | ${p.model ?? "-"} |`);
  }
  return lines.join("\n");
}

function formatBugsMarkdown(data: { total: number; bugs: ZentaoBugSummary[] }): string {
  const lines = [
    `# 禅道 Bug 列表（显示 ${data.bugs.length} / 共 ${data.total}）`,
    "",
    "| ID | 标题 | 状态 | 严重度 | 产品 / 项目 | 指派给 |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const b of data.bugs) {
    const scope = [b.productName ?? (b.product ? `#${b.product}` : ""), b.projectName ?? ""]
      .filter(Boolean)
      .join(" / ");
    const assignee = b.assignedTo ? `${b.assignedTo.realname}(${b.assignedTo.account})` : "-";
    lines.push(
      `| ${b.id} | ${b.title.replace(/\|/g, "\\|")} | ${b.status} | ${b.severity ?? "-"} | ${scope || "-"} | ${assignee} |`,
    );
  }
  return lines.join("\n");
}

function readRequiredTextFile(filePath: string, flagName: string): { absPath: string; content: string } {
  const absPath = path.resolve(filePath);
  if (!fs.existsSync(absPath)) {
    throw new AdfError("FILE_NOT_FOUND", `${flagName} 指定的文件不存在: ${absPath}`, {
      exitCode: EXIT_ARG_ERROR,
    });
  }
  return { absPath, content: fs.readFileSync(absPath, "utf8") };
}

function formatCommentMarkdown(res: ZentaoCommentResult): string {
  return [
    `# 已为禅道 Bug #${res.bugId} 添加备注`,
    "",
    `- **接口**：\`${res.endpointUsed}\``,
    `- **备注字数**：${res.commentLength}`,
  ].join("\n");
}

function formatResolveMarkdown(res: ZentaoResolveResult): string {
  return [
    `# 已解决禅道 Bug #${res.bugId}`,
    "",
    `- **解决方案**：\`${res.resolution}\``,
    `- **影响/解决版本**：\`${res.resolvedBuild}\``,
    `- **接口**：\`${res.endpointUsed}\``,
  ].join("\n");
}

export function registerZentaoCommands(program: Command): void {
  const zentao = program
    .command("zentao")
    .description("禅道 REST v1 接口：查询用户、产品、项目与 Bug 详情（含附件下载）");

  zentao
    .command("me")
    .description("获取当前登录的禅道用户信息")
    .action(async function (this: Command) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          const client = createZentaoClient(config);
          return client.getMe();
        },
        formatMeMarkdown,
      );
    });

  zentao
    .command("products")
    .description("列出禅道全部产品")
    .action(async function (this: Command) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          const client = createZentaoClient(config);
          const products = await client.listProducts();
          return { total: products.length, products };
        },
        (data) => formatProductsMarkdown(data.products),
      );
    });

  zentao
    .command("projects")
    .description("列出禅道全部项目")
    .action(async function (this: Command) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          const client = createZentaoClient(config);
          const projects = await client.listProjects();
          return { total: projects.length, projects };
        },
        (data) => formatProjectsMarkdown(data.projects),
      );
    });

  zentao
    .command("bugs")
    .description("列出并本地过滤禅道 Bug（--mine 跨全部产品与项目聚合去重）")
    .option("--mine", "仅返回指派给当前用户的 Bug", false)
    .option("--status <status>", "按状态本地过滤，例如 active / resolved / closed")
    .option("--product <id>", "仅拉取指定产品 ID 下的 Bug")
    .option("--project <id>", "仅拉取指定项目 ID 下的 Bug")
    .option("--limit <n>", "限制返回条数")
    .action(async function (
      this: Command,
      opts: {
        mine?: boolean;
        status?: string;
        product?: string;
        project?: string;
        limit?: string;
      },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          const client = createZentaoClient(config);
          return client.listBugs({
            mine: Boolean(opts.mine),
            status: opts.status,
            productId: opts.product ? parsePositiveInt(opts.product, "--product") : undefined,
            projectId: opts.project ? parsePositiveInt(opts.project, "--project") : undefined,
            limit: opts.limit ? parsePositiveInt(opts.limit, "--limit") : undefined,
          });
        },
        formatBugsMarkdown,
      );
    });

  zentao
    .command("bug <id>")
    .description("获取单个禅道 Bug 详情，转换 steps 为 Markdown 并下载图片/附件")
    .option("--no-download", "仅返回详情，不下载图片/附件且不落盘")
    .option("--out-dir <dir>", "自定义输出目录（默认 <dataDir>/runs/zentao-<id>/）")
    .action(async function (
      this: Command,
      idArg: string,
      opts: { download?: boolean; outDir?: string },
    ) {
      await runCommandAction(
        this,
        async () => {
          const id = parsePositiveInt(idArg, "Bug ID");
          const config = loadCliConfig(this);
          const client = createZentaoClient(config);
          return client.getBug(id, {
            download: opts.download !== false,
            outDir: opts.outDir,
          });
        },
        formatBugDetailMarkdown,
      );
    });

  zentao
    .command("comment <id>")
    .description("向禅道 Bug 添加备注（写操作：未带 --confirm 时仅做 dry-run，退出码 3）")
    .requiredOption("--file <md>", "包含备注正文的 Markdown/文本文件路径")
    .option("--confirm", "确认执行实际回写（必须先获用户明确同意）", false)
    .action(async function (
      this: Command,
      idArg: string,
      opts: { file: string; confirm?: boolean },
    ) {
      await runCommandAction(
        this,
        async () => {
          const id = parsePositiveInt(idArg, "Bug ID");
          const { absPath, content } = readRequiredTextFile(opts.file, "--file");
          const config = loadCliConfig(this);
          const client = createZentaoClient(config);
          return client.commentBug(id, {
            comment: content,
            sourceFile: absPath,
            confirm: Boolean(opts.confirm),
          });
        },
        formatCommentMarkdown,
      );
    });

  zentao
    .command("resolve <id>")
    .description(
      `解决禅道 Bug（写操作：未带 --confirm 时仅做 dry-run，退出码 3；resolution 可选：${ZENTAO_RESOLUTIONS.join(" | ")}）`,
    )
    .option("--resolution <resolution>", "解决方案", "fixed")
    .option("--comment-file <md>", "可选：附带备注正文文件路径")
    .option("--resolved-build <build>", "可选：解决版本（默认 trunk）", "trunk")
    .option("--duplicate-bug <id>", "当 resolution=duplicate 时指定重复 Bug ID")
    .option("--assigned-to <account>", "可选：解决后指派给的禅道账号")
    .option("--confirm", "确认执行实际解决操作（必须先获用户明确同意）", false)
    .action(async function (
      this: Command,
      idArg: string,
      opts: {
        resolution: string;
        commentFile?: string;
        resolvedBuild?: string;
        duplicateBug?: string;
        assignedTo?: string;
        confirm?: boolean;
      },
    ) {
      await runCommandAction(
        this,
        async () => {
          const id = parsePositiveInt(idArg, "Bug ID");
          const commentInfo = opts.commentFile
            ? readRequiredTextFile(opts.commentFile, "--comment-file")
            : undefined;
          const config = loadCliConfig(this);
          const client = createZentaoClient(config);
          return client.resolveBug(id, {
            resolution: opts.resolution,
            comment: commentInfo?.content,
            commentFile: commentInfo?.absPath,
            resolvedBuild: opts.resolvedBuild,
            duplicateBug: opts.duplicateBug
              ? parsePositiveInt(opts.duplicateBug, "--duplicate-bug")
              : undefined,
            assignedTo: opts.assignedTo,
            confirm: Boolean(opts.confirm),
          });
        },
        formatResolveMarkdown,
      );
    });
}
