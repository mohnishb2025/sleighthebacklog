import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ExecFn } from '../../head-elf/src/exec.ts';
import { parseDroidOutput } from '../../head-elf/src/droid.ts';
import { tail } from '../../head-elf/src/log.ts';
import type { Wish } from '../../head-elf/src/toy.ts';
import { oneLine } from '../../head-elf/src/util.ts';
import type { PlaytestFn } from './runner.ts';

export const PLAYTEST_TEMPLATE = `// Template for playtest.ts. Copy it, keep the types inline, and import nothing.

export interface Assertion {
  name: string;
  pass: boolean;
  detail?: string;
}

/** Wraps window.__game (see TESTING.md). Every call is async because it runs in the browser. */
export interface Game {
  ready(): Promise<void>;
  seed(n: number): Promise<void>;
  press(key: string, ms?: number): Promise<void>;
  step(frames: number): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  state(): Promise<any>;
}

/** The Playwright Page (960x540). Useful: page.waitForTimeout(ms), page.keyboard.press(key), page.evaluate(fn). */
type Page = any;

export default async function playtest(page: Page, game: Game): Promise<Assertion[]> {
  const out: Assertion[] = [];
  const check = (name: string, pass: boolean, detail?: string) => out.push({ name, pass, detail });

  await game.ready();
  await game.pause();
  await game.seed(42);

  const before = await game.state();
  check('C1: <criterion text>', before.status === 'title', \`status=\${before.status}\`);

  // Hostile: spam keys or pause mid-action, then check the game is still sane.
  for (let i = 0; i < 30; i++) await game.press('Space');
  await game.step(30);
  const after = await game.state();
  check('Hostile: key spam keeps the game sane', Number.isFinite(after.player.y), \`y=\${after.player.y}\`);

  return out;
}
`;

export function cardMarkdown(wish: Wish): string {
  return [
    `# Toy: ${wish.title}`,
    '',
    `Skill: ${wish.skill}`,
    '',
    '## Acceptance criteria',
    '',
    ...wish.criteria.map((c, i) => `${i + 1}. C${i + 1}: ${c}`),
    '',
    '## Details',
    '',
    wish.details || '(none)',
    '',
  ].join('\n');
}

export function authorPrompt(wish: Wish): string {
  return [
    'Write a playtest for the toy described in card.md.',
    '',
    'Read TESTING.md (the game test API and rules), card.md (the toy) and playtest-template.ts, then create playtest.ts in this folder.',
    'Also read build-notes.md (what the elf says it built) and state-sample.json (real `state()` output from this preview, at the title screen and after about 3 s of play; long arrays are cut to their first items), when they exist.',
    '',
    'Finding the feature:',
    '- Use build-notes.md and state-sample.json to find exactly where the feature lives in `state()` (for example `state().fx.sled`), and read it from that path.',
    '- Test the feature the card describes. Never use a different object as a stand-in (for example the player sleigh for a new sled). If the feature is not in `state()`, fail its criterion with the detail "feature not found in state()" plus the top-level state keys you saw.',
    '- Only the card\'s criteria may fail the toy. Do not assert on existing game mechanics the card does not mention (player gravity, flaps, landing on roofs, crashes). If you probe them anyway, name that assertion "Hostile: ..." so it counts as a warning.',
    '',
    'Requirements:',
    '- `export default async function playtest(page, game): Promise<Assertion[]>`, shaped like playtest-template.ts. Keep the types inline; import nothing.',
    `- Cover every acceptance criterion (${wish.criteria.length} of them). Name each assertion after its criterion, starting with "C<n>:".`,
    '- Add at least one hostile assertion named "Hostile: ...": key spam, or pausing mid-action and resuming, then check the game state stays sane.',
    '- Use `game.pause()`, `game.seed(n)`, `game.press()` and `game.step()` for deterministic checks; use `game.resume()` with `page.waitForTimeout()` only when real time matters.',
    '- A failed check is `{ pass: false, detail }`, never a thrown error. Wrap each check in try/catch and record the error as its detail.',
    '- Include the observed values in each detail. Keep the whole playtest under 45 seconds of real time.',
    '- Do not run anything, do not install anything, and do not read files outside this folder. Write only playtest.ts.',
    '',
    'When done, reply with one line: `Summary: <what the playtest checks>`.',
    '',
  ].join('\n');
}

/** What Krampus learned about the build before writing its playtest. */
export interface BuildContext {
  /** The elf's progress notes from the build thread, newest last. */
  notes?: string[];
  /** JSON of real `state()` samples taken from the preview. */
  stateSample?: string | null;
}

export function buildNotesMarkdown(notes: string[]): string {
  return ['# Build notes', '', 'What the elf posted on the build thread while building this toy:', '', ...notes.map((n) => `- ${n}`), ''].join('\n');
}

/** Fills the workspace with TESTING.md, card.md and playtest-template.ts, plus build-notes.md and state-sample.json when known. */
export function prepareWorkspace(dir: string, testingMdPath: string, wish: Wish, context: BuildContext = {}): void {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(testingMdPath, path.join(dir, 'TESTING.md'));
  fs.writeFileSync(path.join(dir, 'card.md'), cardMarkdown(wish));
  fs.writeFileSync(path.join(dir, 'playtest-template.ts'), PLAYTEST_TEMPLATE);
  if (context.notes && context.notes.length > 0) fs.writeFileSync(path.join(dir, 'build-notes.md'), buildNotesMarkdown(context.notes));
  if (context.stateSample) fs.writeFileSync(path.join(dir, 'state-sample.json'), context.stateSample);
}

export interface AuthorArgs {
  cwd: string;
  model: string;
  reasoning: string;
  droidFile: string;
  promptFile: string;
}

export function authorArgs(a: AuthorArgs): string[] {
  return [
    'exec', '--auto', 'low', '--cwd', a.cwd, '-m', a.model, '-r', a.reasoning, '-o', 'json',
    '--append-system-prompt-file', a.droidFile, '-f', a.promptFile,
  ];
}

export interface WritePlaytestOptions extends Omit<AuthorArgs, 'promptFile' | 'cwd'> {
  droidPath: string;
  workspaceDir: string;
  testingMdPath: string;
  wish: Wish;
  context?: BuildContext;
  timeoutMs: number;
  signal?: AbortSignal;
}

/** Runs the Krampus droid in its sealed workspace; returns the playtest.ts it wrote and the Factory credits it used. */
export async function writePlaytest(execFn: ExecFn, opts: WritePlaytestOptions): Promise<{ file: string; credits: number | null }> {
  prepareWorkspace(opts.workspaceDir, opts.testingMdPath, opts.wish, opts.context);
  const promptFile = `${opts.workspaceDir}.prompt.md`;
  fs.writeFileSync(promptFile, authorPrompt(opts.wish));
  const res = await execFn(opts.droidPath, authorArgs({ ...opts, cwd: opts.workspaceDir, promptFile }), {
    cwd: opts.workspaceDir,
    timeoutMs: opts.timeoutMs,
    signal: opts.signal,
    env: { VERCEL_AUTOMATION_BYPASS_SECRET: undefined },
  });
  if (res.timedOut) throw new Error(`the Krampus droid timed out after ${Math.round(opts.timeoutMs / 60_000)} minutes`);
  const parsed = parseDroidOutput(res.stdout);
  if (!parsed) throw new Error(`droid exec exited with code ${res.code} and no JSON result: ${tail(res.stderr || res.stdout, 6, 600)}`);
  if (parsed.isError) throw new Error(`the Krampus droid reported an error: ${oneLine(parsed.result, 400)}`);
  const file = path.join(opts.workspaceDir, 'playtest.ts');
  if (!fs.existsSync(file)) throw new Error('the Krampus droid finished without writing playtest.ts');
  return { file, credits: parsed.credits };
}

export async function loadPlaytest(file: string): Promise<PlaytestFn> {
  const mod: unknown = await import(`${pathToFileURL(file).href}?t=${Date.now()}`);
  const fn = (mod as { default?: unknown }).default;
  if (typeof fn !== 'function') throw new Error(`${path.basename(file)} has no default export function`);
  return fn as PlaytestFn;
}
