export class SetupError extends Error {
  readonly hints: string[];
  readonly detail?: string;

  constructor(message: string, options: { hints?: string[]; detail?: string; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "SetupError";
    this.hints = options.hints ?? [];
    this.detail = options.detail;
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function errorCode(error: unknown): string | undefined {
  const candidate = error as { code?: unknown; cause?: { code?: unknown } } | null;
  if (!candidate) return undefined;
  if (typeof candidate.code === "string") return candidate.code;
  if (typeof candidate.cause?.code === "string") return candidate.cause.code;
  return undefined;
}

/** Strip generated/configured secrets out of command output and error messages. */
export function redactSecrets(text: string, secrets: Array<string | undefined | null>) {
  let result = text;
  for (const secret of secrets) {
    if (!secret || secret.length < 4) continue;
    result = result.split(secret).join("***");
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) result = result.split(encoded).join("***");
  }
  return result;
}
