import { type Command, CommanderError } from "commander";
import { loadConfig, type ResolvedAdfConfig } from "@adf/config";
import { AdfError, EXIT_ARG_ERROR, printError, printResult } from "@adf/core";

export interface GlobalCliOptions {
  md?: boolean;
  config?: string;
}

export function getGlobalOptions(cmd: Command): GlobalCliOptions {
  return cmd.optsWithGlobals<GlobalCliOptions>();
}

export function loadCliConfig(cmd: Command): ResolvedAdfConfig {
  const globals = getGlobalOptions(cmd);
  return loadConfig({
    configPath: globals.config,
  });
}

export function parsePositiveInt(value: string, label: string): number {
  if (!/^\d+$/.test(value.trim())) {
    throw new AdfError("INVALID_ARGUMENT", `${label} 必须是正整数，收到: ${value}`, {
      exitCode: EXIT_ARG_ERROR,
    });
  }
  const n = Number(value.trim());
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AdfError("INVALID_ARGUMENT", `${label} 必须是正整数，收到: ${value}`, {
      exitCode: EXIT_ARG_ERROR,
    });
  }
  return n;
}

export async function runCommandAction<T>(
  cmd: Command,
  handler: () => Promise<T>,
  toMarkdown: (data: T) => string,
  getExitCode?: (data: T) => number,
): Promise<void> {
  const globals = getGlobalOptions(cmd);
  try {
    const data = await handler();
    printResult(data, toMarkdown, { md: globals.md });
    if (getExitCode) {
      const code = getExitCode(data);
      if (code !== 0) {
        process.exitCode = code;
      }
    }
  } catch (err) {
    const exitCode = printError(err, { md: globals.md });
    process.exitCode = exitCode;
  }
}

export function configureRootProgram(program: Command): Command {
  program
    .option("--md", "以人类可读的 Markdown 格式输出（默认输出单个 JSON 对象）", false)
    .option("--config <path>", "指定自定义配置文件路径（默认 ~/.config/adf/config.yaml）")
    .showHelpAfterError(false)
    .exitOverride();

  return program;
}

export async function parseAndRun(program: Command, argv: string[] = process.argv): Promise<void> {
  try {
    await program.parseAsync(argv);
  } catch (err) {
    if (err instanceof CommanderError) {
      if (err.code === "commander.helpDisplayed" || err.code === "commander.version") {
        return;
      }
      const md = argv.includes("--md");
      const adfErr = new AdfError("INVALID_ARGUMENT", err.message, {
        exitCode: EXIT_ARG_ERROR,
        hint: "运行 --help 查看命令参数说明",
      });
      process.exitCode = printError(adfErr, { md });
      return;
    }
    const md = argv.includes("--md");
    process.exitCode = printError(err, { md });
  }
}
