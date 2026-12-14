import { withTimeout } from "./fs.js";

export interface DoctorCheckResult {
  name: string;
  ok: boolean;
  code?: string;
  detail?: string;
  hint?: string;
  durationMs?: number;
}

export interface DoctorCheckTask {
  name: string;
  run: (timeoutMs: number) => Promise<Omit<DoctorCheckResult, "name" | "durationMs">>;
}

export interface DoctorReport {
  ok: boolean;
  timeoutMs: number;
  checks: DoctorCheckResult[];
}

export async function runDoctorChecks(
  tasks: readonly DoctorCheckTask[],
  timeoutMs = 8_000,
): Promise<DoctorReport> {
  const results = await Promise.all(
    tasks.map(async (task): Promise<DoctorCheckResult> => {
      const start = Date.now();
      try {
        const res = await withTimeout(task.run(timeoutMs), timeoutMs, task.name);
        return {
          name: task.name,
          ...res,
          durationMs: Date.now() - start,
        };
      } catch (err) {
        const isObj = typeof err === "object" && err !== null;
        const code =
          isObj && "code" in err && typeof (err as Record<string, unknown>).code === "string"
            ? ((err as Record<string, unknown>).code as string)
            : "CHECK_FAILED";
        const hint =
          isObj && "hint" in err && typeof (err as Record<string, unknown>).hint === "string"
            ? ((err as Record<string, unknown>).hint as string)
            : undefined;
        const message = err instanceof Error ? err.message : String(err);
        return {
          name: task.name,
          ok: false,
          code,
          detail: message,
          ...(hint ? { hint } : {}),
          durationMs: Date.now() - start,
        };
      }
    }),
  );

  return {
    ok: results.every((c) => c.ok),
    timeoutMs,
    checks: results,
  };
}
