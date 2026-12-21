import { Command } from "commander";
import { registerCaseCommands } from "./commands/case.js";
import { registerDoctorCommand } from "./commands/doctor.js";
import { registerEvalCommands } from "./commands/eval.js";
import { registerKbCommands } from "./commands/kb.js";
import { registerLanhuCommands } from "./commands/lanhu.js";
import { registerMatchCommands } from "./commands/match.js";
import { registerRunCommands } from "./commands/run.js";
import { registerUiCommands } from "./commands/ui.js";
import { registerWecomCommands } from "./commands/wecom.js";
import { registerWsCommands } from "./commands/ws.js";
import { registerZentaoCommands } from "./commands/zentao.js";
import { configureRootProgram, parseAndRun } from "./helpers.js";

const program = configureRootProgram(
  new Command()
    .name("adf")
    .description("auto-dev-fe：多 Agent 通用的前端自动化开发 CLI")
    .version("0.1.0"),
);

registerDoctorCommand(program);
registerZentaoCommands(program);
registerLanhuCommands(program);
registerWecomCommands(program);
registerWsCommands(program);
registerUiCommands(program);
registerRunCommands(program);
registerMatchCommands(program);
registerEvalCommands(program);
registerCaseCommands(program);
registerKbCommands(program);

await parseAndRun(program);
