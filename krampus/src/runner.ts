import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { redact } from '../../head-elf/src/log.ts';
import { errorMessage, oneLine } from '../../head-elf/src/util.ts';
import { createGame, type Game } from './game.ts';
import { encodeGif, frameDelays } from './gif.ts';
import { testUrl } from './preview.ts';
import { computeVerdict, normalizeAssertions, type Assertion, type Verdict } from './verdict.ts';
import { pickEvenly } from './vision.ts';

export type PlaytestFn = (page: Page, game: Game) => Promise<unknown>;

export interface RunOptions {
  previewUrl: string;
  prUrl: string | null;
  playtest: PlaytestFn;
  /** Folder for `replay.gif`. */
  outDir: string;
  bypassSecret?: string;
  timeoutMs?: number;
  /** Accept the TLS certificate of a proxy in front of the preview (the Vercel Sandbox network proxy). */
  ignoreHttpsErrors?: boolean;
}

export const VIEWPORT = { width: 960, height: 540 };
export const GIF_SIZE = { width: 480, height: 270 };
const FRAME_INTERVAL_MS = 100;
const RECORD_CAP_MS = 8_000;
/** Kept back from the overall timeout so the GIF still gets encoded after a stuck playtest. */
const ENCODE_RESERVE_MS = 12_000;

/** How many replay frames are saved as stills for the vision check. */
export const KEY_FRAMES = 4;

/** Writes `count` evenly spaced frames as JPEGs into `dir` and returns their paths. */
function saveKeyFrames(frames: Frame[], dir: string, count = KEY_FRAMES): string[] {
  const picked = pickEvenly(frames, count);
  if (picked.length === 0) return [];
  fs.mkdirSync(dir, { recursive: true });
  return picked.map((f, i) => {
    const file = path.join(dir, `frame-${i + 1}.jpg`);
    fs.writeFileSync(file, f.jpeg);
    return file;
  });
}

/** Why a loaded page is not the game: Vercel login, SSO wall or an auth status. Null when it looks fine. */
export function blockedReason(status: number | null, finalUrl: string, title: string): string | null {
  if (status === 401 || status === 403) return `preview returned HTTP ${status} (Vercel deployment protection?)`;
  let host = '';
  let pathname = '';
  try {
    const u = new URL(finalUrl);
    host = u.hostname;
    pathname = u.pathname;
  } catch {
    // keep empty
  }
  if (/(^|\.)vercel\.com$/i.test(host) && /\/(login|sso|signup)/i.test(pathname)) return `preview redirected to a Vercel login page (${host}${pathname})`;
  if (/vercel/i.test(title) && /(log ?in|sign ?in|authenticat)/i.test(title)) return `preview shows a Vercel login page ("${oneLine(title, 80)}")`;
  return null;
}

interface Frame {
  jpeg: Buffer;
  at: number;
}

function startRecorder(page: Page) {
  const frames: Frame[] = [];
  const t0 = Date.now();
  let stopped = false;
  const loop = (async () => {
    while (!stopped && Date.now() - t0 < RECORD_CAP_MS) {
      const started = Date.now();
      try {
        frames.push({ jpeg: await page.screenshot({ type: 'jpeg', quality: 75 }), at: started - t0 });
      } catch {
        if (page.isClosed()) break;
      }
      const wait = FRAME_INTERVAL_MS - (Date.now() - started);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
  })();
  return {
    async stop(): Promise<Frame[]> {
      stopped = true;
      await loop;
      return frames;
    },
  };
}

/** Decodes and downscales screenshots in a blank browser page, so no image library is needed. */
async function framesToGif(browser: Browser, frames: Frame[], file: string): Promise<string | null> {
  if (frames.length === 0) return null;
  const page = await browser.newPage();
  try {
    const { width, height } = GIF_SIZE;
    const delays = frameDelays(frames.map((f) => f.at));
    const decoded = [];
    for (const [i, frame] of frames.entries()) {
      const b64 = await page.evaluate(
        async ({ src, w, h }) => {
          const g = globalThis as any;
          const img = new g.Image();
          img.src = src;
          await img.decode();
          const canvas = g.document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const data: Uint8ClampedArray = ctx.getImageData(0, 0, w, h).data;
          let s = '';
          for (let j = 0; j < data.length; j += 0x8000) s += String.fromCharCode(...data.subarray(j, j + 0x8000));
          return g.btoa(s) as string;
        },
        { src: `data:image/jpeg;base64,${frame.jpeg.toString('base64')}`, w: width, h: height },
      );
      decoded.push({ rgba: new Uint8Array(Buffer.from(b64, 'base64')), delayMs: delays[i] ?? FRAME_INTERVAL_MS });
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, encodeGif(decoded, width, height));
    return file;
  } finally {
    await page.close().catch(() => undefined);
  }
}

function timeout<T>(ms: number, value: () => T): { promise: Promise<T>; cancel(): void } {
  let timer: NodeJS.Timeout | undefined;
  const promise = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(value()), Math.max(0, ms));
  });
  return { promise, cancel: () => clearTimeout(timer) };
}

/** Opens `<previewUrl>?test=1` in headless Chromium, runs the playtest while recording, and returns the verdict. */
export async function runPlaytest(opts: RunOptions): Promise<Verdict> {
  const started = Date.now();
  const totalMs = opts.timeoutMs ?? 90_000;
  const consoleErrors: string[] = [];
  const base = { previewUrl: opts.previewUrl, prUrl: opts.prUrl };
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      ...(opts.ignoreHttpsErrors ? { ignoreHTTPSErrors: true } : {}),
      ...(opts.bypassSecret
        ? { extraHTTPHeaders: { 'x-vercel-protection-bypass': opts.bypassSecret, 'x-vercel-set-bypass-cookie': 'true' } }
        : {}),
    });
    // tsx/esbuild wraps named functions in __name(...); functions sent to page.evaluate carry that call into the
    // browser, where __name does not exist. A no-op shim keeps playtests from failing on Krampus's own script.
    await context.addInitScript({ content: 'globalThis.__name = globalThis.__name || ((fn) => fn);' });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(oneLine(redact(msg.text()), 500));
    });
    page.on('pageerror', (err) => consoleErrors.push(oneLine(redact(`Uncaught ${err.name}: ${err.message}`), 500)));

    let status: number | null = null;
    try {
      const res = await page.goto(testUrl(opts.previewUrl), { waitUntil: 'load', timeout: 30_000 });
      status = res?.status() ?? null;
    } catch (err) {
      return { verdict: 'BLOCKED', reason: `could not load the preview: ${oneLine(errorMessage(err), 200)}`, assertions: [], consoleErrors, gifPath: null, durationMs: Date.now() - started, ...base };
    }
    const title = await page.title().catch(() => '');
    const blocked = blockedReason(status, page.url(), title);
    if (blocked) return { verdict: 'BLOCKED', reason: blocked, assertions: [], consoleErrors, gifPath: null, durationMs: Date.now() - started, ...base };

    const recorder = startRecorder(page);
    const budget = totalMs - (Date.now() - started) - ENCODE_RESERVE_MS;
    const limit = timeout(budget, () => [{ name: 'playtest finished in time', pass: false, detail: `still running after ${Math.round(totalMs / 1000)} s` }]);
    // The playtest promise never rejects, so a playtest still running after the timeout cannot crash the process.
    const played = Promise.resolve()
      .then(() => opts.playtest(page, createGame(page)))
      .then(normalizeAssertions, (err: unknown): Assertion[] => [
        { name: 'playtest ran without throwing', pass: false, detail: oneLine(redact(errorMessage(err)), 400) },
      ]);
    const assertions: Assertion[] = await Promise.race([played, limit.promise]);
    limit.cancel();
    const frames = await recorder.stop();
    const gifPath = await framesToGif(browser, frames, path.join(opts.outDir, 'replay.gif')).catch(() => null);
    let keyFrames: string[] = [];
    try {
      keyFrames = saveKeyFrames(frames, path.join(opts.outDir, 'frames'));
    } catch {
      // The vision check is optional; no stills just means it is skipped.
    }
    return { verdict: computeVerdict(assertions, consoleErrors), assertions, consoleErrors, gifPath, keyFrames, durationMs: Date.now() - started, ...base };
  } finally {
    await browser.close().catch(() => undefined);
  }
}
