import { AdfError, EXIT_ARG_ERROR } from "@adf/core";

export type LanhuUrlKind = "design" | "prototype" | "invite" | "unknown";

export interface ParsedLanhuUrl {
  rawUrl: string;
  kind: LanhuUrlKind;
  route?: string;
  pid?: string;
  tid?: string;
  imageId?: string;
  versionId?: string;
}

export function parseLanhuUrl(input: string): ParsedLanhuUrl {
  const rawUrl = input.trim();
  if (!rawUrl) {
    throw new AdfError("LANHU_INVALID_URL", "蓝湖链接不能为空", { exitCode: EXIT_ARG_ERROR });
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new AdfError("LANHU_INVALID_URL", `不合法的蓝湖链接: ${rawUrl}`, {
      exitCode: EXIT_ARG_ERROR,
    });
  }

  const fragment = parsedUrl.hash.startsWith("#") ? parsedUrl.hash.slice(1) : parsedUrl.hash;
  let route: string | undefined;
  let queryString = "";

  if (fragment) {
    const qIdx = fragment.indexOf("?");
    if (qIdx >= 0) {
      route = fragment.slice(0, qIdx) || undefined;
      queryString = fragment.slice(qIdx + 1);
    } else {
      route = fragment;
    }
  } else {
    route = parsedUrl.pathname || undefined;
    queryString = parsedUrl.search.startsWith("?") ? parsedUrl.search.slice(1) : parsedUrl.search;
  }

  const params = new URLSearchParams(queryString);
  const pid = params.get("pid") ?? params.get("project_id") ?? undefined;
  const tid = params.get("tid") ?? params.get("teamId") ?? params.get("team_id") ?? undefined;
  const imageId = params.get("image_id") ?? params.get("docId") ?? undefined;
  const versionId = params.get("versionId") ?? undefined;

  let kind: LanhuUrlKind = "unknown";
  if (route?.includes("/invite")) {
    kind = "invite";
  } else if (route?.includes("/detailDetach") || route?.includes("/stage")) {
    kind = "design";
  } else if (route?.includes("/product")) {
    kind = "prototype";
  }

  return {
    rawUrl,
    kind,
    ...(route ? { route } : {}),
    ...(pid ? { pid } : {}),
    ...(tid ? { tid } : {}),
    ...(imageId ? { imageId } : {}),
    ...(versionId ? { versionId } : {}),
  };
}
