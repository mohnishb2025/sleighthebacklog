// What the keeper looks at and how it judges it. Pure functions over data the CLI fetches, so they can be tested.
import type { WorkshopState } from '../../krampus/src/chat.ts';

export type Status = 'ok' | 'warn' | 'fail';

export interface Check {
  name: string;
  status: Status;
  detail: string;
}

/** One `vercel daemons instances ls --json` entry. */
export interface DaemonInstance {
  id: string;
  daemon: string;
  region: string;
  startedAt: string;
  lastCheckedAt?: string;
  alive: boolean;
  memoryMiB?: number;
}

export const EXPECTED_DAEMONS = ['head-elf', 'krampus'] as const;
/** A toy in a working state with no update for this long is reported as stuck. */
export const STALE_TOY_MS = 12 * 60 * 60_000;
/** States a toy can rest in for good. */
const RESTING = new Set(['shipped', 'failed']);

export function hoursAgo(iso: string | undefined | null, now: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? (now - t) / 3_600_000 : null;
}

function duration(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${Math.round(hours / 24)} d`;
}

/** A site answered, with the status code and whether the page has the text it should. */
export function siteCheck(name: string, status: number | null, body: string, mustContain: string, error?: string): Check {
  if (status === null) return { name, status: 'fail', detail: `no answer (${error ?? 'network error'})` };
  if (status !== 200) return { name, status: 'fail', detail: `HTTP ${status}` };
  if (!body.includes(mustContain)) return { name, status: 'fail', detail: `HTTP 200, but the page does not mention "${mustContain}"` };
  return { name, status: 'ok', detail: 'HTTP 200' };
}

export interface DaemonAssessment {
  checks: Check[];
  /** Instances the keeper should restart: present but not alive. */
  restart: DaemonInstance[];
}

/** Each expected daemon needs at least one live instance. Dead ones are restarted; missing ones only reported. */
export function assessDaemons(instances: DaemonInstance[], now: number): DaemonAssessment {
  const checks: Check[] = [];
  const restart: DaemonInstance[] = [];
  for (const name of EXPECTED_DAEMONS) {
    const mine = instances.filter((i) => i.daemon === name);
    const live = mine.filter((i) => i.alive);
    restart.push(...mine.filter((i) => !i.alive));
    if (mine.length === 0) {
      checks.push({ name: `daemon ${name}`, status: 'fail', detail: 'no instances (scaled to 0, or the deployment has no daemon)' });
    } else if (live.length === 0) {
      checks.push({ name: `daemon ${name}`, status: 'fail', detail: `${mine.length} instance(s), none alive` });
    } else {
      const up = Math.min(...live.map((i) => hoursAgo(i.startedAt, now) ?? Infinity));
      const mem = live[0]?.memoryMiB ? `, ${live[0].memoryMiB / 1024} GiB` : '';
      checks.push({ name: `daemon ${name}`, status: 'ok', detail: `alive, up ${Number.isFinite(up) ? duration(up) : '?'}${mem}` });
    }
  }
  return { checks, restart };
}

/** Error lines in the daemon logs: a few are normal (a model hiccup), many in a row mean a loop is failing. */
export function logCheck(errorLines: string[], windowHours: number): Check {
  const n = errorLines.length;
  if (n === 0) return { name: 'daemon logs', status: 'ok', detail: `no errors in ${windowHours} h` };
  const sample = errorLines[0]?.slice(0, 160) ?? '';
  return { name: 'daemon logs', status: n >= 10 ? 'warn' : 'ok', detail: `${n} error line(s) in ${windowHours} h; latest: ${sample}` };
}

export interface ToyWithTimes {
  title: string;
  state: string;
  createdAt: string;
  updatedAt?: string | null;
  shippedAt?: string | null;
  cost?: { total: number } | null;
  verdicts?: { verdict: string }[];
}

/** Toys sitting in a working state with no update for `STALE_TOY_MS`. */
export function staleToys(toys: ToyWithTimes[], now: number): ToyWithTimes[] {
  return toys.filter((t) => !RESTING.has(t.state) && (hoursAgo(t.updatedAt ?? t.createdAt, now) ?? 0) * 3_600_000 >= STALE_TOY_MS);
}

export function toyCheck(toys: ToyWithTimes[], now: number): Check {
  const stuck = staleToys(toys, now);
  if (stuck.length === 0) return { name: 'toys', status: 'ok', detail: 'nothing stuck' };
  const list = stuck.map((t) => `${t.title} (${t.state}, ${duration(hoursAgo(t.updatedAt ?? t.createdAt, now) ?? 0)} quiet)`).join('; ');
  return { name: 'toys', status: 'warn', detail: `stuck: ${list}` };
}

export interface DayNumbers {
  wished: number;
  shipped: string[];
  catches: number;
  credits: number;
}

/** What happened in the `hours` before `now`, from the dashboard's toys. */
export function lastDay(toys: ToyWithTimes[], now: number, hours = 24): DayNumbers {
  const within = (iso: string | null | undefined) => {
    const h = hoursAgo(iso, now);
    return h !== null && h >= 0 && h <= hours;
  };
  const wishedToday = toys.filter((t) => within(t.createdAt));
  return {
    wished: wishedToday.length,
    shipped: toys.filter((t) => t.state === 'shipped' && within(t.shippedAt ?? t.updatedAt)).map((t) => t.title),
    catches: toys.filter((t) => within(t.updatedAt)).reduce((n, t) => n + (t.verdicts ?? []).filter((v) => v.verdict === 'BROKEN').length, 0),
    credits: wishedToday.reduce((n, t) => n + (t.cost?.total ?? 0), 0),
  };
}

export function overall(checks: Check[]): Status {
  if (checks.some((c) => c.status === 'fail')) return 'fail';
  if (checks.some((c) => c.status === 'warn')) return 'warn';
  return 'ok';
}

const ICON: Record<Status, string> = { ok: '✅', warn: '⚠️', fail: '❌' };
const COLOR: Record<Status, number> = { ok: 0x2e8b57, warn: 0xe67e22, fail: 0xc0392b };

export function formatCredits(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

export function checkLines(checks: Check[]): string {
  return checks.map((c) => `${ICON[c.status]} **${c.name}**: ${c.detail}`).join('\n');
}

export interface ReportInput {
  checks: Check[];
  actions: string[];
  diagnosis: string | null;
  state: WorkshopState | null;
  now: number;
  workshopUrl: string;
  runUrl: string | null;
}

interface Embed {
  title: string;
  url?: string;
  color: number;
  description: string;
  fields: { name: string; value: string; inline?: boolean }[];
  footer?: { text: string };
}

/** Discord webhook body, without mentions. Discord caps field values at 1024 characters. */
export interface KeeperMessage {
  embeds: Embed[];
  allowed_mentions: { parse: string[] };
}

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/** The once-a-day report: health, the last 24 hours, the gold table. */
export function dailyReport(input: ReportInput): KeeperMessage {
  const status = overall(input.checks);
  const toys = (input.state?.toys ?? []) as ToyWithTimes[];
  const day = lastDay(toys, input.now);
  const metrics = (input.state?.metrics ?? {}) as Record<string, number | undefined>;
  const roster = (input.state?.roster ?? []).map((r) => `${r.elf} ${r.gold}g`).join(' · ') || 'no gold yet';
  const fields = [
    { name: 'Health', value: clip(checkLines(input.checks), 1024) },
    {
      name: 'Last 24 hours',
      value: clip(
        [
          `Wishes: ${day.wished}`,
          `Shipped: ${day.shipped.length ? day.shipped.join(', ') : 'none'}`,
          `Krampus catches: ${day.catches}`,
          `Factory credits on new wishes: ${formatCredits(day.credits)}`,
        ].join('\n'),
        1024,
      ),
    },
    {
      name: 'All time',
      value: `${metrics.shipped ?? '?'} shipped · ${metrics.krampusCatches ?? '?'} catches · ${formatCredits(Number(metrics.creditsUsed ?? 0))} credits`,
    },
    { name: 'Gold', value: clip(roster, 1024) },
  ];
  if (input.actions.length) fields.push({ name: 'Fixed', value: clip(input.actions.join('\n'), 1024) });
  if (input.diagnosis) fields.push({ name: 'Droid diagnosis', value: clip(input.diagnosis, 1024) });
  const date = new Date(input.now).toISOString().slice(0, 10);
  return {
    embeds: [
      {
        title: `${ICON[status]} Night Workshop daily report, ${date}`,
        url: input.workshopUrl,
        color: COLOR[status],
        description: status === 'ok' ? 'Everything is running.' : 'Something needs a look.',
        fields,
        ...(input.runUrl ? { footer: { text: `Keeper run: ${input.runUrl}` } } : {}),
      },
    ],
    allowed_mentions: { parse: [] },
  };
}

/** The alert sent from a scheduled check that found a problem. */
export function alertMessage(input: ReportInput): KeeperMessage {
  const status = overall(input.checks);
  const fields = [{ name: 'Checks', value: clip(checkLines(input.checks), 1024) }];
  if (input.actions.length) fields.push({ name: 'Fixed', value: clip(input.actions.join('\n'), 1024) });
  if (input.diagnosis) fields.push({ name: 'Droid diagnosis', value: clip(input.diagnosis, 1024) });
  return {
    embeds: [
      {
        title: `${ICON[status]} Night Workshop keeper: ${status === 'fail' ? 'something is down' : 'something looks off'}`,
        url: input.runUrl ?? input.workshopUrl,
        color: COLOR[status],
        description: 'The scheduled check found a problem.',
        fields,
      },
    ],
    allowed_mentions: { parse: [] },
  };
}

/** The prompt for the diagnosis droid: the failed checks and the log tail, nothing else. */
export function diagnosisPrompt(checks: Check[], logTail: string[], actions: string[]): string {
  return [
    'You are the on-call engineer for the Night Workshop, a set of AI agents on Vercel:',
    '- Head Elf (a Vercel Daemon) turns wishes on a Vercel Board into pull requests built by Factory droids.',
    '- Krampus (a Vercel Daemon) playtests each preview in a Vercel Sandbox and merges or sends the toy back.',
    '- The game (sleigh-run) and the dashboard (night-workshop) are Vercel projects.',
    '',
    'A scheduled health check found problems. Read them and the recent daemon logs, then write a diagnosis in at',
    'most 6 short lines: what is wrong, the most likely cause, and the one thing a person should do next.',
    'Plain text, no Markdown headings. Do not run commands, do not edit files: answer from what is below.',
    '',
    'Checks:',
    ...checks.map((c) => `- [${c.status}] ${c.name}: ${c.detail}`),
    '',
    actions.length ? `Already done by the keeper:\n${actions.map((a) => `- ${a}`).join('\n')}\n` : '',
    'Recent daemon log lines (newest first):',
    ...logTail.map((l) => `  ${l}`),
  ].join('\n');
}
