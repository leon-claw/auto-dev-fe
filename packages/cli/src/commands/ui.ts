import type { Command } from "commander";
import { uiLogin, type UiLoginResult, uiShot, type UiShotResult } from "@adf/ws";
import { loadCliConfig, parsePositiveInt, runCommandAction } from "../helpers.js";

function formatLoginMarkdown(data: UiLoginResult): string {
  return [
    `# 已保存前端业务登录态：\`${data.profile}\``,
    "",
    `- **起始 URL**：${data.url}`,
    `- **保存时页面 URL**：${data.finalUrl}`,
    `- **storageState 路径（权限 600）**：\`${data.storageStatePath}\``,
  ].join("\n");
}

function formatShotMarkdown(data: UiShotResult): string {
  return [
    "# 页面截图已完成",
    "",
    `- **目标 URL**：${data.url}`,
    `- **最终 URL**：${data.finalUrl}${data.redirectedToLogin ? "（注意：疑似被重定向至登录页）" : ""}`,
    `- **页面标题**：${data.title || "-"}`,
    `- **视口**：${data.viewport.width}x${data.viewport.height}`,
    `- **截图路径**：\`${data.screenshotPath}\``,
  ].join("\n");
}

export function registerUiCommands(program: Command): void {
  const ui = program
    .command("ui")
    .description("Playwright 浏览器登录态管理与页面无头截图（针对被测业务前端）");

  ui.command("login <profile>")
    .description("打开可见 Chromium 浏览器，手动完成业务系统登录后按回车保存 storageState（权限 600）")
    .requiredOption("--url <url>", "本地或测试环境业务系统登录页 URL")
    .action(async function (this: Command, profile: string, opts: { url: string }) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return uiLogin(config, profile, { url: opts.url });
        },
        formatLoginMarkdown,
      );
    });

  ui.command("shot <url>")
    .description("无头截取页面或局部元素 PNG（自动关闭 CSS 动画）")
    .option("--profile <profile>", "加载已保存的业务登录态 profile")
    .option("--viewport <WxH>", "浏览器视口尺寸（默认 1440x900）", "1440x900")
    .option("--selector <css>", "仅截取匹配该 CSS 选择器的局部元素")
    .option("--wait-for <css>", "截图前等待该选择器元素可见")
    .option("--wait-ms <ms>", "加载后额外等待毫秒数")
    .option("--out <path>", "自定义 PNG 输出路径")
    .option("--full-page", "截取整页长图", false)
    .action(async function (
      this: Command,
      url: string,
      opts: {
        profile?: string;
        viewport?: string;
        selector?: string;
        waitFor?: string;
        waitMs?: string;
        out?: string;
        fullPage?: boolean;
      },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          return uiShot(config, url, {
            profile: opts.profile,
            viewport: opts.viewport,
            selector: opts.selector,
            waitFor: opts.waitFor,
            waitMs: opts.waitMs ? parsePositiveInt(opts.waitMs, "--wait-ms") : undefined,
            outPath: opts.out,
            fullPage: Boolean(opts.fullPage),
          });
        },
        formatShotMarkdown,
      );
    });
}
