export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_ARG_ERROR = 2;
export const EXIT_USER_ACTION = 3;

export type AdfExitCode = 0 | 1 | 2 | 3;

export interface AdfErrorOptions {
  exitCode?: 1 | 2 | 3;
  hint?: string;
  details?: unknown;
  cause?: unknown;
}

export interface AdfErrorLike {
  code: string;
  message: string;
  exitCode: 1 | 2 | 3;
  hint?: string;
  details?: unknown;
}

export class AdfError extends Error implements AdfErrorLike {
  readonly code: string;
  readonly exitCode: 1 | 2 | 3;
  readonly hint?: string;
  readonly details?: unknown;

  constructor(code: string, message: string, options: AdfErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = "AdfError";
    this.code = code;
    this.exitCode = options.exitCode ?? EXIT_ERROR;
    this.hint = options.hint;
    this.details = options.details;
  }
}

export function isAdfErrorLike(err: unknown): err is AdfErrorLike {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const candidate = err as Record<string, unknown>;
  return (
    typeof candidate.code === "string" &&
    typeof candidate.message === "string" &&
    (candidate.exitCode === 1 || candidate.exitCode === 2 || candidate.exitCode === 3)
  );
}

export function toAdfError(err: unknown, fallbackCode = "INTERNAL_ERROR"): AdfError {
  if (err instanceof AdfError) {
    return err;
  }
  if (isAdfErrorLike(err)) {
    return new AdfError(err.code, err.message, {
      exitCode: err.exitCode,
      hint: err.hint,
      details: err.details,
      cause: err,
    });
  }
  if (err instanceof Error) {
    return new AdfError(fallbackCode, err.message, {
      exitCode: EXIT_ERROR,
      cause: err,
    });
  }
  return new AdfError(fallbackCode, String(err), {
    exitCode: EXIT_ERROR,
  });
}

export function requireConfirm(
  confirmed: boolean | undefined,
  action: string,
  dryRunPreview: Record<string, unknown>,
): void {
  if (confirmed) {
    return;
  }
  throw new AdfError("CONFIRM_REQUIRED", `写操作「${action}」需要显式传入 --confirm 才能执行（当前为 dry-run）`, {
    exitCode: EXIT_USER_ACTION,
    hint: "请向用户展示将要执行的操作并获得明确同意后，再附带 --confirm 重新执行",
    details: {
      dryRun: true,
      action,
      preview: dryRunPreview,
    },
  });
}
