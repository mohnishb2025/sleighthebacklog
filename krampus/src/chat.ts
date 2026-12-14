import fs from 'node:fs';
import type { Board } from '../../head-elf/src/board.ts';
import { extractJson } from '../../head-elf/src/board.ts';
import { parseDroidOutput } from '../../head-elf/src/droid.ts';
import type { ExecFn } from '../../head-elf/src/exec.ts';
import { buildTaskLabels, formatBuildTaskText, formatPlaytestTaskText, playtestTaskLabels, validateWish, type Wish } from '../../head-elf/src/toy.ts';
import { errorMessage, isRecord, oneLine } from '../../head-elf/src/util.ts';

/**
 * Krampus in chat: what a Discord message asks for, the board summary he answers from, his voice, and turning plain
 * text into a wish. Pure where possible so it can be tested without Discord.
 */

export type ChatRequest = { kind: 'help' } | { kind: 'status' } | { kind: 'wish'; text: string } | { kind: 'ask'; text: string };

/** Strips mentions and reads the command. "wish: ..." files a wish, "status" summarizes, anything else is a question. */
export function parseRequest(content: string): ChatRequest {
  const text = content.replace(/<@[!&]?\d+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text || /^(help|\?|hi|hello|hey)\b[!. ]*$/i.test(text)) return { kind: 'help' };
  if (/^(status|board|nice list|what'?s (going on|happening)|how are (the elves|things))\b[?!. ]*$/i.test(text)) return { kind: 'status' };
  const wish = /^(?:\/?wish|i wish|make a wish)\s*[:,-]?\s*(.+)$/i.exec(text);
  if (wish?.[1]) return { kind: 'wish', text: wish[1].trim() };
  return { kind: 'ask', text };
}

export const HELP_TEXT = [
  "I'm Krampus. I play every toy the elves build and decide if it ships.",
  '- `@Krampus status`: what is on the Nice List and who has the gold',
  '- `@Krampus why did Sled break?`: ask me anything about the toys, verdicts or elves',
  '- `@Krampus wish: a shooting star that crosses the sky`: I write it up and put it on the Nice List',
  'Reply to one of my messages to keep talking.',
].join('\n');

/** Allows `max` events per key inside a sliding `windowMs`. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Records the event and returns true when it is allowed; otherwise returns false and records nothing. */
  allow(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

/** The dashboard's /api/state, as Krampus reads it. Only the fields he talks about. */
export interface WorkshopState {
  toys: {
    id: string;
    title: string;
    state: string;
    attempts: number;
    winner: string | null;
    createdAt: string;
    bids?: { elf: string; gold: number | null; confidence: number | null }[];
    latestProgress?: string | null;
    prUrl?: string | null;
    shippedUrl?: string | null;
    criteria?: string[];
    verdicts?: { verdict: string; headline: string; attempt: number; assertions: { name: string; pass: boolean; detail?: string }[]; vision?: unknown }[];
    ledger?: { elf: string; verdict: string; delta: number; attempt: number }[];
    cost?: { total: number };
  }[];
  roster?: { elf: string; gold: number; won: number; passed: number; broken: number }[];
  metrics?: Record<string, unknown>;
}

export async function fetchState(workshopUrl: string, timeoutMs = 20_000): Promise<WorkshopState> {
  const res = await fetch(`${workshopUrl}/api/state`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`the dashboard answered HTTP ${res.status}`);
  const body: unknown = await res.json();
  if (!isRecord(body) || !Array.isArray(body.toys)) throw new Error('the dashboard returned no toys');
  return body as unknown as WorkshopState;
}

const STATE_ICON: Record<string, string> = {
  shipped: '🎁',
  playtest: '🎮',
  building: '🔨',
  bidding: '🪙',
  open: '📜',
  broken: '💥',
  blocked: '⛔',
  failed: '✖️',
};

/** A short status reply built straight from the dashboard data; no model call. */
export function statusReply(s: WorkshopState, workshopUrl: string, limit = 8): string {
  const toys = s.toys.slice(0, limit).map((t) => {
    const who = t.winner ? ` · ${t.winner}` : '';
    const tries = t.attempts > 1 ? ` · attempt ${t.attempts}` : '';
    return `${STATE_ICON[t.state] ?? '•'} **${t.title}**: ${t.state}${who}${tries}`;
  });
  const roster = (s.roster ?? []).map((r) => `${r.elf} ${r.gold}g`).join(' · ');
  return [toys.length ? toys.join('\n') : 'The Nice List is empty.', roster ? `\nGold: ${roster}` : '', `\n${workshopUrl}`].join('');
}

/** A compact JSON picture of the workshop for the model, newest toys first, capped in size. */
export function boardContext(s: WorkshopState, maxChars = 14_000): string {
  const toys = s.toys.map((t) => ({
    title: t.title,
    state: t.state,
    attempts: t.attempts,
    builtBy: t.winner,
    wishedAt: t.createdAt,
    criteria: t.criteria,
    bids: (t.bids ?? []).map((b) => `${b.elf} ${b.gold ?? '?'}g @${b.confidence ?? '?'}`),
    lastProgress: t.latestProgress ?? null,
    verdicts: (t.verdicts ?? []).map((v) => ({
      attempt: v.attempt,
      verdict: v.verdict,
      failed: v.assertions.filter((a) => !a.pass).map((a) => oneLine(a.detail ? `${a.name}: ${a.detail}` : a.name, 240)),
      vision: v.vision ?? null,
    })),
    gold: (t.ledger ?? []).map((l) => `${l.elf} ${l.delta >= 0 ? '+' : ''}${l.delta} (${l.verdict}, attempt ${l.attempt})`),
    pr: t.prUrl ?? null,
    live: t.shippedUrl ?? null,
    creditsSpent: t.cost?.total ?? null,
  }));
  const picture = { roster: s.roster ?? [], metrics: s.metrics ?? {}, toys };
  let json = JSON.stringify(picture);
  while (json.length > maxChars && picture.toys.length > 1) {
    picture.toys.pop();
    json = JSON.stringify(picture);
  }
  return json.slice(0, maxChars);
}

export function askPrompt(question: string, context: string, previous?: string): string {
  return [
    'You are Krampus, the playtester of the Night Workshop: AI elves (Tinsel, Sprocket, Holly) bid gold to build features',
    '("toys") for a browser game called Sleigh Run, and you play every build and decide whether it ships. You are gruff,',
    'theatrical and funny, but always accurate. You are answering someone in a Discord channel.',
    '',
    'Answer from the workshop data below only. If the data does not say, say you do not know. Never invent verdicts,',
    'numbers or links. Keep it under 120 words unless they ask for detail. Plain Discord markdown, no headings,',
    'no @mentions. Do not run anything or create files.',
    '',
    `Workshop data (JSON): ${context}`,
    ...(previous ? ['', `Your previous message in this conversation: ${oneLine(previous, 1500)}`] : []),
    '',
    `Their message: ${oneLine(question, 1500)}`,
  ].join('\n');
}

export function wishPrompt(text: string): string {
  return [
    'Turn this wish for the browser game Sleigh Run (a sleigh flying over rooftops at night; Canvas 2D; the player presses',
    'Space to fly) into a small, buildable feature request.',
    '',
    `The wish: ${oneLine(text, 1000)}`,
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

/** Runs a read-only droid on a prompt in an empty folder and returns its text answer and the credits it used. */
export async function runChatDroid(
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
    env: { VERCEL_AUTOMATION_BYPASS_SECRET: undefined, DISCORD_BOT_TOKEN: undefined },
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

/** Wishes already filed in the last hour, from the dashboard data. */
export function wishesInLastHour(s: WorkshopState, now = Date.now()): number {
  return s.toys.filter((t) => now - Date.parse(t.createdAt) < 60 * 60_000).length;
}

/** Discord messages max out at 2000 characters. */
export function clip(text: string, max = 1900): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
