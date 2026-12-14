import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { loadConfig, type ResolvedAdfConfig } from "@adf/config";
import {
  createConnectorDoctorTasks,
  createLanhuClient,
  createWecomClient,
  createZentaoClient,
  ZENTAO_RESOLUTIONS,
} from "@adf/connectors";
import {
  formatErrorEnvelope,
  getOrUpdateRunStatus,
  initRun,
  redactObject,
  RUN_STAGES,
  runDoctorChecks,
} from "@adf/core";
import {
  analyzeFileImpact,
  buildKb,
  createKbDoctorTask,
  getKbOverview,
  getKbPage,
  getKbStats,
  queryKbApi,
  searchKb,
} from "@adf/kb";
import { confirmZentaoBugMatch, matchZentaoBug, VisualEvidenceSchema } from "@adf/match";
import {
  checkWorktree,
  cleanWorktree,
  commitWorktree,
  createGitRemoteDoctorTasks,
  createWorktree,
  diffWorktree,
  discoverRepos,
  listWorktrees,
} from "@adf/ws";

export interface CreateAdfMcpServerOptions {
  configPath?: string;
  env?: NodeJS.ProcessEnv;
}

function okResult(data: unknown) {
  const safe = redactObject(data);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(safe, null, 2) }],
  };
}

function errorResult(error: unknown) {
  const { envelope } = formatErrorEnvelope(error);
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(envelope, null, 2) }],
  };
}

async function runTool(fn: () => Promise<unknown> | unknown) {
  try {
    const data = await fn();
    return okResult(data);
  } catch (error) {
    return errorResult(error);
  }
}

export function createAdfMcpServer(options: CreateAdfMcpServerOptions = {}): McpServer {
  const runtimeEnv = options.env ?? process.env;
  const getConfig = (): ResolvedAdfConfig =>
    loadConfig({
      configPath: options.configPath,
      env: runtimeEnv,
    });
  const getZentao = () => createZentaoClient(getConfig(), { env: runtimeEnv });

  const server = new McpServer({
    name: "adf-mcp",
    version: "0.1.0",
  });

  // 1. Diagnostics
  server.registerTool(
    "adf_doctor",
    {
      title: "环境与数据源健康检查",
      description: "并行检查 Node、禅道、蓝湖、企业微信、工作区 Git 远端、知识库索引与 Playwright 状态",
      inputSchema: {
        timeoutMs: z.number().int().positive().optional().describe("单项检查超时毫秒数（默认 8000）"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ timeoutMs }) =>
      runTool(async () => {
        const config = getConfig();
        const tasks = [
          ...createConnectorDoctorTasks(config),
          ...createGitRemoteDoctorTasks(config),
          createKbDoctorTask(config),
        ];
        return runDoctorChecks(tasks, timeoutMs ?? 8000);
      }),
  );

  // 2. Zentao read-only & confirm-gated write tools
  server.registerTool(
    "zentao_me",
    {
      title: "禅道当前用户",
      description: "获取当前登录的禅道用户信息",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => runTool(async () => getZentao().getMe()),
  );

  server.registerTool(
    "zentao_products",
    {
      title: "禅道产品列表",
      description: "列出禅道全部产品",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      runTool(async () => {
        const products = await getZentao().listProducts();
        return { total: products.length, products };
      }),
  );

  server.registerTool(
    "zentao_projects",
    {
      title: "禅道项目列表",
      description: "列出禅道全部项目",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      runTool(async () => {
        const projects = await getZentao().listProjects();
        return { total: projects.length, projects };
      }),
  );

  server.registerTool(
    "zentao_bugs",
    {
      title: "查询禅道 Bug 列表",
      description: "列出并本地过滤禅道 Bug；mine=true 时跨全部产品和项目聚合去重",
      inputSchema: {
        mine: z.boolean().optional().describe("仅返回指派给当前用户的 Bug"),
        status: z.string().optional().describe("状态过滤：active / resolved / closed"),
        productId: z.number().int().positive().optional().describe("限定产品 ID"),
        projectId: z.number().int().positive().optional().describe("限定项目 ID"),
        limit: z.number().int().positive().optional().describe("限制返回条数"),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(async () =>
        getZentao().listBugs({
          mine: args.mine,
          status: args.status,
          productId: args.productId,
          projectId: args.projectId,
          limit: args.limit,
        }),
      ),
  );

  server.registerTool(
    "zentao_bug",
    {
      title: "获取禅道 Bug 详情",
      description: "拉取单个禅道 Bug 详情，转换 steps 为 Markdown，可选下载附件与截图到本地 runs 目录",
      inputSchema: {
        id: z.number().int().positive().describe("禅道 Bug ID"),
        download: z.boolean().optional().describe("是否下载图片附件与写盘（默认 true）"),
        outDir: z.string().optional().describe("自定义输出目录"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ id, download, outDir }) =>
      runTool(async () =>
        getZentao().getBug(id, {
          download: download !== false,
          outDir,
        }),
      ),
  );

  server.registerTool(
    "zentao_comment",
    {
      title: "向禅道 Bug 添加备注（需 confirm）",
      description:
        "写操作：confirm=false（默认）仅返回 dry-run 预览与 CONFIRM_REQUIRED 错误；必须经用户明确同意后才能传 confirm=true",
      inputSchema: {
        id: z.number().int().positive().describe("禅道 Bug ID"),
        comment: z.string().min(1).describe("备注正文"),
        confirm: z.boolean().default(false).describe("确认执行实际回写（默认 false 做 dry-run）"),
      },
      annotations: { readOnlyHint: false },
    },
    async ({ id, comment, confirm }) =>
      runTool(async () =>
        getZentao().commentBug(id, {
          comment,
          confirm: Boolean(confirm),
        }),
      ),
  );

  server.registerTool(
    "zentao_resolve",
    {
      title: "解决禅道 Bug（需 confirm）",
      description:
        "写操作：confirm=false（默认）仅返回 dry-run 预览与 CONFIRM_REQUIRED 错误；必须经用户明确同意后才能传 confirm=true",
      inputSchema: {
        id: z.number().int().positive().describe("禅道 Bug ID"),
        resolution: z.enum(ZENTAO_RESOLUTIONS).default("fixed").describe("解决方案"),
        comment: z.string().optional().describe("可选附带备注"),
        resolvedBuild: z.string().optional().describe("解决版本（默认 trunk）"),
        duplicateBug: z.number().int().positive().optional().describe("重复 Bug ID"),
        assignedTo: z.string().optional().describe("解决后指派给的账号"),
        confirm: z.boolean().default(false).describe("确认执行实际解决（默认 false 做 dry-run）"),
      },
      annotations: { readOnlyHint: false },
    },
    async (args) =>
      runTool(async () =>
        getZentao().resolveBug(args.id, {
          resolution: args.resolution,
          comment: args.comment,
          resolvedBuild: args.resolvedBuild,
          duplicateBug: args.duplicateBug,
          assignedTo: args.assignedTo,
          confirm: Boolean(args.confirm),
        }),
      ),
  );

  // 3. Lanhu & WeCom read-only connectors
  server.registerTool(
    "lanhu_design",
    {
      title: "读取蓝湖设计稿信息",
      description: "通过本地 mcp-lanhu 读取蓝湖单张画板或项目设计稿元数据",
      inputSchema: {
        url: z.string().url().describe("蓝湖设计稿 URL"),
        mode: z.enum(["list", "analyze", "tokens", "slices"]).optional().describe("调用模式（默认 list）"),
        designNames: z.string().optional().describe("画板名或 all"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ url, mode, designNames }) =>
      runTool(async () => createLanhuClient(getConfig()).getDesign(url, { mode: mode ?? "list", designNames })),
  );

  server.registerTool(
    "wecom_doc",
    {
      title: "读取企业微信文档",
      description: "解析企业微信 docid 并调用 wecom-cli 导出 Markdown 路径",
      inputSchema: {
        url: z.string().min(1).describe("企业微信文档 URL 或 docid"),
        contentType: z.enum(["markdown", "text", "ooxml"]).optional().describe("内容格式（默认 markdown）"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ url, contentType }) =>
      runTool(async () => createWecomClient().getDoc(url, { contentType: contentType ?? "markdown" })),
  );

  // 4. Knowledge Base (kb.*)
  server.registerTool(
    "kb_overview",
    {
      title: "读取代码知识库 L0 总览与 L1 手册索引",
      description: "返回工作区根 AGENTS.md 的 L0 总览以及各仓库 L1 手册路径",
      inputSchema: {
        repo: z.string().optional().describe("可选：限定单个仓库"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ repo }) => runTool(() => getKbOverview(getConfig(), repo)),
  );

  server.registerTool(
    "kb_search",
    {
      title: "混合检索前端页面与 UI 文案",
      description: "使用 BM25 + 中文 bigram 跨仓库检索路由页面与界面文案",
      inputSchema: {
        query: z.string().min(1).describe("搜索关键词（页面标题、Tab 文案、按钮、路由等）"),
        repo: z.string().optional().describe("可选：限定单个仓库"),
        limit: z.number().int().positive().max(50).optional().describe("返回条数上限（默认 20）"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, repo, limit }) => runTool(() => searchKb(getConfig(), query, { repo, limit })),
  );

  server.registerTool(
    "kb_page",
    {
      title: "查看页面组件、子组件与关联 API 详情",
      description: "按仓库名与路由路径获取页面地图详情",
      inputSchema: {
        repo: z.string().min(1).describe("仓库名"),
        routePath: z.string().min(1).describe("页面路由路径"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ repo, routePath }) => runTool(() => getKbPage(getConfig(), repo, routePath)),
  );

  server.registerTool(
    "kb_api",
    {
      title: "查询前端 API 封装与可选 Swagger 摘要",
      description: "按接口路径、函数名或中文说明查询 API 封装及关联的 Swagger/OpenAPI 局部契约（Swagger 仅作重要参考）",
      inputSchema: {
        query: z.string().min(1).describe("API 关键词"),
        repo: z.string().optional().describe("可选：限定仓库"),
        limit: z.number().int().positive().max(30).optional().describe("返回条数上限（默认 10）"),
        includeUnlinked: z.boolean().optional().describe("是否同时检索未被引用的 Swagger 接口"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, repo, limit, includeUnlinked }) =>
      runTool(() => queryKbApi(getConfig(), query, { repo, limit, includeUnlinked })),
  );

  server.registerTool(
    "kb_impact",
    {
      title: "分析文件反向依赖与受影响页面",
      description: "优先使用仓库 Graphify graph.json，缺失时回退为 1 层反向 import 扫描",
      inputSchema: {
        repo: z.string().min(1).describe("仓库名"),
        file: z.string().min(1).describe("相对仓库路径或绝对路径"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ repo, file }) => runTool(() => analyzeFileImpact(getConfig(), repo, file)),
  );

  server.registerTool(
    "kb_stats",
    {
      title: "查看知识库索引覆盖率与过期状态",
      description: "输出各仓库页面数、文案数、API 封装数、Swagger 关联数与是否过期",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => runTool(async () => getKbStats(getConfig())),
  );

  server.registerTool(
    "kb_refresh",
    {
      title: "增量刷新代码知识库索引",
      description: "只重新解析发生变更的仓库索引（不修改业务代码）",
      inputSchema: {
        repo: z.string().optional().describe("可选：仅刷新指定仓库"),
      },
      annotations: { readOnlyHint: false },
    },
    async ({ repo }) => runTool(async () => buildKb(getConfig(), { repo, incremental: true })),
  );

  // 5. Semantic Match & L3 Memory (match.*)
  server.registerTool(
    "match_bug",
    {
      title: "多信号语义匹配定位 Bug",
      description: "结合禅道 Bug 文本与可选视觉证据定位候选仓库、页面、文件及证据缺口（gaps）",
      inputSchema: {
        bugId: z.number().int().positive().describe("禅道 Bug ID"),
        evidencePath: z.string().optional().describe("可选：VisualEvidence JSON 文件路径"),
        visualEvidence: VisualEvidenceSchema.optional().describe("可选：直接内联传入 VisualEvidence 对象"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ bugId, evidencePath, visualEvidence }) =>
      runTool(async () =>
        matchZentaoBug(getConfig(), bugId, {
          evidencePath,
          visualEvidence,
        }),
      ),
  );

  server.registerTool(
    "match_confirm",
    {
      title: "写入已确认的 Bug 定位至 L3 经验库",
      description: "仅在用户确认定位或验收通过后调用，更新 matches.jsonl、module-prior.json 与 lanhu-repo.json",
      inputSchema: {
        bugId: z.number().int().positive().describe("禅道 Bug ID"),
        repo: z.string().min(1).describe("确认归属的仓库名"),
        files: z.array(z.string().min(1)).min(1).describe("确认涉及的文件列表"),
        page: z.string().optional().describe("确认归属的页面路由或 ID"),
        confirmedBy: z.enum(["user", "agent-verified"]).default("user").describe("确认来源"),
      },
      annotations: { readOnlyHint: false },
    },
    async ({ bugId, repo, files, page, confirmedBy }) =>
      runTool(async () =>
        confirmZentaoBugMatch(getConfig(), {
          bugId,
          repo,
          files,
          page,
          confirmedBy,
        }),
      ),
  );

  // 6. Workspace & Worktree (ws.*)
  server.registerTool(
    "ws_repos",
    {
      title: "列出工作区前端仓库清单",
      description: "扫描或读取工作区 git 仓库自动发现信息（类型、包管理、脚本、域名、子应用）",
      inputSchema: {
        refresh: z.boolean().optional().describe("是否忽略缓存重新扫描"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ refresh }) => runTool(() => discoverRepos(getConfig(), { refresh: Boolean(refresh) })),
  );

  server.registerTool(
    "ws_list",
    {
      title: "列出当前隔离 worktree",
      description: "查看当前所有由 adf 创建的隔离 worktree、分支、改动数与 dev server 状态",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => runTool(() => listWorktrees(getConfig())),
  );

  server.registerTool(
    "ws_create",
    {
      title: "创建隔离 git worktree",
      description: "在 .adf/worktrees/ 下创建隔离 worktree（分支 adf/<taskId>），不修改主工作区、不 fetch/pull",
      inputSchema: {
        repo: z.string().min(1).describe("仓库名"),
        taskId: z.string().min(1).describe("任务 ID，如 zentao-1001"),
        base: z.string().optional().describe("基准分支或 commit（默认仓库当前分支）"),
        installDeps: z.boolean().optional().describe("是否自动安装依赖（默认 true）"),
      },
      annotations: { readOnlyHint: false },
    },
    async ({ repo, taskId, base, installDeps }) =>
      runTool(async () =>
        createWorktree(getConfig(), repo, {
          taskId,
          base,
          installDeps: installDeps !== false,
        }),
      ),
  );

  server.registerTool(
    "ws_diff",
    {
      title: "获取 worktree 改动摘要与 diff.patch",
      description: "导出隔离 worktree 的改动文件列表与完整 diff.patch 路径",
      inputSchema: {
        taskId: z.string().min(1).describe("任务 ID"),
        repo: z.string().optional().describe("可选：仓库名"),
        outPath: z.string().optional().describe("可选：自定义 diff.patch 输出路径"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ taskId, repo, outPath }) =>
      runTool(async () => diffWorktree(getConfig(), taskId, { repo, outPath })),
  );

  server.registerTool(
    "ws_check",
    {
      title: "运行 worktree 静态检查",
      description: "在隔离 worktree 内运行 lint 与 type-check，区分本次改动与存量诊断",
      inputSchema: {
        taskId: z.string().min(1).describe("任务 ID"),
        repo: z.string().optional().describe("可选：仓库名"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ taskId, repo }) => runTool(async () => checkWorktree(getConfig(), taskId, { repo })),
  );

  server.registerTool(
    "ws_commit",
    {
      title: "在隔离分支本地提交改动（需 confirm）",
      description:
        "写操作（仅本地 commit，绝不 push）：confirm=false（默认）仅返回 dry-run 与 CONFIRM_REQUIRED；必须经用户同意后再传 confirm=true",
      inputSchema: {
        taskId: z.string().min(1).describe("任务 ID"),
        message: z.string().min(1).describe("提交信息，如 fix(zentao#1001): 调整默认 tab"),
        repo: z.string().optional().describe("可选：仓库名"),
        confirm: z.boolean().default(false).describe("确认执行本地提交（默认 false 做 dry-run）"),
      },
      annotations: { readOnlyHint: false },
    },
    async ({ taskId, message, repo, confirm }) =>
      runTool(async () =>
        commitWorktree(getConfig(), taskId, {
          message,
          repo,
          confirm: Boolean(confirm),
        }),
      ),
  );

  server.registerTool(
    "ws_clean",
    {
      title: "清理隔离 worktree",
      description: "停止关联 dev server 并移除 worktree；仅无新增提交时安全删分支，有提交时保留分支",
      inputSchema: {
        taskId: z.string().min(1).describe("任务 ID"),
        repo: z.string().optional().describe("可选：仓库名"),
      },
      annotations: { readOnlyHint: false },
    },
    async ({ taskId, repo }) => runTool(async () => cleanWorktree(getConfig(), taskId, { repo })),
  );

  // 7. Run State Machine (run.*)
  server.registerTool(
    "run_init",
    {
      title: "初始化任务目录与状态机",
      description: "创建 .adf/runs/<runId>/ 及 state.json、input/、shots/",
      inputSchema: {
        type: z.string().min(1).describe("任务类型，如 zentao"),
        ref: z.string().min(1).describe("任务编号，如 1001"),
        runId: z.string().optional().describe("可选自定义 runId"),
        note: z.string().optional().describe("初始备注"),
      },
      annotations: { readOnlyHint: false },
    },
    async ({ type, ref, runId, note }) =>
      runTool(() => initRun(getConfig().paths.runsDir, type, ref, { runId, note })),
  );

  server.registerTool(
    "run_status",
    {
      title: "查询或推进任务状态",
      description: `查询 state.json 或推进任务 stage（可选值：${RUN_STAGES.join(" | ")}）`,
      inputSchema: {
        runId: z.string().min(1).describe("任务 runId"),
        stage: z.enum(RUN_STAGES).optional().describe("推进到的新阶段"),
        repo: z.string().optional().describe("记录仓库名"),
        worktree: z.string().optional().describe("记录 worktree 路径"),
        branch: z.string().optional().describe("记录分支名"),
        note: z.string().optional().describe("历史说明文字"),
      },
      annotations: { readOnlyHint: false },
    },
    async ({ runId, stage, repo, worktree, branch, note }) =>
      runTool(() =>
        getOrUpdateRunStatus(getConfig().paths.runsDir, runId, {
          stage,
          repo,
          worktree,
          branch,
          note,
        }),
      ),
  );

  return server;
}
