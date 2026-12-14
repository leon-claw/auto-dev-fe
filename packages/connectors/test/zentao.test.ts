import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AdfError, EXIT_USER_ACTION } from "@adf/core";
import {
  extractInlineImageUrls,
  normalizeUserRef,
  resolveZentaoMediaUrl,
  ZentaoClient,
} from "../src/index.js";

const tmpDirs: string[] = [];

function createTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adf-zentao-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const fixtureBugDetail = JSON.parse(
  fs.readFileSync(
    path.resolve(process.cwd(), "tests/fixtures/zentao/bug-detail.json"),
    "utf8",
  ),
) as Record<string, unknown>;

describe("Zentao normalizers", () => {
  it("normalizes string, object, empty, and null user refs consistently", () => {
    expect(normalizeUserRef("dev.user")).toEqual({ account: "dev.user", realname: "dev.user" });
    expect(normalizeUserRef({ id: 7, account: "dev.user", realname: "研发甲" })).toEqual({
      id: 7,
      account: "dev.user",
      realname: "研发甲",
    });
    expect(normalizeUserRef("")).toBeNull();
    expect(normalizeUserRef(null)).toBeNull();
  });

  it("resolves /file-read- URLs preserving base subpath and extracts inline images", () => {
    expect(resolveZentaoMediaUrl("/file-read-8540.png", "http://zt.example.test/zentao")).toBe(
      "http://zt.example.test/zentao/file-read-8540.png",
    );
    expect(
      resolveZentaoMediaUrl("/zentao/file-read-8540.png", "http://zt.example.test/zentao"),
    ).toBe("http://zt.example.test/zentao/file-read-8540.png");

    const imgs = extractInlineImageUrls(
      '<p><img src="/file-read-1001.png" /><img src="/file-read-1001.png" />{1002.jpg}</p>',
      "http://zt.example.test/zentao",
    );
    expect(imgs).toHaveLength(2);
    expect(imgs[0]?.url).toBe("http://zt.example.test/zentao/file-read-1001.png");
    expect(imgs[1]?.url).toBe("http://zt.example.test/zentao/file-read-1002.jpg");
  });
});

describe("ZentaoClient (mocked offline fetch)", () => {
  it("re-authenticates once on 401, caches token, and deduplicates cross-product/project bugs", async () => {
    const dir = createTmpDir();
    const tokenCacheFile = path.join(dir, "zentao-token.json");
    const runsDir = path.join(dir, "runs");

    // Pre-seed stale token to verify 401 refresh
    fs.writeFileSync(
      tokenCacheFile,
      JSON.stringify({
        url: "http://zt.example.test/zentao",
        account: "dev.user",
        token: "stale-token",
        savedAt: "2026-01-01T00:00:00Z",
      }),
      "utf8",
    );

    let loginCount = 0;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);

      if (url.endsWith("/api.php/v1/tokens")) {
        loginCount += 1;
        return new Response(JSON.stringify({ token: "fresh-token" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }

      if (headers.get("Token") !== "fresh-token") {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.endsWith("/api.php/v1/user")) {
        return new Response(
          JSON.stringify({ profile: { id: 10, account: "dev.user", realname: "研发测试员" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.includes("/api.php/v1/products?")) {
        return new Response(
          JSON.stringify({ total: 1, limit: 100, products: [{ id: 12, name: "应用管理平台" }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.includes("/api.php/v1/projects?")) {
        return new Response(
          JSON.stringify({ total: 1, limit: 100, projects: [{ id: 34, name: "研发项目A" }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.includes("/api.php/v1/products/12/bugs")) {
        return new Response(
          JSON.stringify({
            total: 2,
            limit: 100,
            bugs: [
              { id: 9001, product: 12, title: "Bug A", status: "active", assignedTo: "dev.user", openedBy: "qa" },
              { id: 9002, product: 12, title: "Bug B resolved", status: "resolved", assignedTo: "dev.user", openedBy: "qa" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.includes("/api.php/v1/projects/34/bugs")) {
        return new Response(
          JSON.stringify({
            total: 2,
            limit: 100,
            bugs: [
              // Duplicate of 9001 plus a hidden-product bug 9003
              { id: 9001, product: 12, project: 34, title: "Bug A", status: "active", assignedTo: { account: "dev.user", realname: "研发" }, openedBy: "qa" },
              { id: 9003, product: 99, project: 34, title: "Hidden Product Bug", status: "active", assignedTo: { account: "dev.user", realname: "研发" }, openedBy: "qa" },
              { id: 9004, product: 99, project: 34, title: "Other User Bug", status: "active", assignedTo: "other.user", openedBy: "qa" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.endsWith("/api.php/v1/bugs/9001")) {
        return new Response(JSON.stringify(fixtureBugDetail), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.includes("/file-read-")) {
        // Minimal PNG header bytes
        const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        return new Response(pngHeader, {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }

      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
    };

    const client = new ZentaoClient({
      credentials: {
        url: "http://zt.example.test/zentao",
        username: "dev.user",
        password: "fake-password",
      },
      tokenCacheFile,
      runsDir,
      fetchImpl: fakeFetch,
    });

    const listResult = await client.listBugs({ mine: true, status: "active" });
    expect(loginCount).toBe(1);
    expect(listResult.meAccount).toBe("dev.user");
    expect(listResult.bugs.map((b) => b.id)).toEqual([9003, 9001]);
    expect(listResult.bugs.find((b) => b.id === 9001)?.productName).toBe("应用管理平台");
    expect(listResult.bugs.find((b) => b.id === 9001)?.projectName).toBe("研发项目A");

    const detail = await client.getBug(9001);
    expect(detail.id).toBe(9001);
    expect(detail.extractedUrls).toContain("https://example.test/design/123");
    expect(detail.attachments).toHaveLength(2);
    expect(detail.bugMdPath).toBeTruthy();
    expect(detail.bugJsonPath).toBeTruthy();
    expect(fs.existsSync(detail.bugMdPath!)).toBe(true);
    for (const att of detail.attachments) {
      expect(att.localPath).toBeTruthy();
      expect(path.isAbsolute(att.localPath!)).toBe(true);
      expect(fs.existsSync(att.localPath!)).toBe(true);
    }
    const mdText = fs.readFileSync(detail.bugMdPath!, "utf8");
    expect(mdText).toContain("进入数据采集页默认 tab 不正确");
    expect(mdText).toContain(detail.attachments[0]!.localPath!);
  });

  it("enforces --confirm dry-run before any network call and executes comment/resolve when confirmed", async () => {
    const dir = createTmpDir();
    const tokenCacheFile = path.join(dir, "zentao-token.json");
    const runsDir = path.join(dir, "runs");

    const calls: Array<{ method: string; url: string; body?: string }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : undefined;
      calls.push({ method, url, body });

      if (url.endsWith("/api.php/v1/tokens")) {
        return new Response(JSON.stringify({ token: "ok-token" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      // Simulate POST /bugs/:id/comment returning 404 -> fallback to PUT /bugs/:id
      if (method === "POST" && url.endsWith("/api.php/v1/bugs/1001/comment")) {
        return new Response(JSON.stringify({ error: "Not found" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      if (method === "PUT" && url.endsWith("/api.php/v1/bugs/1001")) {
        return new Response(JSON.stringify({ id: 1001, status: "active" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (method === "POST" && url.endsWith("/api.php/v1/bugs/1001/resolve")) {
        return new Response(JSON.stringify({ id: 1001, status: "resolved", resolution: "fixed" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: "Unexpected" }), { status: 500 });
    };

    const client = new ZentaoClient({
      credentials: {
        url: "http://zt.example.test/zentao",
        username: "dev.user",
        password: "fake-password",
      },
      tokenCacheFile,
      runsDir,
      fetchImpl: fakeFetch,
    });

    // 1. Dry-run without confirm MUST fail with CONFIRM_REQUIRED (exit 3) and zero HTTP calls
    await expect(client.commentBug(1001, { comment: "已定位修复" })).rejects.toMatchObject({
      code: "CONFIRM_REQUIRED",
      exitCode: EXIT_USER_ACTION,
    });
    await expect(
      client.resolveBug(1001, { resolution: "fixed", comment: "已修复" }),
    ).rejects.toMatchObject({
      code: "CONFIRM_REQUIRED",
      exitCode: EXIT_USER_ACTION,
    });
    expect(calls).toHaveLength(0);

    // 2. Confirmed comment falls back to PUT /bugs/1001 when POST /comment returns 404
    const commentRes = await client.commentBug(1001, { comment: "已定位修复", confirm: true });
    expect(commentRes.endpointUsed).toBe("/bugs/1001");
    expect(commentRes.status).toBe("ok");

    // 3. Confirmed resolve calls POST /bugs/1001/resolve
    const resolveRes = await client.resolveBug(1001, {
      resolution: "fixed",
      comment: "本地验证通过",
      confirm: true,
    });
    expect(resolveRes.endpointUsed).toBe("/bugs/1001/resolve");
    expect(resolveRes.resolution).toBe("fixed");
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/bugs/1001/resolve"))).toBe(true);

    // 4. Invalid resolution throws INVALID_ARGUMENT
    await expect(client.resolveBug(1001, { resolution: "bad-res", confirm: false })).rejects.toBeInstanceOf(
      AdfError,
    );
  });
});
