import { Command } from "commander";
import { attachKbSubcommands } from "./commands/kb.js";
import { configureRootProgram, parseAndRun } from "./helpers.js";

const program = configureRootProgram(
  new Command()
    .name("adf-kb")
    .description("auto-dev-fe 轻量级代码知识索引 CLI（不加载 connectors，适合 git hook 快速刷新）")
    .version("0.1.0"),
);

attachKbSubcommands(program);

await parseAndRun(program);
