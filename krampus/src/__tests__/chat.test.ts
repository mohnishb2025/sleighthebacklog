import { describe, expect, it } from 'vitest';
import type { Board } from '../../../head-elf/src/board.ts';
import { askPrompt, boardContext, clip, fileWish, parseRequest, parseWishReply, RateLimiter, statusReply, wishesInLastHour, type WorkshopState } from '../chat.ts';

const STATE: WorkshopState = {
  toys: [
    {
      id: 't1',
      title: 'Sled',
      state: 'shipped',
      attempts: 2,
      winner: 'Sprocket',
      createdAt: '2026-12-14T02:02:31Z',
      bids: [{ elf: 'Sprocket', gold: 34, confidence: 0.72 }],
      verdicts: [
        { verdict: 'BROKEN', headline: 'Krampus: BROKEN', attempt: 1, assertions: [{ name: 'C1: Sled moves smoothly', pass: false, detail: 'checked the player sleigh' }] },
        { verdict: 'PASS', headline: 'Krampus: PASS', attempt: 2, assertions: [{ name: 'C1', pass: true }] },
      ],
      ledger: [{ elf: 'Sprocket', verdict: 'PASS', delta: 34, attempt: 2 }],
      shippedUrl: 'https://sleigh-run-chi.vercel.app',
    },
    { id: 't2', title: 'Christmas tree', state: 'building', attempts: 1, winner: null, createdAt: '2026-12-14T05:50:00Z' },
  ],
  roster: [{ elf: 'Sprocket', gold: 127, won: 6, passed: 2, broken: 2 }],
};

describe('parseRequest', () => {
  it('reads help, status, wishes and questions, ignoring mentions', () => {
    expect(parseRequest('<@123>')).toEqual({ kind: 'help' });
    expect(parseRequest('<@!123> hi!')).toEqual({ kind: 'help' });
    expect(parseRequest('<@123> status')).toEqual({ kind: 'status' });
    expect(parseRequest("<@123> what's going on?")).toEqual({ kind: 'status' });
    expect(parseRequest('<@123> wish: a shooting star')).toEqual({ kind: 'wish', text: 'a shooting star' });
    expect(parseRequest('<@123> I wish the moon had a face')).toEqual({ kind: 'wish', text: 'the moon had a face' });
    expect(parseRequest('<@123> why did Sled break the first time?')).toEqual({ kind: 'ask', text: 'why did Sled break the first time?' });
  });
});

describe('RateLimiter', () => {
  it('allows max events per window per key', () => {
    const r = new RateLimiter(2, 1000);
    expect([r.allow('a', 0), r.allow('a', 10), r.allow('a', 20)]).toEqual([true, true, false]);
    expect(r.allow('b', 20)).toBe(true);
    expect(r.allow('a', 1001)).toBe(true);
  });
});

describe('statusReply', () => {
  it('lists toys with their state, elf and attempt, then the gold', () => {
    const text = statusReply(STATE, 'https://w.example');
    expect(text).toContain('🎁 **Sled**: shipped · Sprocket · attempt 2');
    expect(text).toContain('🔨 **Christmas tree**: building');
    expect(text).toContain('Gold: Sprocket 127g');
    expect(text).toContain('https://w.example');
  });
});

describe('boardContext', () => {
  it('summarizes verdicts with their failed checks and gold', () => {
    const ctx = JSON.parse(boardContext(STATE)) as { toys: { title: string; verdicts: { failed: string[] }[]; gold: string[] }[] };
    expect(ctx.toys[0]?.verdicts[0]?.failed).toEqual(['C1: Sled moves smoothly: checked the player sleigh']);
    expect(ctx.toys[0]?.gold).toEqual(['Sprocket +34 (PASS, attempt 2)']);
  });

  it('drops the oldest toys to stay under the size cap', () => {
    const big = { ...STATE, toys: Array.from({ length: 200 }, (_, i) => ({ ...STATE.toys[0]!, title: `Toy ${i}` })) };
    const ctx = boardContext(big, 3000);
    expect(ctx.length).toBeLessThanOrEqual(3000);
    expect(ctx).toContain('Toy 0');
    expect(ctx).not.toContain('Toy 199');
  });
});

describe('askPrompt', () => {
  it('carries the data, the question and the previous answer', () => {
    const p = askPrompt('and who fixed it?', '{"toys":[]}', 'Sled broke because I checked the wrong sleigh.');
    expect(p).toContain('Workshop data (JSON): {"toys":[]}');
    expect(p).toContain('Your previous message in this conversation: Sled broke');
    expect(p).toContain('Their message: and who fixed it?');
    expect(p).toMatch(/Never invent/);
  });
});

describe('parseWishReply', () => {
  it('accepts a valid wish', () => {
    const r = parseWishReply('{"title":"Shooting star","details":"A star streaks by.","criteria":["state().fx.shootingStar exists"],"skill":"fx"}');
    expect(r).toEqual({ wish: { title: 'Shooting star', details: 'A star streaks by.', criteria: ['state().fx.shootingStar exists'], skill: 'fx' } });
  });

  it('passes on a refusal and rejects malformed wishes', () => {
    expect(parseWishReply('{"error":"not about this game"}')).toEqual({ error: 'not about this game' });
    expect(parseWishReply('{"title":"x","criteria":[],"skill":"fx"}')).toMatchObject({ error: expect.stringMatching(/could not make a wish/) });
  });
});

describe('fileWish', () => {
  it('creates the build and playtest tasks and makes the playtest wait for the build', async () => {
    const calls: string[] = [];
    let n = 0;
    const board = {
      createTask: async (_ch: string, text: string, labels: Record<string, string>) => {
        calls.push(`create ${labels.kind} ${text.split('\n')[0]}`);
        return { id: `msg_${++n}_1` };
      },
      setNeeds: async (id: string, needs: string[]) => {
        calls.push(`needs ${id} ${needs.join(',')}`);
        return null;
      },
    } as unknown as Board;
    const ids = await fileWish(board, 'workshop/nice-list', { title: 'Shooting star', details: '', criteria: ['visible'], skill: 'fx' });
    expect(ids).toEqual({ build: 'msg_1_1', playtest: 'msg_2_1' });
    expect(calls).toEqual(['create build Toy: Shooting star', 'create playtest Playtest: Shooting star', 'needs msg_2_1 msg_1_1']);
  });
});

describe('helpers', () => {
  it('counts wishes in the last hour and clips long messages', () => {
    expect(wishesInLastHour(STATE, Date.parse('2026-12-14T06:30:00Z'))).toBe(1);
    expect(clip('x'.repeat(3000)).length).toBe(1900);
    expect(clip('short')).toBe('short');
  });
});
