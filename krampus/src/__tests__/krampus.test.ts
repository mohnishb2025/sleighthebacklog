import { describe, expect, it } from 'vitest';
import type { BoardMessage } from '../../../head-elf/src/board.ts';
import { parseWish, type Wish } from '../../../head-elf/src/toy.ts';
import { authorArgs, cardMarkdown } from '../author.ts';
import { parseDotEnv } from '../env.ts';
import { gameCallArgs } from '../game.ts';
import { frameDelays } from '../gif.ts';
import { latestPreview, testUrl } from '../preview.ts';
import { blockedReason } from '../runner.ts';
import {
  computeVerdict,
  detailsWithFindings,
  findingsSection,
  firstFailure,
  normalizeAssertions,
  parseAttempt,
  retryPair,
  verdictHeadline,
} from '../verdict.ts';

function msg(id: string, labels: Record<string, string>, text: string): BoardMessage {
  return { id, channel: null, text, thread: 't', re: 't', labels, by: { actor: null, profile: null }, task: null, createdAt: null };
}

const fence = (v: unknown) => `\`\`\`json\n${JSON.stringify(v)}\n\`\`\``;
const wish: Wish = { title: 'Double jump', details: 'Let the sleigh flap twice.', criteria: ['Space twice gives two impulses', 'Score still counts'], skill: 'gameplay' };

describe('latestPreview', () => {
  it('takes the newest kind=preview reply and ignores other kinds', () => {
    const replies = [
      msg('a', { kind: 'preview' }, `old\n\n${fence({ prUrl: 'https://github.com/o/r/pull/1', previewUrl: 'https://old.vercel.app', sha: 'aaa', branch: 'toy/x' })}`),
      msg('b', { kind: 'preview' }, `new\n\n${fence({ prUrl: 'https://github.com/o/r/pull/1', previewUrl: 'https://new.vercel.app', sha: 'bbb', branch: 'toy/x' })}`),
      msg('c', { kind: 'verdict' }, `v\n\n${fence({ previewUrl: 'https://verdict.vercel.app' })}`),
    ];
    expect(latestPreview(replies)).toEqual({ prUrl: 'https://github.com/o/r/pull/1', previewUrl: 'https://new.vercel.app', sha: 'bbb', branch: 'toy/x', replyId: 'b' });
  });

  it('returns null without a preview reply and keeps a null previewUrl', () => {
    expect(latestPreview([msg('a', { kind: 'bid' }, fence({}))])).toBeNull();
    expect(latestPreview([msg('a', { kind: 'preview' }, `x\n\n${fence({ prUrl: 'p', previewUrl: null })}`)])?.previewUrl).toBeNull();
  });

  it('adds test=1 to the preview URL', () => {
    expect(testUrl('https://x.vercel.app')).toBe('https://x.vercel.app/?test=1');
    expect(testUrl('https://x.vercel.app/play?a=1')).toBe('https://x.vercel.app/play?a=1&test=1');
  });
});

describe('verdict', () => {
  const ok = { name: 'C1: lifts', pass: true };
  const bad = { name: 'C2: score', pass: false, detail: 'score=0' };

  it('passes only with assertions, all passing, and a clean console', () => {
    expect(computeVerdict([ok], [])).toBe('PASS');
    expect(computeVerdict([ok, bad], [])).toBe('BROKEN');
    expect(computeVerdict([ok], ['TypeError: x'])).toBe('BROKEN');
    expect(computeVerdict([], [])).toBe('BROKEN');
  });

  it('names the first failure in the headline', () => {
    expect(verdictHeadline({ verdict: 'PASS', assertions: [ok], consoleErrors: [] })).toBe('Krampus: PASS');
    expect(verdictHeadline({ verdict: 'BROKEN', assertions: [ok, bad], consoleErrors: [] })).toBe('Krampus: BROKEN - C2: score (score=0)');
    expect(firstFailure({ assertions: [ok], consoleErrors: ['boom'] })).toBe('console error: boom');
    expect(verdictHeadline({ verdict: 'BLOCKED', assertions: [], consoleErrors: [], reason: 'HTTP 401' })).toBe('Krampus: BLOCKED - HTTP 401');
  });

  it('turns malformed playtest output into failed assertions', () => {
    expect(normalizeAssertions('nope')[0]?.pass).toBe(false);
    expect(normalizeAssertions([{ name: 'a', pass: true }, { name: 'b' }, null])).toEqual([
      { name: 'a', pass: true },
      { name: 'assertion 2', pass: false, detail: 'malformed assertion (needs { name, pass })' },
      { name: 'assertion 3', pass: false, detail: 'malformed assertion (needs { name, pass })' },
    ]);
  });

  it('parses attempt labels', () => {
    expect(parseAttempt('2')).toBe(2);
    expect(parseAttempt(undefined)).toBe(1);
    expect(parseAttempt('x')).toBe(1);
  });
});

describe('findings and retry pair', () => {
  const v = { assertions: [{ name: 'C1: lifts', pass: true }, { name: 'C2: score', pass: false, detail: 'score=0' }], consoleErrors: ['TypeError: undefined'] };

  it('formats the findings section', () => {
    expect(findingsSection(v, 1)).toBe('Krampus findings (attempt 1):\n- Failed: C2: score - score=0\n- Console error: TypeError: undefined');
  });

  it('keeps new findings when details are too long', () => {
    const out = detailsWithFindings('x'.repeat(5000), 'Krampus findings (attempt 2):\n- Failed: y');
    expect(out.length).toBeLessThanOrEqual(4000);
    expect(out.endsWith('Krampus findings (attempt 2):\n- Failed: y')).toBe(true);
  });

  it('builds retry labels and text with the findings appended', () => {
    const pair = retryPair(wish, v, 1, 'msg_toy');
    expect(pair.buildLabels).toEqual({ kind: 'build', skill: 'gameplay', attempt: '2', toy: 'msg_toy' });
    const retried = parseWish(pair.buildText);
    expect(retried.criteria).toEqual(wish.criteria);
    expect(retried.details).toBe(`Let the sleigh flap twice.\n\n${findingsSection(v, 1)}`);
    const pt = pair.playtest('msg_newbuild');
    expect(pt.labels).toEqual({ kind: 'playtest', toy: 'msg_newbuild', attempt: '2' });
    expect(pt.text).toContain('msg_newbuild');
  });
});

describe('game helper arguments', () => {
  it('passes valid arguments through', () => {
    expect(gameCallArgs('seed', [42])).toEqual([42]);
    expect(gameCallArgs('press', ['Space'])).toEqual(['Space']);
    expect(gameCallArgs('press', ['KeyR', 100])).toEqual(['KeyR', 100]);
    expect(gameCallArgs('step', [0])).toEqual([0]);
    expect(gameCallArgs('pause', ['ignored'])).toEqual([]);
  });

  it('rejects bad arguments before they reach the page', () => {
    expect(() => gameCallArgs('seed', [Number.NaN])).toThrow(TypeError);
    expect(() => gameCallArgs('press', [''])).toThrow(TypeError);
    expect(() => gameCallArgs('press', ['Space', -1])).toThrow(TypeError);
    expect(() => gameCallArgs('step', [1.5])).toThrow(TypeError);
    expect(() => gameCallArgs('step', [-1])).toThrow(TypeError);
  });
});

describe('misc', () => {
  it('detects Vercel protection', () => {
    expect(blockedReason(401, 'https://x.vercel.app/', '')).toMatch(/401/);
    expect(blockedReason(200, 'https://vercel.com/login?next=x', '')).toMatch(/login/);
    expect(blockedReason(200, 'https://x.vercel.app/', 'Login – Vercel')).toMatch(/login/);
    expect(blockedReason(200, 'https://x.vercel.app/?test=1', 'Sleigh Run')).toBeNull();
  });

  it('computes GIF frame delays', () => {
    expect(frameDelays([0, 100, 230])).toEqual([100, 130, 1000]);
  });

  it('parses .env files', () => {
    expect(parseDotEnv('# c\nA=1\nexport B="two"\n\nC=\'3\'')).toEqual({ A: '1', B: 'two', C: '3' });
  });

  it('builds the droid exec arguments and card', () => {
    expect(authorArgs({ cwd: 'w', model: 'm', reasoning: 'medium', droidFile: 'd.md', promptFile: 'p.md' })).toEqual([
      'exec', '--auto', 'low', '--cwd', 'w', '-m', 'm', '-r', 'medium', '-o', 'json', '--append-system-prompt-file', 'd.md', '-f', 'p.md',
    ]);
    const card = cardMarkdown(wish);
    expect(card).toContain('# Toy: Double jump');
    expect(card).toContain('2. C2: Score still counts');
  });
});
