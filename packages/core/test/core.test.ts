import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AdfError,
  createLogger,
  execCommand,
  EXIT_USER_ACTION,
  printError,
  readJsonFile,
  redactObject,
  redactString,
  requireConfirm,
  withTimeout,
  writeJsonFile,
} from "../src/index.js";

const tmpDirs: string[] = [];

function createTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adf-core-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@adf/core redaction and logging", () => {
  it("redacts headers, dotenv lines, json fields, query params, and explicit secrets", () => {
    const raw = [
      "Token: tok_1234567890",
      "Authorization: Bearer super_secret_jwt",
      "Cookie: sid=abc; uid=42",
      'LANHU_COOKIE="cookie_val_999"',
      '{"password":"my_pw_value","token":"tok_abc","safe":"ok"}',
      "https://example.test/api?token=query_secret&page=1",
      "custom value: raw_explicit_secret_value",
    ].join("\n");

    const cleaned = redactString(raw, ["raw_explicit_secret_value"]);
    expect(cleaned).not.toContain("tok_1234567890");
    expect(cleaned).not.toContain("super_secret_jwt");
    expect(cleaned).not.toContain("sid=abc");
    expect(cleaned).not.toContain("cookie_val_999");
    expect(cleaned).not.toContain("my_pw_value");
    expect(cleaned).not.toContain("tok_abc");
    expect(cleaned).not.toContain("query_secret");
    expect(cleaned).not.toContain("raw_explicit_secret_value");
    expect(cleaned).toContain('"safe":"ok"');
    expect(cleaned).toContain("&page=1");
  });

  it("redacts sensitive object keys recursively and writes redacted logs to stderr stream", () => {
    const chunks: string[] = [];
    const logger = createLogger("test-scope", {
      level: "debug",
      stream: {
        write: (chunk: string | Uint8Array) => {
          chunks.push(String(chunk));
          return true;
        },
      },
      extraSecrets: ["explicit_secret_xyz"],
    });

    logger.info("login with Token: secret_hdr and explicit_secret_xyz", {
      username: "alice",
      password: "fake_password_123",
      nested: { cookie: "sid=999", ok: true },
    });

    const logged = chunks.join("");
    expect(logged).toContain("[test-scope]");
    expect(logged).toContain("alice");
    expect(logged).not.toContain("secret_hdr");
    expect(logged).not.toContain("explicit_secret_xyz");
    expect(logged).not.toContain("fake_password_123");
    expect(logged).not.toContain("sid=999");

    const redacted = redactObject({ apiKey: "abc", normal: "hi" });
    expect(redacted).toEqual({ apiKey: "[REDACTED]", normal: "hi" });
  });
});

describe("@adf/core errors, confirm gate, and output", () => {
  it("enforces --confirm gate with CONFIRM_REQUIRED and exit code 3", () => {
    expect(() => requireConfirm(true, "commit", { repo: "demo" })).not.toThrow();

    try {
      requireConfirm(false, "git commit", { message: "fix: test" });
      expect.unreachable("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(AdfError);
      const ae = err as AdfError;
      expect(ae.code).toBe("CONFIRM_REQUIRED");
      expect(ae.exitCode).toBe(EXIT_USER_ACTION);
    }
  });

  it("recognizes duck-typed errors like ConfigError and outputs structured JSON", () => {
    const fakeConfigErr = {
      code: "ZENTAO_CREDENTIALS_MISSING",
      message: "missing creds with Token: leak_value",
      exitCode: 3 as const,
      hint: "set env vars",
    };

    const out: string[] = [];
    const code = printError(fakeConfigErr, {
      stream: {
        write: (chunk: string | Uint8Array) => {
          out.push(String(chunk));
          return true;
        },
      },
    });

    expect(code).toBe(3);
    const parsed = JSON.parse(out.join(""));
    expect(parsed.error.code).toBe("ZENTAO_CREDENTIALS_MISSING");
    expect(parsed.error.message).not.toContain("leak_value");
    expect(parsed.error.hint).toBe("set env vars");
  });
});

describe("@adf/core execCommand and fs helpers", () => {
  it("executes subprocess and enforces timeout", async () => {
    const ok = await execCommand(process.execPath, ["-e", 'console.log("hello-adf")']);
    expect(ok.exitCode).toBe(0);
    expect(ok.stdout.trim()).toBe("hello-adf");
    expect(ok.timedOut).toBe(false);

    const slow = await execCommand(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], {
      timeoutMs: 120,
    });
    expect(slow.timedOut).toBe(true);
  });

  it("writes and validates json files and handles withTimeout", async () => {
    const dir = createTmpDir();
    const file = path.join(dir, "nested", "data.json");
    writeJsonFile(file, { name: "adf", count: 2 });

    const data = readJsonFile(
      file,
      z.object({
        name: z.string(),
        count: z.number(),
      }),
    );
    expect(data).toEqual({ name: "adf", count: 2 });

    await expect(
      withTimeout(new Promise((resolve) => setTimeout(resolve, 500)), 50, "slow-op"),
    ).rejects.toThrow(/超时/);
  });
});
