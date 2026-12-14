import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@adf/config";
import { buildKb } from "@adf/kb";
import { createAdfMcpServer } from "../src/server.js";

const tmpDirs: string[] = [];

function createMcpFixtureWorkspace(): { root: string; wsRoot: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adf-mcp-test-"));
  tmpDirs.push(root);
  const wsRoot = path.join(root, "workspace");
  fs.mkdirSync(wsRoot, { recursive: true });

  const fixtureRoot = path.resolve(process.cwd(), "tests/fixtures/repos");
  const dest = path.join(wsRoot, "sample-vite-multi");
  fs.cpSync(path.join(fixtureRoot, "sample-vite-multi"), dest, { recursive: true });
  fs.mkdirSync(path.join(dest, ".git"), { recursive: true });
  return { root, wsRoot };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@adf/mcp server", () => {
  it("lists read-only & confirm-gated tools, executes kb_search, and enforces confirm=false dry-run", async () => {
    const { root, wsRoot } = createMcpFixtureWorkspace();
    const env = {
      ...process.env,
      HOME: root,
      ADF_WORKSPACE_ROOT: wsRoot,
      ADF_DATA_DIR: path.join(wsRoot, ".adf"),
      ZENTAO_URL: "http://zt.example.test/zentao",
      ZENTAO_USERNAME: "dev.user",
      ZENTAO_PASSWORD: "fake-password",
    };

    const config = loadConfig({ homeDir: root, env });
    await buildKb(config);

    const server = createAdfMcpServer({ env });
    const client = new Client({ name: "adf-mcp-test-client", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name);
      expect(names).toContain("adf_doctor");
      expect(names).toContain("zentao_bugs");
      expect(names).toContain("zentao_comment");
      expect(names).toContain("zentao_resolve");
      expect(names).toContain("kb_search");
      expect(names).toContain("kb_impact");
      expect(names).toContain("match_bug");
      expect(names).toContain("ws_repos");
      expect(names).toContain("ws_commit");

      // 1. Read-only tool: kb_search
      const searchRes = await client.callTool({
        name: "kb_search",
        arguments: { query: "权限管理", limit: 5 },
      });
      expect(searchRes.isError).not.toBe(true);
      const searchText =
        Array.isArray(searchRes.content) && searchRes.content[0]?.type === "text"
          ? searchRes.content[0].text
          : "";
      const searchJson = JSON.parse(searchText) as { pages: Array<{ id: string }> };
      expect(searchJson.pages[0]?.id).toBe("sample-vite-multi:main:/right/list");

      // 2. Write tool without confirm -> returns isError: true with CONFIRM_REQUIRED dry-run
      const dryRunRes = await client.callTool({
        name: "zentao_comment",
        arguments: { id: 1001, comment: "测试备注", confirm: false },
      });
      expect(dryRunRes.isError).toBe(true);
      const dryText =
        Array.isArray(dryRunRes.content) && dryRunRes.content[0]?.type === "text"
          ? dryRunRes.content[0].text
          : "";
      const dryJson = JSON.parse(dryText) as { error: { code: string } };
      expect(dryJson.error.code).toBe("CONFIRM_REQUIRED");
    } finally {
      await client.close();
      await server.close();
    }
  });
});
