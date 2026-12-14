import fs from 'node:fs';
import path from 'node:path';
import { extractJson } from '../../head-elf/src/board.ts';
import { parseDroidOutput } from '../../head-elf/src/droid.ts';
import type { ExecFn } from '../../head-elf/src/exec.ts';
import type { Wish } from '../../head-elf/src/toy.ts';
import { isRecord, oneLine } from '../../head-elf/src/util.ts';

/** What the vision model saw in the replay's key frames. Advisory: it is reported, it does not change the verdict. */
export interface VisionResult {
  visible: boolean;
  bug?: string;
  confidence: number;
}

/** Up to `n` evenly spaced items, always including the first and the last. */
export function pickEvenly<T>(items: T[], n: number): T[] {
  if (items.length <= n) return [...items];
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(items[Math.round((i * (items.length - 1)) / (n - 1))] as T);
  return out;
}

export function visionPrompt(wish: Wish, frameNames: string[]): string {
  return [
    'You are checking screenshots from a playtest of a small browser game, Sleigh Run (a sleigh flying over rooftops at night).',
    `The frames are, in time order: ${frameNames.join(', ')} (in this folder). Look at every one of them.`,
    '',
    `The feature that was just built: "${wish.title}".`,
    wish.details ? `Details: ${wish.details}` : '',
    'Acceptance criteria:',
    ...wish.criteria.map((c, i) => `${i + 1}. ${c}`),
    '',
    'Decide whether the feature is visible on screen in these frames, and whether anything looks visibly broken',
    '(missing art, overlapping text, a blank or frozen screen, things drawn in the wrong place).',
    'Some features only appear now and then; judge only what the frames show.',
    '',
    'Do not run anything and do not create files. Reply with only this JSON:',
    '{ "visible": true or false, "confidence": <number 0-1>, "bug": "<short description, or empty if none>" }',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

/** Reads `{ visible, confidence, bug }` from the model's reply; null when it is not that shape. */
export function parseVision(text: string): VisionResult | null {
  const v = extractJson(text);
  if (!isRecord(v) || typeof v.visible !== 'boolean') return null;
  const confidence = typeof v.confidence === 'number' && Number.isFinite(v.confidence) ? Math.min(1, Math.max(0, v.confidence)) : 0;
  const bug = typeof v.bug === 'string' && v.bug.trim() ? oneLine(v.bug, 200) : undefined;
  return { visible: v.visible, confidence, ...(bug ? { bug } : {}) };
}

export interface VisionOptions {
  droidPath: string;
  model: string;
  /** Key frame images (JPEG) from the replay. */
  frames: string[];
  wish: Wish;
  /** A folder the check may own; it is emptied first. */
  workDir: string;
  timeoutMs: number;
}

/** Shows the key frames and the wish to a vision-capable droid in a sealed folder. */
export async function runVisionCheck(execFn: ExecFn, opts: VisionOptions): Promise<{ vision: VisionResult | null; credits: number | null }> {
  if (opts.frames.length === 0) return { vision: null, credits: null };
  fs.rmSync(opts.workDir, { recursive: true, force: true });
  fs.mkdirSync(opts.workDir, { recursive: true });
  const names = opts.frames.map((f, i) => {
    const name = `frame-${i + 1}${path.extname(f) || '.jpg'}`;
    fs.copyFileSync(f, path.join(opts.workDir, name));
    return name;
  });
  const promptFile = `${opts.workDir}.prompt.md`;
  fs.writeFileSync(promptFile, visionPrompt(opts.wish, names));
  const res = await execFn(opts.droidPath, ['exec', '--cwd', opts.workDir, '-m', opts.model, '-o', 'json', '-f', promptFile], {
    cwd: opts.workDir,
    timeoutMs: opts.timeoutMs,
    env: { VERCEL_AUTOMATION_BYPASS_SECRET: undefined },
  });
  const parsed = parseDroidOutput(res.stdout);
  if (!parsed || parsed.isError) return { vision: null, credits: parsed?.credits ?? null };
  return { vision: parseVision(parsed.result), credits: parsed.credits };
}
