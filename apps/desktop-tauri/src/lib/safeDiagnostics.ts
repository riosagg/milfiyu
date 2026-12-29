type DiagnosticDetails = Record<string, unknown>;

const diagnosticsEnabled = import.meta.env?.DEV === true;

export function logDiagnostic(event: string, details: DiagnosticDetails = {}): void {
  if (!diagnosticsEnabled) {
    return;
  }

  console.debug(`[milfiyu:diagnostic] ${event}`, details);
}

export function warnDiagnostic(event: string, details: DiagnosticDetails = {}): void {
  if (!diagnosticsEnabled) {
    return;
  }

  console.warn(`[milfiyu:diagnostic] ${event}`, details);
}

export function safeUrlHostPort(baseUrl: string): string {
  const trimmed = baseUrl.trim();

  if (!trimmed) {
    return "(empty)";
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  } catch {
    return "(invalid-url)";
  }
}

export function safePathLabel(path: string | null | undefined): string {
  const value = path?.trim();

  if (!value) {
    return "(empty)";
  }

  const normalized = value.replace(/\\/g, "/");
  const basename = normalized.split("/").filter(Boolean).pop() ?? "(root)";
  return `${basename}#${hashForDiagnostic(value)}`;
}

export function safeErrorDetails(error: unknown): DiagnosticDetails {
  if (!(error instanceof Error)) {
    return { message: "non-error" };
  }

  const candidate = error as Error & { code?: unknown; status?: unknown };
  return {
    name: error.name,
    message: sanitizeDiagnosticMessage(error.message).slice(0, 180),
    code: typeof candidate.code === "string" ? candidate.code : undefined,
    status: typeof candidate.status === "number" ? candidate.status : undefined
  };
}

function sanitizeDiagnosticMessage(message: string): string {
  return message.replace(/[A-Za-z]:[\\/][^\s"'`]+/g, (path) => safePathLabel(path));
}

function hashForDiagnostic(value: string): string {
  let hash = 0x811c9dc5;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, "0");
}
