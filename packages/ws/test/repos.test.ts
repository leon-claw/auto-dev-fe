import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@adf/config";
import { discoverRepos } from "../src/index.js";

const tmpDirs: string[] = [];

function createTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adf-ws-test-"));
  tmpDirs.push(dir);
  return dir;
}

function writeFiles(baseDir: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(baseDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  }
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@adf/ws discoverRepos", () => {
  it("infers nuxt, vite-vue, multi-entry, and monorepo repos generically and applies override", () => {
    const root = createTmpDir();
    const wsRoot = path.join(root, "workspace");
    fs.mkdirSync(wsRoot, { recursive: true });

    // 1. Nuxt repo
    writeFiles(path.join(wsRoot, "demo-nuxt"), {
      ".git/HEAD": "ref: refs/heads/main\n",
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "nuxt.config.ts": '// https://nuxt.com/docs/config\nexport default defineNuxtConfig({ app: { baseURL: "/portal/" } })',
      "package.json": JSON.stringify({
        scripts: { dev: "nuxt dev", lint: "eslint .", typecheck: "nuxt typecheck" },
        dependencies: { nuxt: "^3.14.0", vue: "^3.5.0" },
      }),
      ".env.production": "NUXT_PUBLIC_API=https://portal.example.test/api\nAPI_SECRET_TOKEN=https://secret.should.not.leak\n",
    });

    // 2. Standard Vite + Vue repo
    writeFiles(path.join(wsRoot, "demo-admin"), {
      ".git/HEAD": "ref: refs/heads/main\n",
      "yarn.lock": "",
      "vite.config.ts": 'export default { base: "/admin/" }',
      "src/router/index.ts": "export default []",
      "package.json": JSON.stringify({
        scripts: { dev: "vite", lint: "eslint src", "type-check": "vue-tsc --noEmit" },
        dependencies: { vue: "^3.4.0", "element-plus": "^2.8.0" },
        devDependencies: { vite: "^5.0.0" },
      }),
      ".env.test": "VITE_API_BASE=https://admin.example.test/v1\nVITE_PUBLIC_PATH=/manage/\n",
    });

    // 3. Multi-entry repo
    writeFiles(path.join(wsRoot, "demo-multi"), {
      ".git/HEAD": "ref: refs/heads/main\n",
      "package-lock.json": "{}",
      "src/router/index.ts": "export default []",
      "modules/app/report-a/index.html": "<html></html>",
      "modules/app/report-a/src/main.ts": "console.log('a')",
      "modules/app/report-b/index.html": "<html></html>",
      "modules/app/report-b/src/main.ts": "console.log('b')",
      "package.json": JSON.stringify({
        scripts: { dev: "vite" },
        dependencies: { vue: "^3.5.0", "vue-i18n": "^9.0.0" },
        devDependencies: { vite: "^5.0.0" },
      }),
    });

    // 4. Monorepo
    writeFiles(path.join(wsRoot, "demo-mono"), {
      ".git/HEAD": "ref: refs/heads/main\n",
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "pnpm-workspace.yaml": "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
      "package.json": JSON.stringify({
        scripts: { lint: "eslint ." },
      }),
      "apps/web-a/package.json": JSON.stringify({ scripts: { dev: "vite" } }),
      "apps/web-a/index.html": "<html></html>",
      "apps/web-a/.env.production": "VITE_HOST=https://webview.example.test\n",
      "packages/shared-ui/package.json": JSON.stringify({ name: "@demo/ui" }),
      "packages/shared-ui/src/index.ts": "export const x = 1;",
    });

    // Non-git folder must be ignored
    fs.mkdirSync(path.join(wsRoot, "not-a-repo"), { recursive: true });

    // Optional override file
    const overridePath = path.join(wsRoot, ".adf", "repos.override.yaml");
    writeFiles(path.dirname(overridePath), {
      "repos.override.yaml": 'demo-admin:\n  aliases: ["示例后台"]\n  domains: ["override.example.test"]\n',
    });

    const config = loadConfig({
      homeDir: root,
      env: { ADF_WORKSPACE_ROOT: wsRoot },
    });

    const index = discoverRepos(config, { refresh: true });
    expect(index.repos.map((r) => r.name)).toEqual([
      "demo-admin",
      "demo-mono",
      "demo-multi",
      "demo-nuxt",
    ]);

    const nuxt = index.repos.find((r) => r.name === "demo-nuxt")!;
    expect(nuxt.type).toBe("nuxt");
    expect(nuxt.packageManager).toBe("pnpm");
    expect(nuxt.domains).toEqual(["portal.example.test"]);
    expect(nuxt.domains).not.toContain("secret.should.not.leak");

    const admin = index.repos.find((r) => r.name === "demo-admin")!;
    expect(admin.type).toBe("vite-vue");
    expect(admin.packageManager).toBe("yarn");
    expect(admin.aliases).toEqual(["示例后台"]);
    expect(admin.domains).toEqual(["admin.example.test", "override.example.test"]);
    expect(admin.basePaths).toContain("/admin/");
    expect(admin.basePaths).toContain("/manage/");
    expect(admin.scripts.typeCheck).toBe("yarn type-check");

    const multi = index.repos.find((r) => r.name === "demo-multi")!;
    expect(multi.type).toBe("multi-entry");
    expect(multi.features).toContain("vue-router");
    expect(multi.features).toContain("multi-entry");
    expect(multi.apps.map((a) => a.name)).toEqual(["report-a", "report-b"]);

    const mono = index.repos.find((r) => r.name === "demo-mono")!;
    expect(mono.type).toBe("monorepo");
    expect(mono.apps.map((a) => a.name)).toEqual(["web-a"]);
    expect(mono.packages.map((p) => p.name)).toEqual(["shared-ui"]);
    expect(mono.domains).toEqual(["webview.example.test"]);
  });
});
