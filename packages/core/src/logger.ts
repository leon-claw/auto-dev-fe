import { redactObject, redactString } from "./redact.js";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface LoggerOptions {
  level?: LogLevel;
  stream?: Pick<NodeJS.WriteStream, "write">;
  extraSecrets?: readonly string[];
}

export interface Logger {
  debug(message: string, meta?: unknown): void;
  info(message: string, meta?: unknown): void;
  warn(message: string, meta?: unknown): void;
  error(message: string, meta?: unknown): void;
  addSecret(secret: string): void;
}

function resolveDefaultLevel(): LogLevel {
  const raw = process.env.ADF_LOG_LEVEL?.toLowerCase();
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") {
    return raw;
  }
  return "info";
}

export function createLogger(scope: string, options: LoggerOptions = {}): Logger {
  const minLevel = options.level ?? resolveDefaultLevel();
  const stream = options.stream ?? process.stderr;
  const secrets = new Set<string>(options.extraSecrets ?? []);

  const emit = (level: LogLevel, message: string, meta?: unknown): void => {
    if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[minLevel]) {
      return;
    }
    const secretList = Array.from(secrets);
    const ts = new Date().toISOString();
    const safeMsg = redactString(message, secretList);
    let line = `[${ts}] [${level.toUpperCase()}] [${scope}] ${safeMsg}`;
    if (meta !== undefined) {
      const safeMeta = redactObject(meta, secretList);
      line += ` ${JSON.stringify(safeMeta)}`;
    }
    stream.write(`${line}\n`);
  };

  return {
    debug: (message, meta) => emit("debug", message, meta),
    info: (message, meta) => emit("info", message, meta),
    warn: (message, meta) => emit("warn", message, meta),
    error: (message, meta) => emit("error", message, meta),
    addSecret: (secret: string) => {
      if (secret && secret.length >= 4) {
        secrets.add(secret);
      }
    },
  };
}
