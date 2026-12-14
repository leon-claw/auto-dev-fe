import { describe, expect, it } from "vitest";
import { runDoctorChecks } from "../src/index.js";

describe("runDoctorChecks", () => {
  it("runs checks in parallel and enforces per-check timeouts without hanging", async () => {
    const start = Date.now();
    const report = await runDoctorChecks(
      [
        {
          name: "fast.ok",
          run: async () => ({ ok: true, detail: "ready" }),
        },
        {
          name: "slow.timeout",
          run: async () => {
            await new Promise((resolve) => setTimeout(resolve, 2_000));
            return { ok: true };
          },
        },
        {
          name: "failing.check",
          run: async () => {
            const err = Object.assign(new Error("boom"), { code: "DEMO_FAIL", hint: "try again" });
            throw err;
          },
        },
      ],
      120,
    );

    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(800);
    expect(report.ok).toBe(false);
    expect(report.checks).toHaveLength(3);
    expect(report.checks[0]?.ok).toBe(true);
    expect(report.checks[1]?.ok).toBe(false);
    expect(report.checks[1]?.code).toBe("TIMEOUT");
    expect(report.checks[2]?.ok).toBe(false);
    expect(report.checks[2]?.code).toBe("DEMO_FAIL");
    expect(report.checks[2]?.hint).toBe("try again");
  });
});
