import { describe, expect, it } from "vitest";
import { AdfError } from "@adf/core";
import { parseLanhuUrl, parseWecomDocUrl, WecomClient } from "../src/index.js";

describe("Lanhu URL parser", () => {
  it("parses detailDetach hash parameters accurately", () => {
    const parsed = parseLanhuUrl(
      "https://lanhuapp.com/web/#/item/project/detailDetach?pid=proj-1&teamId=team-2&image_id=img-3&type=image",
    );
    expect(parsed.kind).toBe("design");
    expect(parsed.pid).toBe("proj-1");
    expect(parsed.tid).toBe("team-2");
    expect(parsed.imageId).toBe("img-3");
  });

  it("classifies prototype and invite URLs", () => {
    expect(
      parseLanhuUrl("https://lanhuapp.com/web/#/item/project/product?project_id=p1&tid=t1").kind,
    ).toBe("prototype");
    expect(parseLanhuUrl("https://lanhuapp.com/web/#/item/project/invite?pid=p1").kind).toBe(
      "invite",
    );
  });
});

describe("WeCom URL parser and client", () => {
  it("extracts full docid without truncation and ignores scode", () => {
    const parsed = parseWecomDocUrl(
      "https://doc.weixin.qq.com/doc/w3_SAMPLE_FULL_DOCID_123456?scode=fake_share_code",
    );
    expect(parsed.docid).toBe("w3_SAMPLE_FULL_DOCID_123456");
    expect(parsed.kind).toBe("doc");

    const smart = parseWecomDocUrl("https://doc.weixin.qq.com/smartpage/a1_SAMPLE_SMARTPAGE");
    expect(smart.docid).toBe("a1_SAMPLE_SMARTPAGE");
    expect(smart.kind).toBe("smartpage");
  });

  it("maps errcode 851008 to WECOM_851008 with exitCode 3 and hint", async () => {
    const client = new WecomClient({
      binPath: "wecom-cli",
      execImpl: async () => ({
        command: "wecom-cli",
        args: [],
        exitCode: 1,
        signal: null,
        stdout: JSON.stringify({ errcode: 851008, errmsg: "partial no authorization" }),
        stderr: "",
        timedOut: false,
        durationMs: 12,
      }),
    });

    try {
      await client.getDoc("https://doc.weixin.qq.com/doc/w3_FAKE_DOCID?scode=abc");
      expect.unreachable("should throw WECOM_851008");
    } catch (err) {
      expect(err).toBeInstanceOf(AdfError);
      const ae = err as AdfError;
      expect(ae.code).toBe("WECOM_851008");
      expect(ae.exitCode).toBe(3);
      expect(ae.hint).toContain("智能机器人");
    }
  });

  it("parses auth status output from wecom-cli", async () => {
    const okClient = new WecomClient({
      binPath: "wecom-cli",
      execImpl: async () => ({
        command: "wecom-cli",
        args: [],
        exitCode: 0,
        signal: null,
        stdout: "authorized\n",
        stderr: "",
        timedOut: false,
        durationMs: 5,
      }),
    });
    expect((await okClient.checkAuth()).authorized).toBe(true);

    const noClient = new WecomClient({
      binPath: "wecom-cli",
      execImpl: async () => ({
        command: "wecom-cli",
        args: [],
        exitCode: 0,
        signal: null,
        stdout: "unauthorized\n",
        stderr: "",
        timedOut: false,
        durationMs: 5,
      }),
    });
    expect((await noClient.checkAuth()).authorized).toBe(false);
  });
});
