// Runs inside a Vercel Sandbox: loads one playtest, plays the preview in headless Chromium and writes the verdict.
// Krampus bundles this file with esbuild (playwright stays external; the base sandbox has it installed), copies it
// into a fresh sandbox next to the playtest and a job file, runs it with node, then downloads the results.
// Nothing here sees Krampus's tokens: the sandbox gets only the preview URL and, at most, the preview bypass header.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { errorMessage, oneLine } from '../../head-elf/src/util.ts';
import { runPlaytest, type PlaytestFn } from './runner.ts';
import type { Verdict } from './verdict.ts';

/** What the host writes to job.json. */
export interface SandboxJob {
  previewUrl: string;
  prUrl: string | null;
  /** The transpiled playtest module (ESM, default export). */
  playtestFile: string;
  outDir: string;
  timeoutMs: number;
  /** True when the sandbox proxy adds the bypass header, so Chromium must accept the proxy's certificate. */
  brokered: boolean;
}

/** What the harness writes to `<outDir>/verdict.json`: the verdict plus anything a playtest left in `__krampusSample`. */
export type SandboxResult = Verdict & { sample?: unknown };

async function main(): Promise<void> {
  const jobFile = process.argv[2];
  if (!jobFile) throw new Error('usage: node harness.mjs <job.json>');
  const job = JSON.parse(fs.readFileSync(jobFile, 'utf8')) as SandboxJob;
  fs.mkdirSync(job.outDir, { recursive: true });
  const started = Date.now();

  let playtest: PlaytestFn;
  try {
    const mod = (await import(pathToFileURL(job.playtestFile).href)) as { default?: unknown };
    if (typeof mod.default !== 'function') throw new Error('the playtest has no default export function');
    playtest = mod.default as PlaytestFn;
  } catch (err) {
    const v: SandboxResult = {
      verdict: 'BROKEN',
      reason: 'the playtest script did not load',
      assertions: [{ name: 'playtest script loads', pass: false, detail: oneLine(errorMessage(err), 400) }],
      consoleErrors: [],
      gifPath: null,
      durationMs: Date.now() - started,
      previewUrl: job.previewUrl,
      prUrl: job.prUrl,
    };
    fs.writeFileSync(path.join(job.outDir, 'verdict.json'), JSON.stringify(v));
    return;
  }

  const v = await runPlaytest({
    previewUrl: job.previewUrl,
    prUrl: job.prUrl,
    playtest,
    outDir: job.outDir,
    timeoutMs: job.timeoutMs,
    ignoreHttpsErrors: job.brokered,
    bypassSecret: process.env.KRAMPUS_BYPASS || undefined,
  });
  const sample = (globalThis as { __krampusSample?: unknown }).__krampusSample;
  const result: SandboxResult = sample === undefined ? v : { ...v, sample };
  fs.writeFileSync(path.join(job.outDir, 'verdict.json'), JSON.stringify(result));
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(`[harness] ${errorMessage(err)}`);
    process.exit(1);
  },
);
