import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Board, BoardMessage, BoardThread } from './board.ts';
import { extractJson, isClaimedBy } from './board.ts';
import type { Config } from './config.ts';
import { parseDroidOutput } from './droid.ts';
import type { Elf } from './elves.ts';
import type { ExecFn } from './exec.ts';
import { log, logError, tail } from './log.ts';
import { formatReply, parseReply, parseWish, replyLabels, type Wish } from './toy.ts';
import { errorMessage, isRecord, oneLine } from './util.ts';

export interface Bid {
  gold: number;
  confidence: number;
  plan: string;
  risk: string;
}

export interface Quote {
  elf: Elf;
  bid: Bid | null;
  error?: string;
  durationMs: number;
  /** Factory credits the quote itself cost. */
  credits?: number | null;
}

export type MarketMode = 'on' | 'off';

export const QUOTE_TIMEOUT_MS = 60_000;
export const REPUTATION_BUDGET_MS = 20_000;
export const DEFAULT_REP = 0.5;
export const MAX_PLAN = 240;
export const MAX_RISK = 120;

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/** Checks a bid object: gold an integer 1-100, confidence 0-1; plan and risk are flattened and capped. */
export function validateBid(value: unknown): Bid | null {
  if (!isRecord(value)) return null;
  const gold = toNumber(value.gold);
  const confidence = toNumber(value.confidence);
  if (gold === null || !Number.isInteger(gold) || gold < 1 || gold > 100) return null;
  if (confidence === null || confidence < 0 || confidence > 1) return null;
  if (typeof value.plan !== 'string' || !value.plan.trim()) return null;
  const risk = typeof value.risk === 'string' ? value.risk : '';
  return { gold, confidence, plan: oneLine(value.plan, MAX_PLAN), risk: oneLine(risk, MAX_RISK) };
}

/** Finds a valid bid object in a model's free-text answer (bare JSON, fenced JSON, or JSON inside prose). */
export function parseBid(text: string): Bid | null {
  const candidates: unknown[] = [];
  for (const m of text.matchAll(/```(?:json)?[^\S\r\n]*\r?\n([\s\S]*?)```/gi)) {
    try {
      candidates.push(JSON.parse(m[1] ?? ''));
    } catch {
      // not JSON
    }
  }
  candidates.push(extractJson(text));
  for (const m of text.matchAll(/\{[^{}]*\}/g)) {
    try {
      candidates.push(JSON.parse(m[0]));
    } catch {
      // not JSON
    }
  }
  for (const c of candidates) {
    const bid = validateBid(isRecord(c) && isRecord(c.bid) ? c.bid : c);
    if (bid) return bid;
  }
  return null;
}

export function listSourceFiles(dir: string, max = 200): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= max) return;
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(child);
      } else out.push(child);
    }
  };
  walk('');
  return out;
}

export function buildQuotePrompt(elf: Elf, wish: Wish, files: string[]): string {
  return [
    `You are ${elf.name}, an elf in the Night Workshop ("${elf.tagline}"). You are bidding to build a feature for Sleigh Run, a browser game in apps/sleigh-run.`,
    'Do not edit any files. Answer with a quote only.',
    `## Wish: ${wish.title}`,
    `Skill: ${wish.skill}`,
    wish.details,
    `Acceptance criteria:\n${wish.criteria.map((c) => `- ${c}`).join('\n')}`,
    `## Files in apps/sleigh-run/src\n${files.map((f) => `- ${f}`).join('\n') || '(none found)'}`,
    '## Your answer',
    'Reply with ONLY one JSON object and nothing else:',
    '{ "gold": <integer 1-100, your price>, "confidence": <number 0-1, chance the build passes playtesting>, "plan": "<at most 240 chars>", "risk": "<at most 120 chars>" }',
    'Cheaper bids win more often, but a build that fails playtesting costs you reputation.',
  ]
    .filter((p) => p.trim().length > 0)
    .join('\n\n');
}

export function quoteArgs(opts: { cwd: string; modelId: string; promptFile: string }): string[] {
  return ['exec', '--cwd', opts.cwd, '-m', opts.modelId, '-o', 'json', '-f', opts.promptFile];
}

export interface QuoteDeps {
  config: Config;
  exec: ExecFn;
}

/** Asks one elf for a bid with a read-only `droid exec`; returns a quote with `bid: null` on any failure. */
export async function requestQuote(deps: QuoteDeps, elf: Elf, prompt: string, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<Quote> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? QUOTE_TIMEOUT_MS;
  const fail = (error: string): Quote => ({ elf, bid: null, error, durationMs: Date.now() - started });
  let dir: string | undefined;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'head-elf-quote-'));
    const promptFile = path.join(dir, 'quote.md');
    fs.writeFileSync(promptFile, prompt, 'utf8');
    const cwd = deps.config.repoRoot;
    const res = await deps.exec(deps.config.droidPath, quoteArgs({ cwd, modelId: elf.droidModelId, promptFile }), {
      cwd,
      timeoutMs,
      signal: opts.signal,
    });
    if (res.aborted) return fail('stopped');
    if (res.timedOut) return fail(`timed out after ${Math.round(timeoutMs / 1000)}s`);
    const parsed = parseDroidOutput(res.stdout);
    if (!parsed) return fail(`no JSON result (exit ${res.code}): ${oneLine(tail(res.stderr || res.stdout, 3, 300), 300)}`);
    if (parsed.isError) return fail(`droid error: ${oneLine(parsed.result, 200)}`);
    const bid = parseBid(parsed.result);
    if (!bid) return fail(`invalid bid: ${oneLine(parsed.result, 200)}`);
    return { elf, bid, durationMs: Date.now() - started, credits: parsed.credits };
  } catch (err) {
    return fail(errorMessage(err));
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

export interface RepTally {
  verified: number;
  attempts: number;
}

/** Profile, then skill, to verdict counts. */
export type RepBook = Map<string, Map<string, RepTally>>;

export function reputation(tally?: RepTally): number {
  return ((tally?.verified ?? 0) + 1) / ((tally?.attempts ?? 0) + 2);
}

export function repFor(book: RepBook | null, profile: string, skill: string): number {
  if (!book) return DEFAULT_REP;
  return reputation(book.get(profile)?.get(skill));
}

export function isBlockedVerdict(msg: BoardMessage): boolean {
  const { headline, payload } = parseReply(msg.text);
  if (isRecord(payload) && typeof payload.verdict === 'string') return payload.verdict.toUpperCase() === 'BLOCKED';
  return /^Krampus:\s*BLOCKED\b/i.test(headline);
}

export function isPassVerdict(msg: BoardMessage): boolean {
  const { headline, payload } = parseReply(msg.text);
  if (isRecord(payload) && typeof payload.verdict === 'string') return payload.verdict.toUpperCase() === 'PASS';
  return /\bPASS(ED)?\b/i.test(headline) && !/\bBROKEN\b/i.test(headline);
}

/** The elf that built this task: its claim, else the author of its progress or preview replies, else the award winner. */
export function builderOf(thread: BoardThread, elves: Elf[]): string | null {
  const profiles = elves.map((e) => e.profile);
  const claimed = profiles.find((p) => isClaimedBy(thread.message.task, p));
  if (claimed) return claimed;
  const worker = thread.replies.find(
    (r) => r.by.profile && profiles.includes(r.by.profile) && (r.labels.kind === 'progress' || r.labels.kind === 'preview'),
  );
  if (worker?.by.profile) return worker.by.profile;
  const award = thread.replies.findLast((r) => r.labels.kind === 'award');
  const payload = award ? parseReply(award.text).payload : undefined;
  if (isRecord(payload) && typeof payload.profile === 'string' && profiles.includes(payload.profile)) return payload.profile;
  return null;
}

export function skillOf(task: BoardMessage): string {
  if (task.labels.skill) return task.labels.skill;
  try {
    return parseWish(task.text).skill;
  } catch {
    return 'unknown';
  }
}

export function tallyReputation(threads: BoardThread[], elves: Elf[]): RepBook {
  const book: RepBook = new Map();
  const seen = new Set<string>();
  for (const thread of threads) {
    const profile = builderOf(thread, elves);
    if (!profile) continue;
    const skill = skillOf(thread.message);
    const bySkill = book.get(profile) ?? new Map<string, RepTally>();
    const tally = bySkill.get(skill) ?? { verified: 0, attempts: 0 };
    for (const r of thread.replies) {
      // BLOCKED means Krampus could not play the build at all; it says nothing about the elf's work.
      if (r.labels.kind !== 'verdict' || seen.has(r.id) || isBlockedVerdict(r)) continue;
      seen.add(r.id);
      tally.attempts++;
      if (isPassVerdict(r)) tally.verified++;
    }
    bySkill.set(skill, tally);
    book.set(profile, bySkill);
  }
  return book;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Reads Board history into a reputation book, or null (everyone at 0.5) when that fails or takes too long. */
export async function loadReputation(board: Board, channel: string, elves: Elf[], budgetMs = REPUTATION_BUDGET_MS): Promise<RepBook | null> {
  const work = (async () => {
    const tasks = await board.listTasks(channel, { state: 'all', label: 'kind=build', limit: 200 });
    const threads = await mapLimit(tasks, 6, (t) => board.read(t.id));
    return tallyReputation(threads, elves);
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), budgetMs);
  });
  try {
    const result = await Promise.race([work, timeout]);
    if (result === 'timeout') {
      work.catch(() => undefined);
      logError('[market]', `reading reputation took over ${Math.round(budgetMs / 1000)}s; using ${DEFAULT_REP} for every elf`);
      return null;
    }
    return result;
  } catch (err) {
    logError('[market]', `could not read reputation (${oneLine(errorMessage(err), 200)}); using ${DEFAULT_REP} for every elf`);
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface Score {
  elf: string;
  profile: string;
  gold: number;
  confidence: number;
  rep: number;
  score: number;
}

export interface Award {
  winner: Elf;
  bid: Bid | null;
  score: number | null;
  market: MarketMode;
  reason: 'auction' | 'baseline' | 'no_bids';
  scores: Score[];
}

/** The top model, Holly, used for baseline mode and when nobody bids. */
export function baselineElf(elves: Elf[]): Elf {
  const holly = elves.find((e) => e.name.toLowerCase() === 'holly');
  const elf = holly ?? elves.at(-1);
  if (!elf) throw new Error('No elves configured');
  return elf;
}

const EPSILON = 1e-12;

/** Highest `confidence * rep / gold` wins; ties go to the lower gold, then to the earlier elf in elves.json. */
export function decideAward(quotes: Quote[], rep: (elf: Elf) => number, elves: Elf[], market: MarketMode): Award {
  if (market === 'off') return { winner: baselineElf(elves), bid: null, score: null, market, reason: 'baseline', scores: [] };
  const scores = quotes
    .map((q, i) => ({ q, i }))
    .filter((x): x is { q: Quote & { bid: Bid }; i: number } => x.q.bid !== null)
    .map(({ q, i }) => {
      const r = rep(q.elf);
      return { i, q, s: { elf: q.elf.name, profile: q.elf.profile, gold: q.bid.gold, confidence: q.bid.confidence, rep: r, score: (q.bid.confidence * r) / q.bid.gold } };
    })
    .sort((a, b) => (Math.abs(b.s.score - a.s.score) > EPSILON ? b.s.score - a.s.score : a.s.gold - b.s.gold || a.i - b.i));
  const top = scores[0];
  if (!top) return { winner: baselineElf(elves), bid: null, score: null, market, reason: 'no_bids', scores: [] };
  return { winner: top.q.elf, bid: top.q.bid, score: top.s.score, market, reason: 'auction', scores: scores.map((x) => x.s) };
}

export function bidHeadline(elf: Elf, bid: Bid): string {
  return `${elf.name} bids ${bid.gold} gold (confidence ${bid.confidence.toFixed(2)})`;
}

export function awardHeadline(a: Award): string {
  if (a.reason === 'baseline') return `${a.winner.name} gets the order (baseline mode, market off)`;
  if (a.reason === 'no_bids') return `No valid bids; ${a.winner.name} gets the order by default`;
  const others = a.scores.slice(1).map((s) => `${s.elf} ${s.score.toFixed(4)}`);
  return `${a.winner.name} wins at ${a.bid?.gold} gold, score ${a.score?.toFixed(4)}${others.length ? ` (${others.join(', ')})` : ''}`;
}

export function awardPayload(a: Award): Record<string, unknown> {
  return {
    winner: a.winner.name,
    profile: a.winner.profile,
    modelId: a.winner.droidModelId,
    market: a.market,
    reason: a.reason,
    bid: a.bid,
    score: a.score,
    scores: a.scores,
  };
}

export interface AuctionDeps {
  config: Config;
  board: Board;
  exec: ExecFn;
  elves: Elf[];
}

export interface AuctionResult {
  award: Award;
  quotes: Quote[];
  repFallback: boolean;
}

/** Collects quotes in parallel, scores them with Board reputation and, when `post` is set, records bids and the award on the task's thread. */
export async function runAuction(
  deps: AuctionDeps,
  task: BoardMessage,
  opts: { market: MarketMode; post: boolean; signal?: AbortSignal; quoteTimeoutMs?: number; repBudgetMs?: number },
): Promise<AuctionResult> {
  const { config, board, elves } = deps;
  const toyId = task.labels.toy ?? task.id;
  const skill = skillOf(task);
  let quotes: Quote[] = [];
  let book: RepBook | null = null;
  if (opts.market === 'on') {
    const wish = parseWish(task.text);
    const files = listSourceFiles(path.join(config.repoRoot, 'apps', 'sleigh-run', 'src'));
    [quotes, book] = await Promise.all([
      Promise.all(elves.map((elf) => requestQuote(deps, elf, buildQuotePrompt(elf, wish, files), { timeoutMs: opts.quoteTimeoutMs, signal: opts.signal }))),
      loadReputation(board, config.channel, elves, opts.repBudgetMs),
    ]);
    for (const q of quotes) {
      if (q.bid) log('[market]', `${bidHeadline(q.elf, q.bid)} in ${(q.durationMs / 1000).toFixed(1)}s`);
      else log('[market]', `${q.elf.name} does not bid: ${q.error ?? 'no quote'}`);
    }
  }
  const award = decideAward(quotes, (elf) => repFor(book, elf.profile, skill), elves, opts.market);
  log('[market]', awardHeadline(award));

  if (opts.post) {
    const post = async (as: string, kind: 'bid' | 'award', headline: string, payload: unknown) => {
      try {
        await board.reply(task.id, formatReply(headline, payload), { as, labels: replyLabels(kind, toyId) });
      } catch (err) {
        logError('[market]', `could not post the ${kind} reply as ${as} (continuing): ${errorMessage(err)}`);
      }
    };
    await Promise.all(
      quotes.filter((q) => q.bid).map((q) => post(q.elf.profile, 'bid', bidHeadline(q.elf, q.bid as Bid), { ...(q.bid as Bid), factoryCredits: q.credits ?? null })),
    );
    await post('head-elf', 'award', awardHeadline(award), awardPayload(award));
  }
  return { award, quotes, repFallback: opts.market === 'on' && book === null };
}
