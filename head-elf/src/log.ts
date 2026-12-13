const SECRET_PATTERNS: RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi,
  /\b(?:sk|pk|rk|vck|fk)[-_][A-Za-z0-9_-]{16,}\b/g,
  /\b((?:api[_-]?key|token|secret|password|authorization)\s*[=:]\s*)\S+/gi,
];

const SECRET_ENV_NAME = /TOKEN|SECRET|KEY|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|SESSION/i;

/** Removes anything that looks like a credential, including the values of secret-named env vars. */
export function redact(text: string, env: NodeJS.ProcessEnv = process.env): string {
  let out = text;
  for (const [name, value] of Object.entries(env)) {
    if (value && value.length >= 8 && SECRET_ENV_NAME.test(name)) {
      out = out.split(value).join('[redacted]');
    }
  }
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, prefix?: unknown) =>
      typeof prefix === 'string' && match.startsWith(prefix) ? `${prefix}[redacted]` : '[redacted]',
    );
  }
  return out;
}

export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

/** The last `lines` lines of output, ANSI-free, redacted and capped at `maxChars`. */
export function tail(text: string, lines = 20, maxChars = 1500): string {
  const clean = redact(stripAnsi(text)).replace(/\r\n?/g, '\n').trimEnd();
  let out = clean.split('\n').slice(-lines).join('\n');
  if (out.length > maxChars) out = `…${out.slice(-(maxChars - 1))}`;
  return out;
}

export function log(scope: string, message: string): void {
  console.log(`[${new Date().toISOString()}] ${scope} ${redact(message)}`);
}

export function logError(scope: string, message: string): void {
  console.error(`[${new Date().toISOString()}] ${scope} ERROR ${redact(message)}`);
}
