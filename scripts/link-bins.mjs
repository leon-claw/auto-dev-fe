import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const binDir = path.join(rootDir, "node_modules", ".bin");
fs.mkdirSync(binDir, { recursive: true });

const targets = [
  { name: "adf", target: path.join(rootDir, "packages", "cli", "dist", "adf.js") },
  { name: "adf-kb", target: path.join(rootDir, "packages", "cli", "dist", "adf-kb.js") },
  { name: "adf-mcp", target: path.join(rootDir, "packages", "mcp", "dist", "adf-mcp.js") },
];

for (const { name, target } of targets) {
  if (!fs.existsSync(target)) continue;
  fs.chmodSync(target, 0o755);
  const linkPath = path.join(binDir, name);
  const relTarget = path.relative(binDir, target);
  try {
    fs.unlinkSync(linkPath);
  } catch {
    // ignore if missing
  }
  fs.symlinkSync(relTarget, linkPath);
}
