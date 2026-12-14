import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import { createConnectorDoctorTasks } from "@adf/connectors";
import {
  type DoctorCheckTask,
  type DoctorReport,
  runDoctorChecks,
} from "@adf/core";
import { createKbDoctorTask } from "@adf/kb";
import { createGitRemoteDoctorTasks } from "@adf/ws";
import { loadCliConfig, parsePositiveInt, runCommandAction } from "../helpers.js";

function createNodeDoctorTask(): DoctorCheckTask {
  return {
    name: "node",
    run: async () => {
      const version = process.version;
      const major = Number(version.replace(/^v/, "").split(".")[0]);
      if (Number.isFinite(major) && major >= 22) {
        return { ok: true, detail: version };
      }
      return {
        ok: false,
        code: "NODE_VERSION_TOO_OLD",
        detail: version,
        hint: "要求 Node.js >= 22",
      };
    },
  };
}

function createPlaywrightDoctorTask(): DoctorCheckTask {
  return {
    name: "playwright",
    run: async () => {
      try {
        const req = createRequire(import.meta.url);
        let mod: { chromium?: { executablePath?: () => string } } | null = null;
        let cur = path.dirname(fileURLToPath(import.meta.url));
        for (let i = 0; i < 6; i += 1) {
          const candidate = path.join(cur, "packages", "ws", "node_modules", "playwright");
          if (fs.existsSync(candidate)) {
            mod = req(candidate) as { chromium?: { executablePath?: () => string } };
            break;
          }
          const parent = path.dirname(cur);
          if (parent === cur) break;
          cur = parent;
        }
        if (!mod) {
          mod = req("playwright") as { chromium?: { executablePath?: () => string } };
        }
        const execPath = mod.chromium?.executablePath?.();
        if (execPath && fs.existsSync(execPath)) {
          return { ok: true, detail: path.basename(execPath) };
        }
        if (fs.existsSync("/Applications/Google Chrome.app")) {
          return { ok: true, detail: "playwright + system Chrome fallback" };
        }
        return {
          ok: false,
          code: "PLAYWRIGHT_BROWSER_MISSING",
          detail: "playwright 已安装但未找到 Chromium 可执行文件",
          hint: "请运行 npx playwright install chromium",
        };
      } catch {
        const cacheDir = path.join(os.homedir(), "Library", "Caches", "ms-playwright");
        const hasCache = fs.existsSync(cacheDir);
        return {
          ok: false,
          code: "PLAYWRIGHT_NOT_INSTALLED",
          detail: hasCache ? "未安装 playwright 依赖（缓存目录存在）" : "未安装 playwright",
          hint: "请安装 playwright 依赖并执行 npx playwright install chromium",
        };
      }
    },
  };
}

function formatDoctorMarkdown(report: DoctorReport): string {
  const lines = [
    `# adf doctor 检查报告（整体：${report.ok ? "通过" : "存在待处理项"}）`,
    "",
    "| 检查项 | 状态 | 详情 / 错误码 | 建议 |",
    "| --- | --- | --- | --- |",
  ];
  for (const c of report.checks) {
    const status = c.ok ? "OK" : `FAIL${c.code ? ` (\`${c.code}\`)` : ""}`;
    lines.push(
      `| \`${c.name}\` | ${status} | ${(c.detail ?? "-").replace(/\|/g, "\\|")} | ${(c.hint ?? "-").replace(/\|/g, "\\|")} |`,
    );
  }
  return lines.join("\n");
}

export function registerDoctorCommand(program: Command): void {
  program
    .command("doctor")
    .description("并行检查 Node、禅道、蓝湖、企业微信、Git 远端、知识索引与 Playwright 环境状态")
    .option("--timeout <ms>", "单项检查超时毫秒数（默认 8000）", "8000")
    .action(async function (this: Command, opts: { timeout?: string }) {
      await runCommandAction(
        this,
        async () => {
          const timeoutMs = opts.timeout ? parsePositiveInt(opts.timeout, "--timeout") : 8_000;
          const config = loadCliConfig(this);
          const tasks: DoctorCheckTask[] = [
            createNodeDoctorTask(),
            ...createConnectorDoctorTasks(config),
            ...createGitRemoteDoctorTasks(config),
            createKbDoctorTask(config),
            createPlaywrightDoctorTask(),
          ];
          return runDoctorChecks(tasks, timeoutMs);
        },
        formatDoctorMarkdown,
      );
    });
}
