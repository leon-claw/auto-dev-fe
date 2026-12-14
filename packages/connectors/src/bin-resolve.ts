import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function collectSearchRoots(): string[] {
  const roots = new Set<string>();
  const startDirs = [
    path.dirname(fileURLToPath(import.meta.url)),
    process.cwd(),
  ];

  for (const start of startDirs) {
    let cur = path.resolve(start);
    for (let i = 0; i < 8; i += 1) {
      roots.add(cur);
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return Array.from(roots);
}

export function resolveMcpLanhuServerPath(): string | null {
  const candidates = [
    path.join("packages", "connectors", "node_modules", "mcp-lanhu", "dist", "server.js"),
    path.join("node_modules", "mcp-lanhu", "dist", "server.js"),
  ];

  for (const root of collectSearchRoots()) {
    for (const rel of candidates) {
      const full = path.join(root, rel);
      if (fs.existsSync(full)) {
        return full;
      }
    }
  }
  return null;
}

export function resolveWecomCliBin(): string {
  const candidates = [
    path.join("packages", "connectors", "node_modules", ".bin", "wecom-cli"),
    path.join("node_modules", ".bin", "wecom-cli"),
  ];

  for (const root of collectSearchRoots()) {
    for (const rel of candidates) {
      const full = path.join(root, rel);
      if (fs.existsSync(full)) {
        return full;
      }
    }
  }
  return "wecom-cli";
}
