import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { type ResolvedAdfConfig } from "@adf/config";
import {
  AdfError,
  ensureDir,
  EXIT_ARG_ERROR,
  EXIT_ERROR,
  EXIT_USER_ACTION,
} from "@adf/core";

interface PlaywrightPage {
  goto(url: string, opts?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  addStyleTag(opts: { content: string }): Promise<unknown>;
  waitForSelector(selector: string, opts?: { state?: string; timeout?: number }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  screenshot(opts: { path: string; fullPage?: boolean; animations?: string }): Promise<Buffer>;
  locator(selector: string): {
    first(): {
      screenshot(opts: { path: string; animations?: string }): Promise<Buffer>;
    };
  };
  title(): Promise<string>;
  url(): string;
}

interface PlaywrightContext {
  newPage(): Promise<PlaywrightPage>;
  storageState(opts: { path: string }): Promise<unknown>;
  close(): Promise<void>;
}

interface PlaywrightBrowser {
  newContext(opts?: {
    viewport?: { width: number; height: number };
    storageState?: string;
    ignoreHTTPSErrors?: boolean;
  }): Promise<PlaywrightContext>;
  close(): Promise<void>;
}

interface PlaywrightModule {
  chromium: {
    launch(opts?: { headless?: boolean; channel?: string }): Promise<PlaywrightBrowser>;
    executablePath(): string;
  };
}

async function launchChromium(pw: PlaywrightModule, headless: boolean): Promise<PlaywrightBrowser> {
  const bundledPath = pw.chromium.executablePath();
  if (bundledPath && fs.existsSync(bundledPath)) {
    return pw.chromium.launch({ headless });
  }
  // Graceful fallback to system Chrome on macOS when Playwright Chromium isn't cached yet
  if (fs.existsSync("/Applications/Google Chrome.app")) {
    return pw.chromium.launch({ headless, channel: "chrome" });
  }
  return pw.chromium.launch({ headless });
}

function loadPlaywright(): PlaywrightModule {
  const req = createRequire(import.meta.url);
  const startDirs = [path.dirname(fileURLToPath(import.meta.url)), process.cwd()];
  const candidatePaths: string[] = [];

  for (const start of startDirs) {
    let cur = path.resolve(start);
    for (let i = 0; i < 6; i += 1) {
      candidatePaths.push(path.join(cur, "packages", "ws", "node_modules", "playwright"));
      candidatePaths.push(path.join(cur, "node_modules", "playwright"));
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }

  for (const candidate of candidatePaths) {
    if (fs.existsSync(candidate)) {
      return req(candidate) as PlaywrightModule;
    }
  }

  try {
    return req("playwright") as PlaywrightModule;
  } catch (error) {
    throw new AdfError("PLAYWRIGHT_NOT_INSTALLED", "未安装 playwright 依赖", {
      exitCode: EXIT_USER_ACTION,
      hint: "请在 auto-dev-fe 根目录安装 playwright 并执行 npx playwright install chromium",
      cause: error,
    });
  }
}

export function parseViewport(raw?: string): { width: number; height: number } {
  if (!raw) return { width: 1440, height: 900 };
  const m = /^(\d+)x(\d+)$/i.exec(raw.trim());
  if (!m?.[1] || !m?.[2]) {
    throw new AdfError("INVALID_ARGUMENT", `视口格式应为 <宽>x<高>（如 1440x900），收到: ${raw}`, {
      exitCode: EXIT_ARG_ERROR,
    });
  }
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (width < 200 || height < 200 || width > 4096 || height > 4096) {
    throw new AdfError("INVALID_ARGUMENT", `视口尺寸超出合理范围: ${raw}`, {
      exitCode: EXIT_ARG_ERROR,
    });
  }
  return { width, height };
}

function validateProfileName(profile: string): string {
  const trimmed = profile.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(trimmed)) {
    throw new AdfError("INVALID_ARGUMENT", `非法的登录态 profile 名: ${profile}`, {
      exitCode: EXIT_ARG_ERROR,
    });
  }
  return trimmed;
}

const DISABLE_ANIMATIONS_CSS = `
*, *::before, *::after {
  animation-duration: 0s !important;
  animation-delay: 0s !important;
  transition-duration: 0s !important;
  transition-delay: 0s !important;
  caret-color: transparent !important;
}
`;

export interface UiLoginResult {
  profile: string;
  url: string;
  finalUrl: string;
  storageStatePath: string;
}

export async function uiLogin(
  config: ResolvedAdfConfig,
  profile: string,
  options: { url: string },
): Promise<UiLoginResult> {
  const cleanProfile = validateProfileName(profile);
  const pw = loadPlaywright();
  ensureDir(config.paths.browserDir, 0o700);
  const storageStatePath = config.paths.browserProfileFile(cleanProfile);

  const browser = await launchChromium(pw, false);
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      ignoreHTTPSErrors: true,
    });
    const page = await context.newPage();
    await page.goto(options.url, { waitUntil: "domcontentloaded", timeout: 30_000 });

    process.stderr.write(
      `[adf ui login] 浏览器已打开 ${options.url}\n请在浏览器中完成业务系统登录，完成后回到终端按 Enter 保存登录态...\n`,
    );

    await new Promise<void>((resolve) => {
      const rl = readline.createInterface({
        input: process.stdin,
        output: process.stderr,
      });
      rl.question("", () => {
        rl.close();
        resolve();
      });
    });

    await context.storageState({ path: storageStatePath });
    fs.chmodSync(storageStatePath, 0o600);
    const finalUrl = page.url();
    await context.close();

    return {
      profile: cleanProfile,
      url: options.url,
      finalUrl,
      storageStatePath,
    };
  } finally {
    await browser.close();
  }
}

export interface UiShotOptions {
  profile?: string;
  viewport?: string;
  selector?: string;
  waitFor?: string;
  waitMs?: number;
  outPath?: string;
  fullPage?: boolean;
  timeoutMs?: number;
}

export interface UiShotResult {
  url: string;
  finalUrl: string;
  title: string;
  screenshotPath: string;
  viewport: { width: number; height: number };
  profile?: string;
  redirectedToLogin: boolean;
}

export async function uiShot(
  config: ResolvedAdfConfig,
  url: string,
  options: UiShotOptions = {},
): Promise<UiShotResult> {
  const viewport = parseViewport(options.viewport);
  let storageStatePath: string | undefined;

  if (options.profile) {
    const cleanProfile = validateProfileName(options.profile);
    const candidate = config.paths.browserProfileFile(cleanProfile);
    if (!fs.existsSync(candidate)) {
      throw new AdfError("UI_PROFILE_NOT_FOUND", `未找到登录态文件: ${candidate}`, {
        exitCode: EXIT_USER_ACTION,
        hint: `请先运行 adf ui login ${cleanProfile} --url "${url}" 完成一次手动登录`,
      });
    }
    storageStatePath = candidate;
  }

  const outPath = path.resolve(
    options.outPath ??
      path.join(
        config.paths.runsDir,
        "shots",
        `shot-${new Date().toISOString().replace(/[:.]/g, "-")}.png`,
      ),
  );
  ensureDir(path.dirname(outPath));

  const pw = loadPlaywright();
  const timeoutMs = options.timeoutMs ?? 30_000;
  const browser = await launchChromium(pw, true);

  try {
    const context = await browser.newContext({
      viewport,
      ignoreHTTPSErrors: true,
      ...(storageStatePath ? { storageState: storageStatePath } : {}),
    });
    const page = await context.newPage();

    try {
      await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs });
    } catch {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    }

    if (options.waitFor) {
      await page.waitForSelector(options.waitFor, { state: "visible", timeout: timeoutMs });
    }

    if (options.waitMs && options.waitMs > 0) {
      await page.waitForTimeout(options.waitMs);
    } else {
      await page.waitForTimeout(300);
    }

    // Disable all CSS transitions/animations before taking screenshot (DESIGN.md §10.3)
    await page.addStyleTag({ content: DISABLE_ANIMATIONS_CSS });

    if (options.selector) {
      await page.locator(options.selector).first().screenshot({
        path: outPath,
        animations: "disabled",
      });
    } else {
      await page.screenshot({
        path: outPath,
        fullPage: Boolean(options.fullPage),
        animations: "disabled",
      });
    }

    const finalUrl = page.url();
    const title = await page.title();
    await context.close();

    return {
      url,
      finalUrl,
      title,
      screenshotPath: outPath,
      viewport,
      ...(options.profile ? { profile: options.profile } : {}),
      redirectedToLogin: /\/login\b|login\?/i.test(finalUrl) && !/\/login\b/i.test(url),
    };
  } catch (error) {
    if (error instanceof AdfError) throw error;
    throw new AdfError(
      "UI_SHOT_FAILED",
      `页面截图失败: ${error instanceof Error ? error.message : String(error)}`,
      {
        exitCode: EXIT_ERROR,
        hint: "请确认页面 URL 可访问且 Chromium 已安装",
        cause: error,
      },
    );
  } finally {
    await browser.close();
  }
}
