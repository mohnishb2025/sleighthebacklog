import type { ExecFn, ExecResult } from './exec.ts';
import { tail } from './log.ts';
import { isRecord, parseDurationMs, str } from './util.ts';

export class BoardError extends Error {
  readonly reason: string;
  readonly exitCode: number | null;
  readonly payload: unknown;

  constructor(reason: string, message: string, exitCode: number | null = null, payload?: unknown) {
    super(message);
    this.name = 'BoardError';
    this.reason = reason;
    this.exitCode = exitCode;
    this.payload = payload;
  }
}

export function isBoardError(err: unknown, ...reasons: string[]): err is BoardError {
  return err instanceof BoardError && (reasons.length === 0 || reasons.includes(err.reason));
}

export interface BoardTask {
  state: string;
  owner: string | null;
  needs: string[];
  epoch: number | null;
  claim: unknown;
  result: string | null;
  reason: string | null;
}

export interface BoardMessage {
  id: string;
  channel: string | null;
  text: string;
  thread: string | null;
  re: string | null;
  labels: Record<string, string>;
  by: { actor: string | null; profile: string | null };
  task: BoardTask | null;
  createdAt: string | null;
}

export interface BoardThread {
  message: BoardMessage;
  replies: BoardMessage[];
}

/** Finds the JSON document in CLI output, tolerating banner or hint lines around it. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    // fall through
  }
  const lines = trimmed.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim() ?? '';
    if (line.startsWith('{') || line.startsWith('[')) {
      try {
        return JSON.parse(line);
      } catch {
        // keep looking
      }
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      // not JSON
    }
  }
  return undefined;
}

const KNOWN_REASONS = /\b(not_logged_in|claim_lost|task_claimed|task_finished|already_a_task|newer_message|not_found|forbidden)\b/;

export function errorFromPayload(payload: unknown, exitCode: number | null = null): BoardError | null {
  if (!isRecord(payload)) return null;
  const nested = isRecord(payload.error) ? payload.error : null;
  if (payload.status !== 'error' && !nested) return null;
  const source = nested ?? payload;
  const reason = str(source.reason) ?? str(source.code) ?? str(payload.reason) ?? 'unknown_error';
  const detail = str(source.message) ?? str(payload.message) ?? (typeof payload.error === 'string' ? payload.error : null);
  return new BoardError(reason, detail ? `Board error ${reason}: ${detail}` : `Board error ${reason}`, exitCode, payload);
}

/** Parses `vercel board ... --json` output; throws `BoardError` for error payloads and failed runs. */
export function parseBoardOutput(result: Pick<ExecResult, 'code' | 'stdout' | 'stderr'>): unknown {
  const payload = extractJson(result.stdout) ?? extractJson(result.stderr);
  const err = payload === undefined ? null : errorFromPayload(payload, result.code);
  if (err) throw err;
  if (result.code !== 0) {
    const out = `${result.stderr}\n${result.stdout}`;
    const reason = KNOWN_REASONS.exec(out)?.[1] ?? 'cli_error';
    throw new BoardError(reason, `vercel board exited with code ${result.code}: ${tail(out, 5, 400)}`, result.code, payload);
  }
  if (payload === undefined) throw new BoardError('invalid_json', 'vercel board printed no JSON', result.code);
  return payload;
}

function parseTask(raw: Record<string, unknown>): BoardTask {
  const needs = Array.isArray(raw.needs)
    ? raw.needs.map((n) => (typeof n === 'string' ? n : isRecord(n) ? str(n.id) : null)).filter((n): n is string => !!n)
    : [];
  return {
    state: str(raw.state) ?? 'unknown',
    owner: str(raw.owner),
    needs,
    epoch: typeof raw.epoch === 'number' ? raw.epoch : null,
    claim: raw.claim ?? null,
    result: str(raw.result),
    reason: str(raw.reason),
  };
}

export function toMessage(raw: unknown): BoardMessage | null {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null;
  const labels: Record<string, string> = {};
  if (isRecord(raw.labels)) {
    for (const [k, v] of Object.entries(raw.labels)) {
      if (v !== null && v !== undefined) labels[k] = String(v);
    }
  }
  const by = isRecord(raw.by) ? raw.by : {};
  const task = isRecord(raw.task) ? parseTask(raw.task) : null;
  if (task && task.state === 'unknown' && labels['board.task']) task.state = labels['board.task'];
  return {
    id: raw.id,
    channel: str(raw.channel),
    text: str(raw.text) ?? '',
    thread: str(raw.thread),
    re: str(raw.re),
    labels,
    by: { actor: str(by.actor), profile: str(by.profile) },
    task,
    createdAt: str(raw.createdAt),
  };
}

/** Pulls the message out of the payload shapes the CLI prints: `{task}`, `{message}`, `{tasks:[...]}` or a bare message. */
export function findMessage(payload: unknown): BoardMessage | null {
  if (!isRecord(payload)) return null;
  for (const key of ['task', 'message', 'claimed', 'reply']) {
    const value = payload[key];
    if (isRecord(value) && typeof value.id === 'string') return toMessage(value);
  }
  if (Array.isArray(payload.tasks) && payload.tasks.length > 0) {
    const first: unknown = payload.tasks[0];
    return isRecord(first) && isRecord(first.message) ? toMessage(first.message) : toMessage(first);
  }
  return typeof payload.id === 'string' ? toMessage(payload) : null;
}

export function parseThread(payload: unknown): BoardThread {
  const message = findMessage(payload);
  if (!message) throw new BoardError('invalid_json', 'Board thread JSON has no message');
  const replies =
    isRecord(payload) && Array.isArray(payload.replies)
      ? payload.replies.map(toMessage).filter((m): m is BoardMessage => m !== null)
      : [];
  return { message, replies };
}

/** True when the task's claim names this profile (actor `<user>+<profile>` or `profile` field). */
export function isClaimedBy(task: BoardTask | null, profile: string): boolean {
  if (!task || task.state !== 'claimed' || task.claim === null) return false;
  const json = JSON.stringify(task.claim);
  return json.includes(`+${profile}"`) || json.includes(`"profile":"${profile}"`);
}

const NOTHING_READY = /no.?ready|nothing|no_tasks?\b|none|empty|timeout|timed_out/i;

export function labelArgs(labels: Record<string, string> = {}): string[] {
  return Object.entries(labels).flatMap(([k, v]) => ['--label', `${k}=${v}`]);
}

/** Keeps free text from being read as a CLI flag. */
function positional(text: string): string {
  return text.startsWith('-') ? `\u200b${text}` : text;
}

export type BoardRunner = (args: string[], opts: { timeoutMs: number; signal?: AbortSignal }) => Promise<ExecResult>;

export interface ProfileOption {
  as?: string;
}

export interface ReplyOptions extends ProfileOption {
  labels?: Record<string, string>;
  attach?: string[];
}

export interface ListTasksOptions {
  state?: string;
  label?: string;
  limit?: number;
}

/** Task roots from `vercel board tasks <channel> --json` (`{ tasks: [{ message, replies }] }`), oldest first. */
export function parseTaskList(payload: unknown): BoardMessage[] {
  const entries: unknown[] = Array.isArray(payload) ? payload : isRecord(payload) && Array.isArray(payload.tasks) ? payload.tasks : [];
  const tasks = entries
    .map((e) => (isRecord(e) && isRecord(e.message) ? toMessage(e.message) : toMessage(e)))
    .filter((m): m is BoardMessage => m !== null);
  return tasks
    .map((t, i) => ({ t, i, at: t.createdAt ? Date.parse(t.createdAt) : NaN }))
    .sort((a, b) => (Number.isNaN(a.at) || Number.isNaN(b.at) || a.at === b.at ? a.i - b.i : a.at - b.at))
    .map((x) => x.t);
}

export interface ClaimReadyOptions {
  as: string;
  label?: string;
  wait?: string;
  lease?: string;
  signal?: AbortSignal;
}

export function createBoardRunner(execFn: ExecFn, scope: string | null): BoardRunner {
  return (args, opts) =>
    execFn('vercel', ['board', ...args, ...(scope ? ['--scope', scope] : [])], {
      timeoutMs: opts.timeoutMs,
      signal: opts.signal,
      env: { NO_COLOR: '1', FORCE_COLOR: '0' },
    });
}

const TRANSIENT_TEXT = /ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|socket hang up|fetch failed|network|TLS|5\d\d /i;

/** True for failures worth retrying: timeouts and network-level errors, never task-state errors. */
export function isTransientBoardError(err: unknown): boolean {
  if (!(err instanceof BoardError)) return false;
  if (err.reason === 'timeout') return true;
  return err.reason === 'cli_error' && TRANSIENT_TEXT.test(err.message);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Claims are never retried, so they get a long single try (see `Board.call`). */
const CLAIM_TIMEOUT_MS = 180_000;

export class Board {
  private readonly runner: BoardRunner;
  private readonly timeoutMs: number;
  private readonly lease: string | undefined;
  private readonly retryDelaysMs: number[];

  constructor(runner: BoardRunner, options: { timeoutMs?: number; lease?: string; retryDelaysMs?: number[] } = {}) {
    this.runner = runner;
    this.timeoutMs = options.timeoutMs ?? 45_000;
    this.lease = options.lease;
    this.retryDelaysMs = options.retryDelaysMs ?? [3_000, 8_000];
  }

  /**
   * Runs one CLI call, retrying timeouts and network errors (one try per entry in `retryDelaysMs`, plus the first).
   * Claims pass `noRetry`: the CLI stores the claim's token locally, so a claim call cut off by a timeout leaves a
   * claim on Board that no later call can complete. Claims get one long try instead.
   */
  private async call(args: string[], opts: { timeoutMs?: number; signal?: AbortSignal; noRetry?: boolean } = {}): Promise<unknown> {
    if (opts.noRetry) return this.callOnce(args, { ...opts, timeoutMs: Math.max(opts.timeoutMs ?? this.timeoutMs, CLAIM_TIMEOUT_MS) });
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.callOnce(args, opts);
      } catch (err) {
        const delay = this.retryDelaysMs[attempt];
        if (delay === undefined || !isTransientBoardError(err) || opts.signal?.aborted) throw err;
        await sleep(delay);
      }
    }
  }

  private async callOnce(args: string[], opts: { timeoutMs?: number; signal?: AbortSignal }): Promise<unknown> {
    const res = await this.runner([...args, '--json'], { timeoutMs: opts.timeoutMs ?? this.timeoutMs, signal: opts.signal });
    if (res.aborted) throw new BoardError('aborted', 'Board call was stopped');
    if (res.timedOut) throw new BoardError('timeout', `Board call timed out: vercel board ${args[0] ?? ''} ${args[1] ?? ''}`.trim());
    return parseBoardOutput(res);
  }

  private async callMessage(args: string[], opts: { noRetry?: boolean } = {}): Promise<BoardMessage> {
    const payload = await this.call(args, opts);
    const message = findMessage(payload);
    if (!message) throw new BoardError('invalid_json', `No message in Board output for: ${args.slice(0, 2).join(' ')}`);
    return message;
  }

  private static as(opts?: ProfileOption): string[] {
    return opts?.as ? ['--as', opts.as] : [];
  }

  createTask(channel: string, text: string, labels: Record<string, string> = {}): Promise<BoardMessage> {
    return this.callMessage(['tasks', 'create', channel, positional(text), ...labelArgs(labels)]);
  }

  async setNeeds(taskId: string, needIds: string[]): Promise<BoardMessage | null> {
    const args = needIds.length > 0 ? ['tasks', 'needs', taskId, ...needIds] : ['tasks', 'needs', taskId, '--none'];
    return findMessage(await this.call(args));
  }

  reply(id: string, text: string, opts: ReplyOptions = {}): Promise<BoardMessage> {
    const attach = (opts.attach ?? []).flatMap((f) => ['--attach', f]);
    return this.callMessage(['reply', id, positional(text), ...Board.as(opts), ...labelArgs(opts.labels), ...attach]);
  }

  claim(id: string, opts: ProfileOption & { lease?: string }): Promise<BoardMessage> {
    const lease = opts.lease ?? this.lease;
    return this.callMessage(['tasks', 'claim', id, ...Board.as(opts), ...(lease ? ['--lease', lease] : [])], { noRetry: true });
  }

  /** Claims the oldest ready task, or returns null when none is ready. */
  async claimReady(channel: string, opts: ClaimReadyOptions): Promise<BoardMessage | null> {
    const lease = opts.lease ?? this.lease;
    const args = [
      'tasks',
      'claim',
      channel,
      '--ready',
      '--as',
      opts.as,
      ...(opts.label ? ['--label', opts.label] : []),
      ...(opts.wait ? ['--wait', opts.wait] : []),
      ...(lease ? ['--lease', lease] : []),
    ];
    const timeoutMs = this.timeoutMs + (opts.wait ? parseDurationMs(opts.wait) : 0);
    try {
      const payload = await this.call(args, { timeoutMs, signal: opts.signal, noRetry: true });
      return findMessage(payload);
    } catch (err) {
      if (err instanceof BoardError && NOTHING_READY.test(err.reason)) return null;
      throw err;
    }
  }

  async listTasks(channel: string, opts: ListTasksOptions = {}): Promise<BoardMessage[]> {
    const args = [
      'tasks',
      channel,
      ...(opts.state ? ['--state', opts.state] : []),
      ...(opts.label ? ['--label', opts.label] : []),
      ...(opts.limit ? ['--limit', String(opts.limit)] : []),
    ];
    return parseTaskList(await this.call(args));
  }

  async renew(id: string, opts: ProfileOption & { lease?: string } = {}): Promise<void> {
    const lease = opts.lease ?? this.lease;
    await this.call(['tasks', 'renew', id, ...Board.as(opts), ...(lease ? ['--lease', lease] : [])]);
  }

  async release(id: string, opts: ProfileOption = {}): Promise<void> {
    await this.call(['tasks', 'release', id, ...Board.as(opts)]);
  }

  async complete(id: string, result: string, opts: ProfileOption = {}): Promise<BoardMessage | null> {
    return findMessage(await this.call(['tasks', 'complete', id, positional(result), ...Board.as(opts)]));
  }

  async fail(id: string, reason: string, opts: ProfileOption = {}): Promise<BoardMessage | null> {
    return findMessage(await this.call(['tasks', 'fail', id, positional(reason), ...Board.as(opts)]));
  }

  async block(id: string, reason: string, opts: ProfileOption = {}): Promise<BoardMessage | null> {
    return findMessage(await this.call(['tasks', 'block', id, positional(reason), ...Board.as(opts)]));
  }

  async read(id: string): Promise<BoardThread> {
    return parseThread(await this.call(['read', id]));
  }
}
