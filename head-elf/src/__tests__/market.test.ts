import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_ROOT, loadConfig } from '../config.ts';
import type { BoardMessage, BoardThread } from '../board.ts';
import { loadElves, type Elf } from '../elves.ts';
import type { ExecFn } from '../exec.ts';
import {
  awardHeadline,
  baselineElf,
  bidHeadline,
  builderOf,
  decideAward,
  isBlockedVerdict,
  isPassVerdict,
  parseBid,
  quoteArgs,
  repFor,
  reputation,
  requestQuote,
  tallyReputation,
  validateBid,
  type Bid,
  type Quote,
} from '../market.ts';
import { formatReply } from '../toy.ts';

const elves = loadElves(path.join(PACKAGE_ROOT, 'elves.json'));
const [tinsel, sprocket, holly] = elves as [Elf, Elf, Elf];

function msg(id: string, partial: Partial<BoardMessage> = {}): BoardMessage {
  return { id, channel: 'workshop/nice-list', text: '', thread: 'thr', re: null, labels: {}, by: { actor: null, profile: null }, task: null, createdAt: null, ...partial };
}

function quote(elf: Elf, bid: Bid | null): Quote {
  return { elf, bid, durationMs: 1 };
}

describe('elves.json', () => {
  it('has the three market elves', () => {
    expect(elves.map((e) => [e.name, e.profile, e.droidModelId])).toEqual([
      ['Tinsel', 'elf-tinsel', 'claude-sonnet-5'],
      ['Sprocket', 'elf-sprocket', 'claude-opus-5-5'],
      ['Holly', 'elf-holly', 'claude-fable-5.1'],
    ]);
    expect(elves.map((e) => e.tagline)).toEqual(['Quick hands, cheap rates.', 'Steady work, fair price.', 'Expensive. Rarely wrong.']);
    expect(baselineElf(elves).name).toBe('Holly');
  });
});

describe('bid parsing', () => {
  const good = { gold: 12, confidence: 0.7, plan: 'Add a boost flag', risk: 'Timing' };

  it('reads bare, fenced and embedded JSON', () => {
    expect(parseBid(JSON.stringify(good))).toEqual(good);
    expect(parseBid(`Here is my bid:\n\`\`\`json\n${JSON.stringify(good, null, 2)}\n\`\`\``)).toEqual(good);
    expect(parseBid(`Sure! ${JSON.stringify(good)} Thanks.`)).toEqual(good);
    expect(parseBid(JSON.stringify({ bid: good }))).toEqual(good);
    expect(parseBid('{"gold":"30","confidence":"0.5","plan":"p"}')).toEqual({ gold: 30, confidence: 0.5, plan: 'p', risk: '' });
  });

  it('rejects out-of-range or missing fields', () => {
    expect(parseBid('no json here')).toBeNull();
    expect(validateBid({ ...good, gold: 0 })).toBeNull();
    expect(validateBid({ ...good, gold: 101 })).toBeNull();
    expect(validateBid({ ...good, gold: 12.5 })).toBeNull();
    expect(validateBid({ ...good, confidence: 1.2 })).toBeNull();
    expect(validateBid({ ...good, confidence: -0.1 })).toBeNull();
    expect(validateBid({ ...good, plan: '' })).toBeNull();
    expect(validateBid({ ...good, plan: undefined })).toBeNull();
    expect(validateBid([good])).toBeNull();
  });

  it('caps plan and risk length', () => {
    const bid = validateBid({ ...good, plan: 'x'.repeat(500), risk: 'y'.repeat(500) });
    expect(bid?.plan.length).toBe(240);
    expect(bid?.risk.length).toBe(120);
  });
});

describe('quotes', () => {
  const config = { ...loadConfig({}), droidPath: 'droid' };

  it('runs droid exec read-only with the elf model', () => {
    const args = quoteArgs({ cwd: 'C:/repo', modelId: 'claude-haiku-4-5-20251001', promptFile: 'C:/q.md' });
    expect(args).toEqual(['exec', '--cwd', 'C:/repo', '-m', 'claude-haiku-4-5-20251001', '-o', 'json', '-f', 'C:/q.md']);
    expect(args).not.toContain('--auto');
  });

  it('turns droid output into a bid, and failures into no bid', async () => {
    const reply = (stdout: string, extra: Partial<{ timedOut: boolean; code: number }> = {}): ExecFn => async () => ({
      code: 0, stdout, stderr: '', timedOut: false, aborted: false, ...extra,
    });
    const ok = JSON.stringify({ type: 'result', is_error: false, result: '{"gold":40,"confidence":0.9,"plan":"p","risk":"r"}' });
    expect((await requestQuote({ config, exec: reply(ok) }, holly, 'prompt')).bid).toEqual({ gold: 40, confidence: 0.9, plan: 'p', risk: 'r' });
    const bad = JSON.stringify({ type: 'result', is_error: false, result: '{"gold":400,"confidence":0.9,"plan":"p"}' });
    expect(await requestQuote({ config, exec: reply(bad) }, holly, 'prompt')).toMatchObject({ bid: null, error: expect.stringMatching(/invalid bid/) });
    expect((await requestQuote({ config, exec: reply('', { timedOut: true }) }, holly, 'prompt', { timeoutMs: 1000 })).error).toMatch(/timed out/);
    const throws: ExecFn = async () => {
      throw new Error('spawn ENOENT');
    };
    expect((await requestQuote({ config, exec: throws }, holly, 'prompt')).bid).toBeNull();
  });
});

describe('reputation', () => {
  it('uses (verified + 1) / (attempts + 2)', () => {
    expect(reputation()).toBe(0.5);
    expect(reputation({ verified: 0, attempts: 0 })).toBe(0.5);
    expect(reputation({ verified: 1, attempts: 1 })).toBeCloseTo(2 / 3);
    expect(reputation({ verified: 0, attempts: 2 })).toBe(0.25);
    expect(reputation({ verified: 3, attempts: 4 })).toBeCloseTo(4 / 6);
    expect(repFor(null, 'elf-tinsel', 'ui')).toBe(0.5);
  });

  it('tallies verdicts per builder and skill', () => {
    const verdict = (id: string, v: string) => msg(id, { labels: { kind: 'verdict' }, text: formatReply(`Krampus says ${v}`, { verdict: v }), by: { actor: null, profile: 'krampus' } });
    const progress = (id: string, profile: string) => msg(id, { labels: { kind: 'progress' }, by: { actor: null, profile } });
    const bid = (id: string, profile: string) => msg(id, { labels: { kind: 'bid' }, by: { actor: null, profile } });
    const threads: BoardThread[] = [
      { message: msg('b1', { labels: { kind: 'build', skill: 'gameplay' } }), replies: [bid('r0', 'elf-holly'), progress('r1', 'elf-tinsel'), verdict('r2', 'BROKEN'), verdict('r3', 'PASS')] },
      { message: msg('b2', { labels: { kind: 'build', skill: 'gameplay' } }), replies: [progress('r4', 'elf-tinsel'), verdict('r5', 'PASS')] },
      {
        message: msg('b3', { labels: { kind: 'build', skill: 'ui' }, task: { state: 'claimed', owner: null, needs: [], epoch: 1, claim: { actor: 'vercel:user:x+elf-holly' }, result: null, reason: null } }),
        replies: [verdict('r6', 'BROKEN')],
      },
      { message: msg('b4', { labels: { kind: 'build', skill: 'fx' } }), replies: [verdict('r7', 'PASS')] },
      { message: msg('b5', { labels: { kind: 'build', toy: 'b2', skill: 'gameplay' } }), replies: [progress('r4', 'elf-tinsel'), verdict('r5', 'PASS')] },
    ];
    const book = tallyReputation(threads, elves);
    expect(book.get('elf-tinsel')?.get('gameplay')).toEqual({ verified: 2, attempts: 3 });
    expect(book.get('elf-holly')?.get('ui')).toEqual({ verified: 0, attempts: 1 });
    expect(book.has('elf-sprocket')).toBe(false);
    expect(repFor(book, 'elf-tinsel', 'gameplay')).toBeCloseTo(3 / 5);
    expect(repFor(book, 'elf-tinsel', 'ui')).toBe(0.5);
    expect(builderOf(threads[3] as BoardThread, elves)).toBeNull();
  });

  it('leaves BLOCKED verdicts out of reputation', () => {
    const verdict = (id: string, v: string) => msg(id, { labels: { kind: 'verdict' }, text: formatReply(`Krampus: ${v}`, { verdict: v }), by: { actor: null, profile: 'krampus' } });
    const progress = msg('p', { labels: { kind: 'progress' }, by: { actor: null, profile: 'elf-holly' } });
    const thread: BoardThread = { message: msg('b', { labels: { kind: 'build', skill: 'fx' } }), replies: [progress, verdict('x1', 'BLOCKED'), verdict('x2', 'BLOCKED'), verdict('x3', 'PASS')] };
    expect(tallyReputation([thread], elves).get('elf-holly')?.get('fx')).toEqual({ verified: 1, attempts: 1 });
    expect(isBlockedVerdict(msg('h', { text: 'Krampus: BLOCKED - the build thread has no preview URL' }))).toBe(true);
    expect(isBlockedVerdict(verdict('x4', 'BROKEN'))).toBe(false);
  });

  it('reads PASS from the payload or the headline', () => {
    expect(isPassVerdict(msg('v', { text: formatReply('Verdict', { verdict: 'PASS' }) }))).toBe(true);
    expect(isPassVerdict(msg('v', { text: formatReply('PASS?', { verdict: 'BROKEN' }) }))).toBe(false);
    expect(isPassVerdict(msg('v', { text: 'PASS: all checks held' }))).toBe(true);
    expect(isPassVerdict(msg('v', { text: 'BROKEN: boost never moves' }))).toBe(false);
  });
});

describe('award', () => {
  const rep = (r: Record<string, number>) => (elf: Elf) => r[elf.name] ?? 0.5;

  it('picks the best confidence * rep / gold', () => {
    const quotes = [
      quote(tinsel, { gold: 10, confidence: 0.5, plan: 'p', risk: '' }),
      quote(sprocket, { gold: 20, confidence: 0.8, plan: 'p', risk: '' }),
      quote(holly, { gold: 60, confidence: 0.95, plan: 'p', risk: '' }),
    ];
    const a = decideAward(quotes, rep({}), elves, 'on');
    expect(a.winner.name).toBe('Tinsel');
    expect(a.score).toBeCloseTo(0.025);
    expect(a.scores.map((s) => s.elf)).toEqual(['Tinsel', 'Sprocket', 'Holly']);
    expect(awardHeadline(a)).toMatch(/^Tinsel wins at 10 gold, score 0\.0250 \(Sprocket 0\.0200, Holly 0\.0079\)$/);
    const learned = decideAward(quotes, rep({ Tinsel: 0.2 }), elves, 'on');
    expect(learned.winner.name).toBe('Sprocket');
  });

  it('breaks ties with the lower gold', () => {
    const quotes = [
      quote(holly, { gold: 40, confidence: 0.8, plan: 'p', risk: '' }),
      quote(tinsel, { gold: 20, confidence: 0.4, plan: 'p', risk: '' }),
    ];
    const a = decideAward(quotes, rep({}), elves, 'on');
    expect(a.scores[0]?.score).toBeCloseTo(a.scores[1]?.score ?? 0);
    expect(a.winner.name).toBe('Tinsel');
    expect(a.bid?.gold).toBe(20);
  });

  it('skips elves without a bid and falls back to Holly when nobody bids', () => {
    expect(decideAward([quote(tinsel, null), quote(sprocket, { gold: 50, confidence: 0.1, plan: 'p', risk: '' })], rep({}), elves, 'on').winner.name).toBe('Sprocket');
    const none = decideAward([quote(tinsel, null)], rep({}), elves, 'on');
    expect(none).toMatchObject({ reason: 'no_bids', bid: null, score: null });
    expect(none.winner.name).toBe('Holly');
  });

  it('gives Holly everything in baseline mode', () => {
    const a = decideAward([quote(tinsel, { gold: 1, confidence: 1, plan: 'p', risk: '' })], rep({}), elves, 'off');
    expect(a).toMatchObject({ reason: 'baseline', market: 'off', bid: null, scores: [] });
    expect(a.winner.name).toBe('Holly');
    expect(loadConfig({ MARKET: 'off' }).market).toBe('off');
    expect(loadConfig({}).market).toBe('on');
  });

  it('formats the bid headline', () => {
    expect(bidHeadline(tinsel, { gold: 12, confidence: 0.7, plan: 'p', risk: '' })).toBe('Tinsel bids 12 gold (confidence 0.70)');
  });
});
