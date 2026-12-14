import type { Command } from "commander";
import { createWecomClient, type WecomDocResult } from "@adf/connectors";
import { runCommandAction } from "../helpers.js";

function formatWecomDocMarkdown(data: WecomDocResult): string {
  const lines = [
    `# 企业微信文档${data.title ? `：${data.title}` : ""}`,
    "",
    `- **docid**：\`${data.docid}\``,
    `- **类型**：${data.kind}`,
    ...(data.creator ? [`- **创建人**：${data.creator}`] : []),
    ...(data.version !== undefined ? [`- **版本**：${data.version}`] : []),
    ...(data.markdownPath ? [`- **正文路径**：${data.markdownPath}`] : []),
  ];
  return lines.join("\n");
}

export function registerWecomCommands(program: Command): void {
  const wecom = program
    .command("wecom")
    .description("企业微信文档最小封装（调用本地 wecom-cli）");

  wecom
    .command("doc <urlOrDocId>")
    .description("解析企业微信文档链接中的完整 docid 并获取 Markdown 正文路径")
    .option("--content-type <type>", "内容格式：markdown | text | ooxml", "markdown")
    .action(async function (
      this: Command,
      urlOrDocId: string,
      opts: { contentType?: "markdown" | "text" | "ooxml" },
    ) {
      await runCommandAction(
        this,
        async () => {
          const client = createWecomClient();
          return client.getDoc(urlOrDocId, {
            contentType: opts.contentType ?? "markdown",
          });
        },
        formatWecomDocMarkdown,
      );
    });
}
