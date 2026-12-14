import type { Command } from "commander";
import { writeJsonFile } from "@adf/core";
import {
  checkWorktree,
  type CheckWorktreeResult,
  cleanWorktree,
  type CleanWorktreeResult,
  commitWorktree,
  type CommitWorktreeResult,
  createWorktree,
  type CreateWorktreeResult,
  diffWorktree,
  type DiffWorktreeResult,
  discoverRepos,
  listWorktrees,
  type ReposIndex,
  startDevServer,
  type StartDevServerResult,
  stopDevServer,
  type StopDevServerResult,
  type WorktreeListItem,
} from "@adf/ws";
import { loadCliConfig, parsePositiveInt, runCommandAction } from "../helpers.js";

function formatReposMarkdown(index: ReposIndex): string {
  const lines = [
    `# 工作区仓库清单（${index.repos.length} 个）`,
    "",
    `- **工作区根目录**：\`${index.workspaceRoot}\``,
    `- **缓存索引路径**：\`${index.indexPath}\``,
    `- **覆盖配置**：${index.overrideLoaded ? `已加载 (\`${index.overridePath}\`)` : "未配置（使用自动推断）"}`,
    "",
    "| 仓库 | 类型 | 包管理 | dev / lint / type-check | 域名 / basePaths | 子应用 |",
    "| --- | --- | --- | --- | --- | --- |",
  ];

  for (const r of index.repos) {
    const cmds = [r.scripts.dev, r.scripts.lint, r.scripts.typeCheck].filter(Boolean).join(" ; ") || "-";
    const hostInfo = [...r.domains, ...r.basePaths].slice(0, 4).join(", ") || "-";
    const apps = r.apps.length > 0 ? `${r.apps.length} app(s)` : "-";
    lines.push(
      `| \`${r.name}\` | ${r.type} | ${r.packageManager} | ${cmds.replace(/\|/g, "\\|")} | ${hostInfo.replace(/\|/g, "\\|")} | ${apps} |`,
    );
  }
  return lines.join("\n");
}

function formatCreateMarkdown(data: CreateWorktreeResult): string {
  const lines = [
    `# 已创建隔离 worktree：\`${data.repo}\` / \`${data.taskId}\``,
    "",
    `- **worktree 路径**：\`${data.worktreePath}\``,
    `- **分支**：\`${data.branch}\`（基于 \`${data.baseBranch}\`）`,
    `- **依赖安装**：${data.dependenciesInstalled ? `完成（\`${data.installCommand}\`，${data.installDurationMs ?? 0}ms）` : "未执行或失败"}`,
  ];
  if (data.mainWorktreeNotice) {
    lines.push(`- **主工作区提示**：${data.mainWorktreeNotice}`);
  }
  return lines.join("\n");
}

function formatListMarkdown(data: { worktrees: WorktreeListItem[] }): string {
  const lines = [
    `# 当前隔离 worktree 列表（${data.worktrees.length} 个）`,
    "",
    "| 仓库 | 任务 ID | 分支 | 改动文件 | 新提交 | dev server | 路径 |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const w of data.worktrees) {
    const dev = w.devServer?.running ? `${w.devServer.url} (PID ${w.devServer.pid})` : "-";
    lines.push(
      `| \`${w.repo}\` | \`${w.taskId}\` | \`${w.branch}\` | ${w.dirtyFiles} | ${w.aheadCommits} | ${dev} | \`${w.worktreePath}\` |`,
    );
  }
  return lines.join("\n");
}

function formatCleanMarkdown(data: CleanWorktreeResult): string {
  const lines = [
    `# 清理 worktree：\`${data.repo}\` / \`${data.taskId}\``,
    "",
    `- **worktree 已移除**：${data.worktreeRemoved ? "是" : "否"}`,
    `- **分支 \`${data.branch}\`**：${data.branchDeleted ? "已安全删除（无新增提交）" : "已保留"}`,
    ...(data.devServerStopped ? ["- **dev server**：已停止"] : []),
    ...(data.note ? [`- **说明**：${data.note}`] : []),
  ];
  return lines.join("\n");
}

function formatDiffMarkdown(data: DiffWorktreeResult): string {
  const lines = [
    `# worktree 改动摘要：\`${data.repo}\` / \`${data.taskId}\``,
    "",
    `- **分支**：\`${data.branch}\``,
    `- **完整 diff 路径**：\`${data.diffPatchPath}\``,
    `- **改动文件数**：${data.files.length}`,
  ];
  if (data.files.length > 0) {
    lines.push("", "## 文件列表", "");
    for (const f of data.files) {
      lines.push(`- \`[${f.status}]\` \`${f.file}\``);
    }
  }
  if (data.stat) {
    lines.push("", "```text", data.stat, "```");
  }
  return lines.join("\n");
}

function formatCheckMarkdown(data: CheckWorktreeResult): string {
  const lines = [
    `# worktree 质量检查：\`${data.repo}\` / \`${data.taskId}\`（${data.ok ? "通过" : "未通过"}）`,
    "",
    `- **本次改动文件（${data.changedFiles.length}）**：${data.changedFiles.join(", ") || "无"}`,
    "",
    "| 检查项 | 范围 | 状态 | 本次改动问题 | 存量问题 | 耗时 |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const s of data.steps) {
    lines.push(
      `| \`${s.name}\` | ${s.scope} | ${s.ok ? "PASS" : "FAIL"} | ${s.changedFileIssues.length} | ${s.preExistingIssueCount} | ${s.durationMs}ms |`,
    );
  }
  return lines.join("\n");
}

function formatCommitMarkdown(data: CommitWorktreeResult): string {
  return [
    `# 已在隔离分支本地提交：\`${data.repo}\` / \`${data.taskId}\``,
    "",
    `- **分支**：\`${data.branch}\`（仅本地提交，未 push）`,
    `- **Commit SHA**：\`${data.commitSha}\``,
    `- **提交信息**：${data.message}`,
    `- **提交文件（${data.filesCommitted.length}）**：${data.filesCommitted.join(", ")}`,
  ].join("\n");
}

function formatDevStartMarkdown(data: StartDevServerResult): string {
  return [
    `# dev server ${data.alreadyRunning ? "已在运行" : "已启动"}：\`${data.repo}\` / \`${data.taskId}\``,
    "",
    `- **URL**：${data.url}`,
    `- **端口 / PID**：\`${data.port}\` / \`${data.pid}\``,
    `- **命令**：\`${data.cmd}\``,
    `- **日志路径**：\`${data.logPath}\``,
  ].join("\n");
}

function formatDevStopMarkdown(data: StopDevServerResult): string {
  return [
    `# 停止 dev server：\`${data.repo}\` / \`${data.taskId}\``,
    "",
    `- **进程已结束**：${data.stopped ? "是" : "否（本就未运行）"}`,
    ...(data.port !== undefined ? [`- **端口 \`${data.port}\` 已释放**：${data.portReleased ? "是" : "否"}`] : []),
  ].join("\n");
}

export function registerWsCommands(program: Command): void {
  const ws = program.command("ws").description("工作区管理：仓库自动发现与隔离 worktree 操作");

  ws.command("repos")
    .description("扫描工作区下所有 git 仓库，自动推断类型、包管理器、脚本、域名与子应用结构")
    .option("--refresh", "忽略缓存重新扫描并更新 .adf/index/repos.json", false)
    .action(async function (this: Command, opts: { refresh?: boolean }) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return discoverRepos(config, { refresh: Boolean(opts.refresh) });
        },
        formatReposMarkdown,
      );
    });

  ws.command("create <repo>")
    .description("为指定仓库创建隔离 git worktree（分支 adf/<taskId>），不修改主工作区、不 fetch/pull")
    .requiredOption("--task <taskId>", "任务 ID，例如 zentao-1001")
    .option("--base <branch>", "基准分支或 commit（默认使用仓库当前分支）")
    .option("--no-install", "跳过依赖安装")
    .action(async function (
      this: Command,
      repo: string,
      opts: { task: string; base?: string; install?: boolean },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return createWorktree(config, repo, {
            taskId: opts.task,
            base: opts.base,
            installDeps: opts.install !== false,
          });
        },
        formatCreateMarkdown,
      );
    });

  ws.command("list")
    .description("列出当前由 adf 创建的全部隔离 worktree 及状态")
    .action(async function (this: Command) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return listWorktrees(config);
        },
        formatListMarkdown,
      );
    });

  ws.command("clean <taskId>")
    .description("移除指定任务的 worktree；仅在无新提交时安全删除分支，否则保留分支")
    .option("--repo <repo>", "当同一 taskId 存在多个仓库 worktree 时指定仓库名")
    .action(async function (this: Command, taskId: string, opts: { repo?: string }) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return cleanWorktree(config, taskId, { repo: opts.repo });
        },
        formatCleanMarkdown,
      );
    });

  ws.command("diff <taskId>")
    .description("生成隔离 worktree 的改动摘要与完整 diff.patch 文件")
    .option("--repo <repo>", "指定仓库名")
    .option("--out <path>", "自定义 diff.patch 输出路径")
    .action(async function (this: Command, taskId: string, opts: { repo?: string; out?: string }) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return diffWorktree(config, taskId, { repo: opts.repo, outPath: opts.out });
        },
        formatDiffMarkdown,
      );
    });

  ws.command("check <taskId>")
    .description("在隔离 worktree 内运行 lint 与 type-check，聚焦本次改动文件")
    .option("--repo <repo>", "指定仓库名")
    .option("--out <path>", "可选：将检查结果 JSON 同时写入指定文件（如 checks.json）")
    .action(async function (this: Command, taskId: string, opts: { repo?: string; out?: string }) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          const result = await checkWorktree(config, taskId, { repo: opts.repo });
          if (opts.out) {
            writeJsonFile(opts.out, result);
          }
          return result;
        },
        formatCheckMarkdown,
      );
    });

  ws.command("dev <taskId>")
    .description("后台启动隔离 worktree 的 dev server（从 5300 起自动分配空闲端口，等待就绪后返回 URL）")
    .option("--repo <repo>", "指定仓库名")
    .option("--port <port>", "指定期望端口（占用时自动顺延）")
    .option("--app <app>", "monorepo 场景下指定子应用名（匹配 dev:<app> 脚本）")
    .option("--run-id <runId>", "将 dev.log 写入指定 run 目录")
    .option("--timeout <ms>", "等待就绪超时毫秒数（默认 120000）", "120000")
    .action(async function (
      this: Command,
      taskId: string,
      opts: { repo?: string; port?: string; app?: string; runId?: string; timeout?: string },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return startDevServer(config, taskId, {
            repo: opts.repo,
            port: opts.port ? parsePositiveInt(opts.port, "--port") : undefined,
            app: opts.app,
            runId: opts.runId,
            timeoutMs: opts.timeout ? parsePositiveInt(opts.timeout, "--timeout") : 120_000,
          });
        },
        formatDevStartMarkdown,
      );
    });

  ws.command("dev-stop <taskId>")
    .description("停止隔离 worktree 正在运行的 dev server 并确认释放端口")
    .option("--repo <repo>", "指定仓库名")
    .action(async function (this: Command, taskId: string, opts: { repo?: string }) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return stopDevServer(config, taskId, { repo: opts.repo });
        },
        formatDevStopMarkdown,
      );
    });

  ws.command("commit <taskId>")
    .description("在隔离 worktree 分支本地提交改动（不 push）；未带 --confirm 时仅做 dry-run")
    .requiredOption("--message <msg>", "提交信息，例如 fix(zentao#1001): 调整默认 tab")
    .option("--repo <repo>", "指定仓库名")
    .option("--confirm", "确认执行本地 git commit（必须先获得用户同意）", false)
    .action(async function (
      this: Command,
      taskId: string,
      opts: { message: string; repo?: string; confirm?: boolean },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return commitWorktree(config, taskId, {
            message: opts.message,
            repo: opts.repo,
            confirm: Boolean(opts.confirm),
          });
        },
        formatCommitMarkdown,
      );
    });
}
