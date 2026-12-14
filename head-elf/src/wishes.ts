import fs from 'node:fs';
import type { Board } from './board.ts';
import { extractJson } from './board.ts';
import { parseDroidOutput } from './droid.ts';
import type { ExecFn } from './exec.ts';
import { buildTaskLabels, formatBuildTaskText, formatPlaytestTaskText, playtestTaskLabels, validateWish, type Wish } from './toy.ts';
import { errorMessage, isRecord, oneLine } from './util.ts';

/** Writing a wish from plain text and putting it on the Nice List. Shared by Krampus's chat and Linear intake. */

export function wishPrompt(text: string): string {
  return [
    'Turn this wish for the browser game Sleigh Run (a sleigh flying over rooftops at night; Canvas 2D; the player presses',
    'Space to fly) into a small, buildable feature request.',
    '',
    `The wish: ${oneLine(text, 1500)}`,
    '',
    'Rules: 1 to 3 acceptance criteria, each checkable by a playtest through the game state or what is on screen.',
    'skill is "gameplay" (rules, physics, controls), "ui" (menus, text, HUD) or "fx" (visual effects).',
    'If the wish is not about this game, or is abusive or impossible, reply {"error": "<short reason>"}.',
    'Do not run anything or create files. Reply with only JSON:',
    '{ "title": "<at most 60 chars>", "details": "<one or two sentences>", "criteria": ["..."], "skill": "gameplay" | "ui" | "fx" }',
  ].join('\n');
}

/** The wish in the model's reply, or the reason it refused. */
export function parseWishReply(text: string): { wish: Wish } | { error: string } {
  const v = extractJson(text);
  if (isRecord(v) && typeof v.error === 'string') return { error: oneLine(v.error, 200) };
  try {
    return { wish: validateWish(v) };
  } catch (err) {
    return { error: `could not make a wish out of that (${errorMessage(err)})` };
  }
}

/** Runs a read-only droid on a prompt in an empty folder; returns its text answer and the Factory credits it used. */
export async function runTextDroid(
  execFn: ExecFn,
  opts: { droidPath: string; model: string; prompt: string; workDir: string; timeoutMs: number },
): Promise<{ text: string; credits: number | null }> {
  fs.rmSync(opts.workDir, { recursive: true, force: true });
  fs.mkdirSync(opts.workDir, { recursive: true });
  const promptFile = `${opts.workDir}.prompt.md`;
  fs.writeFileSync(promptFile, opts.prompt);
  const res = await execFn(opts.droidPath, ['exec', '--cwd', opts.workDir, '-m', opts.model, '-o', 'json', '-f', promptFile], {
    cwd: opts.workDir,
    timeoutMs: opts.timeoutMs,
    env: { VERCEL_AUTOMATION_BYPASS_SECRET: undefined, DISCORD_BOT_TOKEN: undefined, LINEAR_API_KEY: undefined, GH_TOKEN: undefined },
  });
  const parsed = parseDroidOutput(res.stdout);
  if (!parsed || parsed.isError) throw new Error(parsed ? oneLine(parsed.result, 200) : `droid exited with code ${res.code}`);
  return { text: parsed.result.trim(), credits: parsed.credits };
}

/** Puts a wish on the Nice List as a build task and a playtest task that waits for it. */
export async function fileWish(board: Board, channel: string, wish: Wish): Promise<{ build: string; playtest: string }> {
  const build = await board.createTask(channel, formatBuildTaskText(wish), buildTaskLabels(wish.skill));
  const playtest = await board.createTask(channel, formatPlaytestTaskText(wish, build.id), playtestTaskLabels(build.id));
  await board.setNeeds(playtest.id, [build.id]);
  return { build: build.id, playtest: playtest.id };
}
