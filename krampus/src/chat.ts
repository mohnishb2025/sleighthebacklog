import { isRecord, oneLine } from '../../head-elf/src/util.ts';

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

export { fileWish, parseWishReply, runTextDroid as runChatDroid, wishPrompt } from '../../head-elf/src/wishes.ts';

/** Wishes already filed in the last hour, from the dashboard data. */
export function wishesInLastHour(s: WorkshopState, now = Date.now()): number {
  return s.toys.filter((t) => now - Date.parse(t.createdAt) < 60 * 60_000).length;
}

/** Discord messages max out at 2000 characters. */
export function clip(text: string, max = 1900): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
