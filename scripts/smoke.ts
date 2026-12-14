import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const adfBin = path.join(repoRoot, "node_modules", ".bin", "adf");

function runAdf(args: string[]): unknown {
  const stdout = execFileSync(adfBin, args, {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  return JSON.parse(stdout);
}

async function main(): Promise<void> {
  console.error("[smoke] 1/4 adf doctor");
  const doctor = runAdf(["doctor"]) as { ok: boolean; checks: Array<{ name: string; ok: boolean; code?: string }> };
  console.error(
    `[smoke] doctor checks=${doctor.checks.length}, passed=${doctor.checks.filter((c) => c.ok).length}`,
  );

  console.error("[smoke] 2/4 adf kb refresh");
  const kb = runAdf(["kb", "refresh"]) as { repos: Array<{ repo: string; skipped: boolean }> };
  console.error(`[smoke] kb repos=${kb.repos.length}`);

  console.error("[smoke] 3/4 adf zentao bugs --mine --status active --limit 3");
  const list = runAdf(["zentao", "bugs", "--mine", "--status", "active", "--limit", "3"]) as {
    bugs: Array<{ id: number; title: string }>;
  };
  console.error(`[smoke] active bugs found=${list.bugs.length}`);

  console.error("[smoke] 4/4 adf match bug (top 3 active bugs)");
  const summary: Array<{ bugId: number; topRepo: string | null; topScore: number }> = [];
  for (const bug of list.bugs) {
    const m = runAdf(["match", "bug", String(bug.id)]) as {
      repos: Array<{ repo: string; score: number }>;
    };
    summary.push({
      bugId: bug.id,
      topRepo: m.repos[0]?.repo ?? null,
      topScore: m.repos[0]?.score ?? 0,
    });
  }

  console.log(JSON.stringify({ ok: true, matched: summary }, null, 2));
}

main().catch((err) => {
  console.error("[smoke] FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
