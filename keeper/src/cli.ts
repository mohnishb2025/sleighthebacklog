// The Night Workshop keeper. Runs on a schedule (GitHub Actions, see .github/workflows/workshop-keeper.yml):
//   1. checks the game, the dashboard, both daemons, their logs, the Krampus sandboxes and the toys;
//   2. fixes what is safe to fix: restarts a daemon instance that is not alive, stops playtest sandboxes left running;
//   3. when something is down, asks a Factory droid to read the checks and logs and write a short diagnosis;
//   4. posts an alert to Discord when something is down, and a daily report when run with --report.
// Needs VERCEL_TOKEN, VERCEL_ORG_ID and VERCEL_PROJECT_ID (the daemons project). DISCORD_WEBHOOK_URL and
// FACTORY_API_KEY are optional. Secrets are never printed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Sandbox } from '@vercel/sandbox';
import { exec } from '../../head-elf/src/exec.ts';
import { log, logError, redact } from '../../head-elf/src/log.ts';
import { errorMessage, oneLine } from '../../head-elf/src/util.ts';
import { runTextDroid } from '../../head-elf/src/wishes.ts';
import { fetchState, type WorkshopState } from '../../krampus/src/chat.ts';
import { postToDiscord, type DiscordMessage } from '../../krampus/src/discord.ts';
import {
  alertMessage,
  assessDaemons,
  checkLines,
  dailyReport,
  diagnosisPrompt,
  logCheck,
  overall,
  siteCheck,
  toyCheck,
  type Check,
  type DaemonInstance,
  type ToyWithTimes,
} from './checks.ts';

const SCOPE = 'keeper';
const GAME_URL = process.env.GAME_URL?.trim() || 'https://sleigh-run-chi.vercel.app';
const WORKSHOP_URL = (process.env.WORKSHOP_URL?.trim() || 'https://night-workshop-rosy.vercel.app').replace(/\/+$/, '');
const LOG_WINDOW_HOURS = 6;
/** A playtest sandbox still running this long after it started has leaked (a run takes about a minute). */
const LEAKED_SANDBOX_MS = 30 * 60_000;
const DIAGNOSIS_MODEL = process.env.KEEPER_MODEL?.trim() || 'claude-sonnet-5';

interface Options {
  report: boolean;
  dryRun: boolean;
}

function parseArgs(argv: string[]): Options {
  const known = new Set(['--report', '--dry-run']);
  for (const a of argv) if (!known.has(a)) throw new Error(`unknown option ${a} (use --report and/or --dry-run)`);
  return { report: argv.includes('--report'), dryRun: argv.includes('--dry-run') };
}

async function fetchPage(url: string): Promise<{ status: number | null; body: string; error?: string }> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'follow' });
    return { status: res.status, body: await res.text() };
  } catch (err) {
    return { status: null, body: '', error: oneLine(errorMessage(err), 120) };
  }
}

async function vercel(args: string[], timeoutMs = 60_000) {
  return exec('vercel', args, { timeoutMs });
}

async function daemonInstances(): Promise<DaemonInstance[]> {
  const res = await vercel(['daemons', 'instances', 'ls', '--json']);
  if (res.code !== 0) throw new Error(`vercel daemons instances ls exited ${res.code}: ${oneLine(redact(res.stderr), 200)}`);
  const body = JSON.parse(res.stdout) as { instances?: DaemonInstance[] };
  return body.instances ?? [];
}

/** Daemon log lines from the last `hours`, newest first, as "time daemon-ish message". */
async function daemonLogs(hours: number): Promise<{ all: string[]; errors: string[] }> {
  const res = await vercel(['logs', '--since', `${hours}h`, '--json', '-n', '1000', '-q', 'source:daemon'], 90_000);
  if (res.code !== 0) throw new Error(`vercel logs exited ${res.code}: ${oneLine(redact(res.stderr), 200)}`);
  const all: string[] = [];
  const errors: string[] = [];
  for (const line of res.stdout.split('\n')) {
    if (!line.trim()) continue;
    let rec: { type?: string; data?: { timestamp?: string; level?: string; message?: string } };
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec.type !== 'log' || !rec.data) continue;
    const text = `${rec.data.timestamp ?? ''} ${oneLine(redact(String(rec.data.message ?? '')), 300)}`;
    all.push(text);
    if (rec.data.level === 'error' || rec.data.level === 'fatal' || / ERROR /.test(text)) errors.push(text);
  }
  return { all, errors };
}

interface SandboxSweep {
  checks: Check[];
  actions: string[];
}

/** The base sandbox should exist; playtest forks should not outlive their run. Leaked forks are stopped and deleted. */
async function sweepSandboxes(now: number, dryRun: boolean): Promise<SandboxSweep> {
  const checks: Check[] = [];
  const actions: string[] = [];
  const bases = (await (await Sandbox.list({ tags: { kind: 'base' } })).toArray()).filter((s) => s.name.startsWith('krampus-chromium-'));
  checks.push(
    bases.length
      ? { name: 'sandbox base', status: 'ok', detail: bases.map((b) => b.name).join(', ') }
      : { name: 'sandbox base', status: 'warn', detail: 'missing; Krampus builds it on the next playtest (about a minute)' },
  );
  const forks = await (await Sandbox.list({ tags: { kind: 'playtest' } })).toArray();
  const leaked = forks.filter((s) => ['running', 'pending'].includes(s.status) && now - s.createdAt > LEAKED_SANDBOX_MS);
  for (const s of leaked) {
    if (dryRun) {
      actions.push(`would stop leaked playtest sandbox ${s.name}`);
      continue;
    }
    try {
      const box = await Sandbox.get({ name: s.name });
      await box.stop().catch(() => undefined);
      await box.delete({ deleteOrphanSnapshots: true });
      actions.push(`stopped leaked playtest sandbox ${s.name}`);
    } catch (err) {
      actions.push(`could not stop leaked sandbox ${s.name}: ${oneLine(errorMessage(err), 120)}`);
    }
  }
  const running = forks.filter((s) => ['running', 'pending'].includes(s.status)).length - leaked.length;
  checks.push({ name: 'playtest sandboxes', status: 'ok', detail: `${running} running now, ${leaked.length} leaked` });
  return { checks, actions };
}

function droidPath(): string | null {
  const fromEnv = process.env.KEEPER_DROID_PATH?.trim();
  if (fromEnv) return fromEnv;
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    for (const name of ['droid', 'droid.exe', 'droid.cmd']) {
      const p = path.join(dir, name);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

async function diagnose(checks: Check[], logTail: string[], actions: string[]): Promise<string | null> {
  const droid = droidPath();
  if (!process.env.FACTORY_API_KEY || !droid) {
    log(SCOPE, 'skipping the droid diagnosis (no FACTORY_API_KEY or no droid on PATH)');
    return null;
  }
  try {
    const { text, credits } = await runTextDroid(exec, {
      droidPath: droid,
      model: DIAGNOSIS_MODEL,
      prompt: diagnosisPrompt(checks, logTail.slice(0, 80), actions),
      workDir: path.join(os.tmpdir(), 'keeper-diagnosis'),
      timeoutMs: 5 * 60_000,
    });
    log(SCOPE, `droid diagnosis written${credits ? ` (${credits} Factory credits)` : ''}`);
    return text;
  } catch (err) {
    logError(SCOPE, `droid diagnosis failed: ${errorMessage(err)}`);
    return null;
  }
}

function runUrl(): string | null {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id } = process.env;
  return server && repo && id ? `${server}/${repo}/actions/runs/${id}` : null;
}

function writeStepSummary(markdown: string): void {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) fs.appendFileSync(file, `${markdown}\n`);
}

async function main(argv: string[]): Promise<number> {
  const opts = parseArgs(argv);
  const now = Date.now();
  const checks: Check[] = [];
  const actions: string[] = [];
  let logTail: string[] = [];

  const [game, board] = await Promise.all([fetchPage(GAME_URL), fetchPage(WORKSHOP_URL)]);
  checks.push(siteCheck('game', game.status, game.body, 'Sleigh Run', game.error));
  checks.push(siteCheck('dashboard', board.status, board.body, 'Night Workshop', board.error));

  let state: WorkshopState | null = null;
  try {
    state = await fetchState(WORKSHOP_URL);
    checks.push(toyCheck(state.toys as ToyWithTimes[], now));
  } catch (err) {
    checks.push({ name: 'dashboard data', status: 'fail', detail: oneLine(errorMessage(err), 160) });
  }

  const vercelReady = Boolean(process.env.VERCEL_TOKEN && process.env.VERCEL_ORG_ID && process.env.VERCEL_PROJECT_ID);
  if (!vercelReady) {
    checks.push({ name: 'daemons, logs, sandboxes', status: 'warn', detail: 'skipped: set VERCEL_TOKEN (and VERCEL_ORG_ID, VERCEL_PROJECT_ID) to check them' });
  }

  if (vercelReady) try {
    const daemons = assessDaemons(await daemonInstances(), now);
    checks.push(...daemons.checks);
    for (const inst of daemons.restart) {
      if (opts.dryRun) {
        actions.push(`would restart ${inst.daemon} instance ${inst.id}`);
        continue;
      }
      const res = await vercel(['daemons', 'instances', 'restart', inst.id]);
      actions.push(res.code === 0 ? `restarted ${inst.daemon} instance ${inst.id}` : `could not restart ${inst.daemon} (${oneLine(redact(res.stderr), 120)})`);
    }
  } catch (err) {
    checks.push({ name: 'daemons', status: 'fail', detail: oneLine(errorMessage(err), 200) });
  }

  if (vercelReady) try {
    const logs = await daemonLogs(LOG_WINDOW_HOURS);
    logTail = logs.all;
    checks.push(logCheck(logs.errors, LOG_WINDOW_HOURS));
  } catch (err) {
    checks.push({ name: 'daemon logs', status: 'warn', detail: oneLine(errorMessage(err), 200) });
  }

  if (vercelReady) try {
    const sweep = await sweepSandboxes(now, opts.dryRun);
    checks.push(...sweep.checks);
    actions.push(...sweep.actions);
  } catch (err) {
    checks.push({ name: 'sandboxes', status: 'warn', detail: oneLine(errorMessage(err), 200) });
  }

  const status = overall(checks);
  console.log(checkLines(checks).replace(/\*\*/g, ''));
  for (const a of actions) console.log(`fixed: ${a}`);
  const diagnosis = status === 'fail' ? await diagnose(checks, logTail, actions) : null;
  if (diagnosis) console.log(`diagnosis:\n${diagnosis}`);

  const input = { checks, actions, diagnosis, state, now, workshopUrl: WORKSHOP_URL, runUrl: runUrl() };
  writeStepSummary([`## Keeper: ${status}`, '', checkLines(checks), '', ...actions.map((a) => `- fixed: ${a}`), diagnosis ? `\n**Droid diagnosis**\n\n${diagnosis}` : ''].join('\n'));

  const message = opts.report ? dailyReport(input) : status === 'fail' ? alertMessage(input) : null;
  const webhook = process.env.DISCORD_WEBHOOK_URL?.trim();
  if (message && webhook && !opts.dryRun) {
    try {
      await postToDiscord(webhook, message as unknown as DiscordMessage);
      log(SCOPE, `posted the ${opts.report ? 'daily report' : 'alert'} to Discord`);
    } catch (err) {
      logError(SCOPE, `could not post to Discord: ${errorMessage(err)}`);
    }
  } else if (message && opts.dryRun) {
    console.log(JSON.stringify(message, null, 2));
  }
  return status === 'fail' ? 1 : 0;
}

const args = process.argv.slice(2).filter((a) => a !== '--');
main(args).then(
  (code) => process.exit(code),
  (err: unknown) => {
    logError(SCOPE, errorMessage(err));
    process.exit(1);
  },
);
