// Plays Krampus's playtests inside Vercel Sandbox microVMs instead of on the Krampus host.
//
// The playtest is code a droid wrote a minute ago. Run on the host, it would share a process with GH_TOKEN,
// FACTORY_API_KEY, VERCEL_TOKEN and the Discord bot token. In a sandbox it gets a throwaway VM with no tokens,
// a network that reaches only the preview, and nothing to keep: the VM is deleted after every run.
//
// One base sandbox holds Playwright and Chromium (installed once, snapshotted, never expires). Each run forks it,
// copies in the bundled harness, the transpiled playtest and a job file, runs `node harness.mjs`, downloads the
// verdict, the replay GIF and the key frames, and deletes the fork.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { Sandbox } from '@vercel/sandbox';
import * as esbuild from 'esbuild';
import { tail } from '../../head-elf/src/log.ts';
import { errorMessage, oneLine } from '../../head-elf/src/util.ts';
import type { SandboxJob, SandboxResult } from './sandbox-harness.ts';
import type { Verdict } from './verdict.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

/** The Playwright version Krampus uses; the base sandbox installs the same one. */
export const PLAYWRIGHT_VERSION: string = (require('playwright/package.json') as { version: string }).version;
/** Named after the Playwright version, so upgrading Playwright builds a new base instead of reusing a stale one. */
export const BASE_SANDBOX = `krampus-chromium-${PLAYWRIGHT_VERSION.replace(/\./g, '-')}`;
/** The default image's home is /vercel (user ubuntu); Krampus keeps everything in one folder under it. */
const WORK = '/vercel/krampus';
const BROWSERS = `${WORK}/ms-playwright`;
const RUN_DIR = `${WORK}/run`;
const OUT_DIR = `${RUN_DIR}/out`;
const VCPUS = 2;
/** Time the fork gets on top of the playtest's own budget: boot, file copies and downloads. */
const FORK_OVERHEAD_MS = 3 * 60_000;
const TAGS = { app: 'night-workshop', role: 'krampus' };

export type SandboxMode = 'on' | 'off';

/**
 * `KRAMPUS_SANDBOX=on|off`. Unset means on when Sandbox credentials exist: a Vercel OIDC token (Vercel Daemons
 * and `vercel env pull` provide one) or VERCEL_TOKEN with VERCEL_ORG_ID and VERCEL_PROJECT_ID.
 */
export function sandboxMode(env: NodeJS.ProcessEnv = process.env): SandboxMode {
  const raw = (env.KRAMPUS_SANDBOX ?? '').trim().toLowerCase();
  if (['on', '1', 'true', 'yes'].includes(raw)) return 'on';
  if (['off', '0', 'false', 'no'].includes(raw)) return 'off';
  const oidc = Boolean(env.VERCEL_OIDC_TOKEN || env.VERCEL_OIDC_TOKEN_FILE);
  const token = Boolean(env.VERCEL_TOKEN && (env.VERCEL_ORG_ID || env.VERCEL_TEAM_ID) && env.VERCEL_PROJECT_ID);
  return oidc || token ? 'on' : 'off';
}

/**
 * Who the fork may talk to: the preview's own host and nothing else (plus vercel.com, so a login redirect still
 * reads as "blocked by deployment protection" instead of a network error). With a bypass secret, the sandbox
 * proxy adds the `x-vercel-protection-bypass` header on the way out, so the secret never enters the VM.
 */
export function previewNetworkPolicy(previewUrl: string, bypassSecret?: string) {
  const host = new URL(previewUrl).hostname;
  const preview = bypassSecret ? [{ transform: [{ headers: { 'x-vercel-protection-bypass': bypassSecret } }] }] : [];
  return { allow: { [host]: preview, 'vercel.com': [], '*.vercel.com': [] } };
}

let harnessCache: string | null = null;

/** The harness and everything it imports as one ESM file; playwright stays external. */
export async function bundleHarness(): Promise<string> {
  if (harnessCache) return harnessCache;
  const out = await esbuild.build({
    entryPoints: [path.join(HERE, 'sandbox-harness.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['playwright', 'playwright-core'],
    write: false,
    logLevel: 'silent',
    // Bundled CommonJS dependencies (gifenc) still call require(); give ESM output one.
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  harnessCache = out.outputFiles[0]!.text;
  return harnessCache;
}

/** The droid writes TypeScript; node in the sandbox runs JavaScript. Types are stripped, nothing is bundled. */
export async function transpilePlaytest(source: string): Promise<string> {
  const out = await esbuild.transform(source, { loader: 'ts', format: 'esm', target: 'node22' });
  return out.code;
}

/** The state sample as a playtest, so it can run in a sandbox too. It leaves its result in `__krampusSample`. */
export const SAMPLE_STATE_PLAYTEST = `export default async function sample(_page, game) {
  await game.ready();
  await game.pause();
  await game.seed(42);
  const title = await game.state();
  for (let i = 0; i < 9; i++) {
    await game.press('Space');
    await game.step(20);
  }
  globalThis.__krampusSample = { titleScreen: title, afterAbout3sOfPlay: await game.state() };
  return [];
}
`;

function isNotFound(err: unknown): boolean {
  const status = (err as { response?: { status?: number } })?.response?.status;
  return status === 404 || /\b404\b|not[ _-]?found/i.test(errorMessage(err));
}

async function mustRun(sb: Sandbox, what: string, cmd: string, args: string[], opts: { sudo?: boolean; env?: Record<string, string> } = {}): Promise<void> {
  const res = await sb.runCommand({ cmd, args, cwd: WORK, sudo: opts.sudo, env: opts.env });
  if (res.exitCode !== 0) {
    const out = `${await res.stdout().catch(() => '')}\n${await res.stderr().catch(() => '')}`;
    throw new Error(`${what} failed (exit ${res.exitCode}): ${oneLine(tail(out, 600), 600)}`);
  }
}

let baseReady: Promise<void> | null = null;

/** Makes sure the base sandbox exists with a snapshot; builds it (about two minutes) the first time. */
export function ensureBase(log: (msg: string) => void): Promise<void> {
  baseReady ??= buildBaseIfMissing(log).catch((err) => {
    baseReady = null;
    throw err;
  });
  return baseReady;
}

async function buildBaseIfMissing(log: (msg: string) => void): Promise<void> {
  try {
    const existing = await Sandbox.get({ name: BASE_SANDBOX });
    if (existing.currentSnapshotId) return;
    // A base without a snapshot never finished building: start over.
    log(`base sandbox ${BASE_SANDBOX} has no snapshot, rebuilding it`);
    await existing.delete().catch(() => undefined);
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }
  log(`building base sandbox ${BASE_SANDBOX} (Playwright ${PLAYWRIGHT_VERSION} + Chromium, one time)`);
  const sb = await Sandbox.create({
    name: BASE_SANDBOX,
    persistent: true,
    snapshotExpiration: 0,
    keepLastSnapshots: { count: 1, expiration: 0 },
    timeout: 20 * 60_000,
    resources: { vcpus: VCPUS },
    tags: { ...TAGS, kind: 'base' },
  });
  try {
    const mk = await sb.runCommand('mkdir', ['-p', WORK]);
    if (mk.exitCode !== 0) throw new Error(`mkdir ${WORK} failed (exit ${mk.exitCode})`);
    await mustRun(sb, 'npm init', 'npm', ['init', '-y']);
    await mustRun(sb, 'npm install playwright', 'npm', ['install', '--no-audit', '--no-fund', `playwright@${PLAYWRIGHT_VERSION}`]);
    await mustRun(sb, 'playwright install-deps', 'npx', ['playwright', 'install-deps', 'chromium'], { sudo: true });
    await mustRun(sb, 'playwright install chromium', 'npx', ['playwright', 'install', 'chromium'], { env: { PLAYWRIGHT_BROWSERS_PATH: BROWSERS } });
    const stopped = await sb.stop();
    log(`base sandbox ready (snapshot ${stopped.snapshot?.id ?? 'saved'})`);
  } catch (err) {
    await sb.delete({ deleteOrphanSnapshots: true }).catch(() => undefined);
    throw err;
  }
}

export interface SandboxPlayOptions {
  previewUrl: string;
  prUrl: string | null;
  /** Playtest source (TypeScript or JavaScript) with a default export `(page, game) => assertions`. */
  source: string;
  /** Local folder for verdict.json, replay.gif and frames/. */
  outDir: string;
  bypassSecret?: string;
  timeoutMs?: number;
  log: (msg: string) => void;
}

function blocked(opts: SandboxPlayOptions, reason: string, started: number): SandboxResult {
  return { verdict: 'BLOCKED', reason, assertions: [], consoleErrors: [], gifPath: null, durationMs: Date.now() - started, previewUrl: opts.previewUrl, prUrl: opts.prUrl };
}

async function download(sb: Sandbox, remote: string, local: string): Promise<string | null> {
  try {
    const buf = await sb.readFileToBuffer({ path: remote });
    if (!buf) return null;
    fs.mkdirSync(path.dirname(local), { recursive: true });
    fs.writeFileSync(local, buf);
    return local;
  } catch {
    return null;
  }
}

/**
 * Plays one playtest in a fresh fork of the base sandbox. Sandbox trouble (no credentials, no capacity, a crash
 * before the verdict) comes back as BLOCKED, never as BROKEN: it says nothing about the toy.
 */
export async function playInSandbox(opts: SandboxPlayOptions): Promise<SandboxResult> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? 90_000;
  let sb: Sandbox | null = null;
  try {
    await ensureBase(opts.log);
    const [harness, playtest] = await Promise.all([bundleHarness(), transpilePlaytest(opts.source)]);
    sb = await Sandbox.fork({
      sourceSandbox: BASE_SANDBOX,
      persistent: false,
      timeout: timeoutMs + FORK_OVERHEAD_MS,
      resources: { vcpus: VCPUS },
      networkPolicy: previewNetworkPolicy(opts.previewUrl, opts.bypassSecret),
      tags: { ...TAGS, kind: 'playtest' },
    });
    opts.log(`sandbox ${sb.name} started (network: preview host only)`);
    const job: SandboxJob = {
      previewUrl: opts.previewUrl,
      prUrl: opts.prUrl,
      playtestFile: `${RUN_DIR}/playtest.mjs`,
      outDir: OUT_DIR,
      timeoutMs,
      brokered: Boolean(opts.bypassSecret),
    };
    await sb.writeFiles([
      { path: `${RUN_DIR}/harness.mjs`, content: Buffer.from(harness) },
      { path: `${RUN_DIR}/playtest.mjs`, content: Buffer.from(playtest) },
      { path: `${RUN_DIR}/job.json`, content: Buffer.from(JSON.stringify(job)) },
    ]);
    const res = await sb.runCommand({
      cmd: 'node',
      args: [`${RUN_DIR}/harness.mjs`, `${RUN_DIR}/job.json`],
      cwd: WORK,
      env: { PLAYWRIGHT_BROWSERS_PATH: BROWSERS },
    });
    const raw = await sb.readFileToBuffer({ path: `${OUT_DIR}/verdict.json` }).catch(() => null);
    if (!raw) {
      const out = `${await res.stdout().catch(() => '')}\n${await res.stderr().catch(() => '')}`;
      return blocked(opts, `the sandbox run ended without a verdict (exit ${res.exitCode}): ${oneLine(tail(out, 300), 300)}`, started);
    }
    const result = JSON.parse(raw.toString('utf8')) as SandboxResult;
    // Paths in the verdict point into the VM; bring the files home and point at the local copies.
    result.gifPath = result.gifPath ? await download(sb, result.gifPath, path.join(opts.outDir, 'replay.gif')) : null;
    if (result.keyFrames?.length) {
      const local = await Promise.all(result.keyFrames.map((f) => download(sb!, f, path.join(opts.outDir, 'frames', path.posix.basename(f)))));
      result.keyFrames = local.filter((f): f is string => Boolean(f));
    }
    return result;
  } catch (err) {
    return blocked(opts, `Vercel Sandbox: ${oneLine(errorMessage(err), 300)}`, started);
  } finally {
    if (sb) {
      const box = sb;
      await box.stop().catch(() => null);
      const cpuMs = box.activeCpuUsageMs;
      if (cpuMs !== undefined) opts.log(`sandbox ${box.name} used ${(cpuMs / 1000).toFixed(1)} s of CPU`);
      await box.delete({ deleteOrphanSnapshots: true }).catch(() => undefined);
    }
  }
}

/** `playInSandbox` with the result narrowed to a Verdict (the `sample` field dropped). */
export function asVerdict(result: SandboxResult): Verdict {
  const { sample: _sample, ...v } = result;
  return v;
}
