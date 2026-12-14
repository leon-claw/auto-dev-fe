import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ConfigError,
  expandHome,
  loadConfig,
  loadLanhuCredentials,
  loadReposOverride,
  loadZentaoCredentials,
  parseDotEnv,
} from "../src/index.js";

const tmpDirs: string[] = [];

function createTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adf-config-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@adf/config", () => {
  it("expands ~ paths into absolute paths", () => {
    expect(expandHome("~/workspace/demo", "/fake/home")).toBe("/fake/home/workspace/demo");
    expect(expandHome("~", "/fake/home")).toBe("/fake/home");
  });

  it("loads default config cleanly when config.yaml does not exist", () => {
    const home = createTmpDir();
    const config = loadConfig({
      homeDir: home,
      env: {},
    });

    expect(config.configExists).toBe(false);
    expect(config.workspaceRoot).toBe(path.join(home, "workspace"));
    expect(config.dataDir).toBe(path.join(home, "workspace", ".adf"));
    expect(config.fixBug.maxVerifyRounds).toBe(3);
    expect(path.isAbsolute(config.paths.reposIndexFile)).toBe(true);
  });

  it("loads overrides from config.yaml and env vars", () => {
    const home = createTmpDir();
    const cfgPath = path.join(home, "custom-config.yaml");
    fs.writeFileSync(
      cfgPath,
      [
        "workspaceRoot: ~/my-ws",
        "credentials:",
        "  envJson: ~/creds/env.json",
        "  lanhuEnv: ~/creds/lanhu.env",
        "zentao:",
        "  me: tester",
        "fixBug:",
        "  maxVerifyRounds: 5",
      ].join("\n"),
      "utf8",
    );

    const config = loadConfig({
      configPath: cfgPath,
      homeDir: home,
      env: {},
    });

    expect(config.configExists).toBe(true);
    expect(config.workspaceRoot).toBe(path.join(home, "my-ws"));
    expect(config.credentials.envJson).toBe(path.join(home, "creds", "env.json"));
    expect(config.zentao.me).toBe("tester");
    expect(config.fixBug.maxVerifyRounds).toBe(5);
  });

  it("throws exitCode 2 when config.yaml has invalid fields", () => {
    const home = createTmpDir();
    const cfgPath = path.join(home, "bad.yaml");
    fs.writeFileSync(cfgPath, "unknownKey: 123\n", "utf8");

    expect(() => loadConfig({ configPath: cfgPath, homeDir: home, env: {} })).toThrowError(
      ConfigError,
    );
    try {
      loadConfig({ configPath: cfgPath, homeDir: home, env: {} });
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as ConfigError).exitCode).toBe(2);
      expect((err as ConfigError).code).toBe("CONFIG_INVALID");
    }
  });

  it("throws exitCode 3 with hint when Zentao credentials are missing", () => {
    const home = createTmpDir();
    const config = loadConfig({ homeDir: home, env: {} });

    try {
      loadZentaoCredentials(config, {});
      expect.unreachable("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const ce = err as ConfigError;
      expect(ce.exitCode).toBe(3);
      expect(ce.code).toBe("ZENTAO_CREDENTIALS_MISSING");
      expect(ce.hint).toBeTruthy();
    }
  });

  it("loads Zentao credentials from file and lets env vars take priority", () => {
    const home = createTmpDir();
    const envJsonPath = path.join(home, "Documents", "env.json");
    fs.mkdirSync(path.dirname(envJsonPath), { recursive: true });
    fs.writeFileSync(
      envJsonPath,
      JSON.stringify({
        zentao: {
          url: "http://zentao.example.test/zentao/",
          username: "file-user",
          password: "file-fake-password",
        },
      }),
      "utf8",
    );

    const config = loadConfig({ homeDir: home, env: {} });
    const fromFile = loadZentaoCredentials(config, {});
    expect(fromFile.url).toBe("http://zentao.example.test/zentao");
    expect(fromFile.username).toBe("file-user");

    const fromEnv = loadZentaoCredentials(config, {
      ADF_ZENTAO_URL: "https://env.example.test/zt/",
      ADF_ZENTAO_USERNAME: "env-user",
      ADF_ZENTAO_PASSWORD: "env-fake-password",
    });
    expect(fromEnv.url).toBe("https://env.example.test/zt");
    expect(fromEnv.username).toBe("env-user");
  });

  it("throws exitCode 3 with hint when Lanhu cookie is missing, and reads .env when present", () => {
    const home = createTmpDir();
    const config = loadConfig({ homeDir: home, env: {} });

    try {
      loadLanhuCredentials(config, {});
      expect.unreachable("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const ce = err as ConfigError;
      expect(ce.exitCode).toBe(3);
      expect(ce.code).toBe("LANHU_CREDENTIALS_MISSING");
      expect(ce.hint).toBeTruthy();
    }

    fs.mkdirSync(path.dirname(config.credentials.lanhuEnv), { recursive: true });
    fs.writeFileSync(
      config.credentials.lanhuEnv,
      '# comment\nLANHU_COOKIE="session=fake_cookie_val; sid=123"\n',
      "utf8",
    );

    const creds = loadLanhuCredentials(config, {});
    expect(creds.source).toBe("file");
    expect(creds.cookie).toBe("session=fake_cookie_val; sid=123");
  });

  it("parses dotenv and optional repos.override.yaml cleanly", () => {
    const parsedEnv = parseDotEnv('export FOO="bar"\nBAZ=\'qux\'\n# ignore=1\n');
    expect(parsedEnv).toEqual({ FOO: "bar", BAZ: "qux" });

    const dir = createTmpDir();
    const overridePath = path.join(dir, "repos.override.yaml");
    expect(loadReposOverride(overridePath)).toEqual({});

    fs.writeFileSync(
      overridePath,
      [
        "sample-app:",
        '  aliases: ["示例后台"]',
        '  domains: ["demo.example.com"]',
        "  dev:",
        '    cmd: "pnpm dev"',
        "    port: 5173",
      ].join("\n"),
      "utf8",
    );

    const overrides = loadReposOverride(overridePath);
    expect(overrides["sample-app"]?.aliases).toEqual(["示例后台"]);
    expect(overrides["sample-app"]?.dev?.port).toBe(5173);
  });
});
