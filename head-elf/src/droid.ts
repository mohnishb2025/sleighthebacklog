import type { ExecFn } from './exec.ts';
import { extractJson } from './board.ts';
import { tail } from './log.ts';
import { isRecord, oneLine } from './util.ts';

export interface DroidResult {
  isError: boolean;
  result: string;
  sessionId: string | null;
  usage: unknown;
  durationMs: number | null;
  /** Factory credits this run used, its subagents included; null when droid did not report them. */
  credits: number | null;
}

/** `usage.factory_credits` plus `child_usage.factory_credits` from `droid exec -o json`, or null when neither is there. */
export function factoryCredits(usage: unknown, childUsage?: unknown): number | null {
  const of = (u: unknown) => (isRecord(u) && typeof u.factory_credits === 'number' && Number.isFinite(u.factory_credits) ? u.factory_credits : null);
  const own = of(usage);
  const child = of(childUsage);
  return own === null && child === null ? null : (own ?? 0) + (child ?? 0);
}

/** Reads `droid exec -o json` output: `{ is_error, result, session_id, usage, ... }`. */
export function parseDroidOutput(stdout: string): DroidResult | null {
  let payload = extractJson(stdout);
  if (Array.isArray(payload)) payload = payload.findLast((p) => isRecord(p) && ('result' in p || 'is_error' in p));
  if (!isRecord(payload) || !('result' in payload || 'is_error' in payload)) return null;
  const result = typeof payload.result === 'string' ? payload.result : payload.result == null ? '' : JSON.stringify(payload.result);
  return {
    isError: payload.is_error === true || payload.subtype === 'error',
    result,
    sessionId: typeof payload.session_id === 'string' ? payload.session_id : null,
    usage: payload.usage ?? null,
    durationMs: typeof payload.duration_ms === 'number' ? payload.duration_ms : null,
    credits: factoryCredits(payload.usage, payload.child_usage),
  };
}

/** The `Summary:` line the elf was asked to end with, else its last non-empty line. */
export function summarizeDroidResult(result: string): string {
  const lines = result
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^```/.test(l));
  const summary = lines.findLast((l) => /^\**summary\**\s*:/i.test(l.replace(/^[-*#>\s]+/, '')));
  const chosen = summary ? summary.replace(/^[-*#>\s]*\**summary\**\s*:\**\s*/i, '') : (lines.at(-1) ?? '');
  return oneLine(chosen.replace(/\*\*/g, ''), 280) || 'The elf finished without a summary.';
}

export interface RunDroidOptions {
  droidPath: string;
  cwd: string;
  modelId: string;
  promptFile: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export function droidArgs(opts: Pick<RunDroidOptions, 'cwd' | 'modelId' | 'promptFile'>): string[] {
  return ['exec', '--auto', 'medium', '--cwd', opts.cwd, '-m', opts.modelId, '-o', 'json', '-f', opts.promptFile];
}

export async function runDroid(execFn: ExecFn, opts: RunDroidOptions): Promise<DroidResult> {
  const res = await execFn(opts.droidPath, droidArgs(opts), { cwd: opts.cwd, timeoutMs: opts.timeoutMs, signal: opts.signal });
  if (res.aborted) throw new Error('The droid session was stopped');
  if (res.timedOut) throw new Error(`The droid session timed out after ${Math.round(opts.timeoutMs / 60_000)} minutes`);
  const parsed = parseDroidOutput(res.stdout);
  if (!parsed) {
    throw new Error(`droid exec exited with code ${res.code} and no JSON result: ${tail(res.stderr || res.stdout, 6, 600)}`);
  }
  if (parsed.isError) throw new Error(`The droid session reported an error: ${oneLine(parsed.result, 400)}`);
  return parsed;
}
