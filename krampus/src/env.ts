import fs from 'node:fs';

/** Parses `KEY=VALUE` lines (quotes optional, `#` comments). Values are never logged. */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m?.[1]) continue;
    let value = (m[2] ?? '').trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[m[1]] = value;
  }
  return out;
}

export function readDotEnv(file: string): Record<string, string> {
  try {
    return parseDotEnv(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

/** A secret from the environment, else from `krampus/.env`. Values are never logged. */
export function secretFrom(name: string, envFile: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env[name]?.trim() || readDotEnv(envFile)[name]?.trim() || undefined;
}

/** The Vercel protection bypass secret from the environment, else from `krampus/.env`. */
export function bypassSecret(envFile: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return secretFrom('VERCEL_AUTOMATION_BYPASS_SECRET', envFile, env);
}
