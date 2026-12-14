import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createAdfMcpServer } from "./server.js";

export { createAdfMcpServer, type CreateAdfMcpServerOptions } from "./server.js";

async function main(): Promise<void> {
  const server = createAdfMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isEntrypoint =
  process.argv[1] &&
  (process.argv[1].endsWith("adf-mcp") ||
    process.argv[1].endsWith("adf-mcp.js") ||
    process.argv[1].endsWith("adf-mcp.ts"));

if (isEntrypoint) {
  main().catch((error) => {
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    process.stderr.write(`[adf-mcp] Fatal error: ${message}\n`);
    process.exit(1);
  });
}
