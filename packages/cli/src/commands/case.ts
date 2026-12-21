import type { Command } from "commander";
import {
  formatCaseDetailMarkdown,
  formatCaseListMarkdown,
  formatGradeOutputMarkdown,
  formatVerifyResultMarkdown,
  gradeCaseTargets,
  listCases,
  loadCase,
  verifyCase,
} from "@adf/bench";
import { AdfError, EXIT_ARG_ERROR, EXIT_ERROR, EXIT_OK } from "@adf/core";
import { loadCliConfig, runCommandAction } from "../helpers.js";

function collectOption(value: string, prev: string[]): string[] {
  return [...prev, value];
}

function parseRepoMapping(items: string[], flag: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of items) {
    const idx = item.indexOf("=");
    if (idx <= 0 || idx === item.length - 1) {
      throw new AdfError("INVALID_ARGUMENT", `${flag} 参数格式应为 <repo>=<value>，收到: ${item}`, {
        exitCode: EXIT_ARG_ERROR,
      });
    }
    const repo = item.slice(0, idx).trim();
    const val = item.slice(idx + 1).trim();
    if (!repo || !val) {
      throw new AdfError("INVALID_ARGUMENT", `${flag} 参数格式应为 <repo>=<value>，收到: ${item}`, {
        exitCode: EXIT_ARG_ERROR,
      });
    }
    map[repo] = val;
  }
  return map;
}

export function registerCaseCommands(program: Command): void {
  const caseCmd = program
    .command("case")
    .description("任务型回归测试用例管理、L0 判定器自检与判分");

  caseCmd
    .command("list")
    .description("列出当前可用的回归测试用例")
    .option("--cases-dir <dir>", "自定义用例目录（默认 <dataDir>/cases 或 ADF_CASES_DIR）")
    .action(async function (this: Command, opts: { casesDir?: string }) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          const casesDir = opts.casesDir ?? config.paths.casesDir;
          const cases = listCases(casesDir);
          return { casesDir, total: cases.length, cases };
        },
        (data) => formatCaseListMarkdown(data.cases, data.casesDir),
      );
    });

  caseCmd
    .command("show <id>")
    .description("查看单个测试用例的元信息、基线提交与断言数量")
    .option("--cases-dir <dir>", "自定义用例目录")
    .action(async function (this: Command, id: string, opts: { casesDir?: string }) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return loadCase(opts.casesDir ?? config.paths.casesDir, id);
        },
        formatCaseDetailMarkdown,
      );
    });

  caseCmd
    .command("verify <id>")
    .description("L0 判定器自检：参考答案必须通过，原始基线必须失败")
    .option("--cases-dir <dir>", "自定义用例目录")
    .action(async function (this: Command, id: string, opts: { casesDir?: string }) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return verifyCase(config, id, { casesDir: opts.casesDir });
        },
        formatVerifyResultMarkdown,
        (data) => (data.ok ? EXIT_OK : EXIT_ERROR),
      );
    });

  caseCmd
    .command("grade <id>")
    .description("对指定 worktree 或提交按 expect.yaml 判分")
    .option("--cases-dir <dir>", "自定义用例目录")
    .option(
      "--worktree <repo=path>",
      "指定仓库的 worktree 目录（可重复传入）",
      collectOption,
      [],
    )
    .option("--rev <repo=sha>", "指定仓库的 git 提交（可重复传入）", collectOption, [])
    .option("--out <dir>", "将 report.json / report.md / <repo>.diff 存档到指定目录")
    .option("--no-diff", "存档时不导出 .diff 文件")
    .action(async function (
      this: Command,
      id: string,
      opts: {
        casesDir?: string;
        worktree: string[];
        rev: string[];
        out?: string;
        diff?: boolean;
      },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return gradeCaseTargets(config, id, {
            casesDir: opts.casesDir,
            worktrees: parseRepoMapping(opts.worktree, "--worktree"),
            revs: parseRepoMapping(opts.rev, "--rev"),
            outDir: opts.out,
            saveDiff: opts.diff,
          });
        },
        formatGradeOutputMarkdown,
        (data) => (data.report.verdict === "FAIL" ? EXIT_ERROR : EXIT_OK),
      );
    });
}
