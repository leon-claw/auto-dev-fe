const REDACTED = "[REDACTED]";

const SENSITIVE_KEY_RE =
  /(?:token|cookie|password|passwd|secret|authorization|apikey|api_key|access_key|private_key)/i;

const HEADER_VALUE_PATTERNS: Array<{ re: RegExp; replace: string }> = [
  { re: /(Authorization\s*:\s*)(?:Bearer\s+|Basic\s+)?[^\s\r\n,;"]+/gi, replace: `$1${REDACTED}` },
  { re: /(Token\s*:\s*)[^\s\r\n,;"]+/gi, replace: `$1${REDACTED}` },
  { re: /(Cookie\s*:\s*)[^\r\n]+/gi, replace: `$1${REDACTED}` },
  { re: /(Set-Cookie\s*:\s*)[^\r\n]+/gi, replace: `$1${REDACTED}` },
  {
    re: /([?&](?:token|password|secret|cookie|access_token)=)[^&\s]+/gi,
    replace: `$1${REDACTED}`,
  },
  {
    re: /((?:^|[\s;,])(?:LANHU_COOKIE|ADF_ZENTAO_PASSWORD|ZENTAO_PASSWORD|ZENTAO_TOKEN|PASSWORD|SECRET|TOKEN)\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s\r\n&;]+)/gi,
    replace: `$1${REDACTED}`,
  },
  {
    re: /("(?:token|cookie|password|passwd|secret|authorization|apiKey|api_key|lanhu_cookie)"\s*:\s*")[^"]*(")/gi,
    replace: `$1${REDACTED}$2`,
  },
];

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function redactString(input: string, extraSecrets: readonly string[] = []): string {
  let output = input;

  for (const secret of extraSecrets) {
    if (secret && secret.length >= 4) {
      output = output.replace(new RegExp(escapeRegExp(secret), "g"), REDACTED);
    }
  }

  for (const { re, replace } of HEADER_VALUE_PATTERNS) {
    output = output.replace(re, replace);
  }

  return output;
}

export function redactObject<T>(
  value: T,
  extraSecrets: readonly string[] = [],
  seen = new WeakSet<object>(),
): T {
  if (typeof value === "string") {
    return redactString(value, extraSecrets) as unknown as T;
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (seen.has(value as object)) {
    return "[Circular]" as unknown as T;
  }
  seen.add(value as object);

  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item, extraSecrets, seen)) as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = REDACTED;
    } else {
      out[k] = redactObject(v, extraSecrets, seen);
    }
  }
  return out as T;
}
