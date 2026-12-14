export type ConfigExitCode = 1 | 2 | 3;

export interface ConfigErrorOptions {
  exitCode?: ConfigExitCode;
  hint?: string;
  details?: unknown;
  cause?: unknown;
}

export class ConfigError extends Error {
  readonly code: string;
  readonly exitCode: ConfigExitCode;
  readonly hint?: string;
  readonly details?: unknown;

  constructor(code: string, message: string, options: ConfigErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = "ConfigError";
    this.code = code;
    this.exitCode = options.exitCode ?? 3;
    this.hint = options.hint;
    this.details = options.details;
  }
}
