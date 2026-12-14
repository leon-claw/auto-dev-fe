import type { Command } from "commander";
import { createLanhuClient, type LanhuDesignResult } from "@adf/connectors";
import { loadCliConfig, runCommandAction } from "../helpers.js";

function formatLanhuMarkdown(data: LanhuDesignResult): string {
  const lines = [
    `# 蓝湖设计稿${data.projectName ? `：${data.projectName}` : ""}`,
    "",
    `- **链接**：${data.url}`,
    `- **类型**：${data.parsed.kind}`,
    `- **画板数量**：${data.totalDesigns}`,
  ];
  if (data.designs.length > 0) {
    lines.push("", "| # | 画板名 | 尺寸 | ID |", "| --- | --- | --- | --- |");
    for (const d of data.designs) {
      const dim =
        d.width !== undefined && d.height !== undefined ? `${d.width}x${d.height}` : "-";
      lines.push(`| ${d.index ?? "-"} | ${d.name} | ${dim} | \`${d.id}\` |`);
    }
  }
  return lines.join("\n");
}

export function registerLanhuCommands(program: Command): void {
  const lanhu = program
    .command("lanhu")
    .description("蓝湖设计稿最小封装（通过 MCP 客户端调用 mcp-lanhu）");

  lanhu
    .command("design <url>")
    .description("读取蓝湖设计稿/画板基本信息")
    .option("--mode <mode>", "调用模式：list | analyze | tokens | slices", "list")
    .option("--design-names <names>", "analyze/tokens/slices 模式下的画板名或 all", "all")
    .action(async function (
      this: Command,
      url: string,
      opts: { mode?: "list" | "analyze" | "tokens" | "slices"; designNames?: string },
    ) {
      await runCommandAction(
        this,
        async () => {
          const config = loadCliConfig(this);
          const client = createLanhuClient(config);
          return client.getDesign(url, {
            mode: opts.mode ?? "list",
            designNames: opts.designNames,
          });
        },
        formatLanhuMarkdown,
      );
    });
}
