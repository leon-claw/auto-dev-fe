import { type ResolvedAdfConfig } from "@adf/config";
import { type DoctorCheckTask } from "@adf/core";
import { createLanhuClient } from "./lanhu/index.js";
import { createWecomClient } from "./wecom/index.js";
import { createZentaoClient } from "./zentao/index.js";

export function createConnectorDoctorTasks(config: ResolvedAdfConfig): DoctorCheckTask[] {
  return [
    {
      name: "zentao.login",
      run: async (timeoutMs) => {
        const client = createZentaoClient(config, { timeoutMs });
        const me = await client.getMe();
        return {
          ok: true,
          detail: `account=${me.account}`,
        };
      },
    },
    {
      name: "lanhu.cookie",
      run: async (timeoutMs) => {
        const client = createLanhuClient(config, { timeoutMs });
        return client.checkCookieViaApi(timeoutMs);
      },
    },
    {
      name: "wecom.auth",
      run: async (timeoutMs) => {
        const client = createWecomClient({ timeoutMs });
        const status = await client.checkAuth(timeoutMs);
        if (status.authorized) {
          return { ok: true, detail: "authorized" };
        }
        return {
          ok: false,
          code: "WECOM_UNAUTHORIZED",
          detail: status.raw.slice(0, 200) || "unauthorized",
          hint: "请运行 wecom-cli auth init 完成企业微信机器人扫码授权",
        };
      },
    },
    {
      name: "wecom.docPermission",
      run: async (timeoutMs) => {
        const client = createWecomClient({ timeoutMs });
        return client.checkDocPermission(timeoutMs);
      },
    },
  ];
}
