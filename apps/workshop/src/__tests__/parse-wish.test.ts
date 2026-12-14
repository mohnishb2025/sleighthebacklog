import { describe, expect, it } from 'vitest';
import { formatBuildTaskText as headElfBuildText, formatPlaytestTaskText as headElfPlaytestText } from '../../../../head-elf/src/toy.ts';
import { parseVerdict, toBoardMsg } from '../lib/derive';
import { extractFencedJson, firstUrl, parseReply, parseWishText } from '../lib/parse';
import { createWishTasks, formatBuildTaskText, formatPlaytestTaskText, validateWish, type WishBoard } from '../lib/wish';

describe('reply parsing', () => {
  it('reads the headline and the last fenced json block', () => {
    const text = 'Tinsel bids 12 gold\n\n```json\n{"gold": 1}\n```\n\n```json\n{\n  "gold": 12\n}\n```';
    expect(parseReply(text)).toEqual({ headline: 'Tinsel bids 12 gold', payload: { gold: 12 } });
  });

  it('tolerates CRLF, no block, broken JSON and non-object payloads', () => {
    expect(parseReply('hi\r\n\r\n```json\r\n{"a":1}\r\n```').payload).toEqual({ a: 1 });
    expect(parseReply('just text')).toEqual({ headline: 'just text', payload: null });
    expect(parseReply('x\n```json\n{oops\n```').payload).toBeNull();
    expect(extractFencedJson('x\n```json\n[1]\n```')).toEqual([1]);
    expect(parseReply('x\n```json\n[1]\n```').payload).toBeNull();
  });

  it('reads a wish from build text and from a playtest payload', () => {
    const wish = { title: 'Combo meter', details: 'd', criteria: ['3 presents'], skill: 'ui' as const };
    expect(parseWishText(formatBuildTaskText(wish))).toEqual(wish);
    expect(parseWishText(formatPlaytestTaskText(wish, 'msg_1'))).toEqual(wish);
  });

  it('finds the first URL in a headline', () => {
    expect(firstUrl('Shipped to https://sleigh.vercel.app.')).toBe('https://sleigh.vercel.app.');
    expect(firstUrl('nothing')).toBeNull();
  });

  it('parses a verdict from its attachment when the payload has no GIF id', () => {
    const m = toBoardMsg({
      id: 'msg_v',
      text: 'Krampus: BROKEN, the sleigh never moves',
      labels: { kind: 'verdict' },
      createdAt: '2026-12-13T23:00:00.000Z',
      attachments: [{ id: 'att_1', name: 'replay.gif', type: 'image/gif', size: 10 }],
    });
    expect(parseVerdict(m!, 1)).toMatchObject({ verdict: 'BROKEN', gifAttachmentId: 'att_1', gifUrl: '/api/attachments/att_1' });
  });
});

describe('wish validation', () => {
  it('accepts and normalizes a valid wish', () => {
    expect(validateWish({ title: '  Pause\n menu ', details: ' x ', criteria: ['Esc  pauses'], skill: 'ui' })).toEqual({
      ok: true,
      wish: { title: 'Pause menu', details: 'x', criteria: ['Esc pauses'], skill: 'ui' },
    });
    expect(validateWish({ title: 'T', criteria: ['c'], skill: 'fx' })).toMatchObject({ ok: true, wish: { details: '' } });
  });

  it.each([
    ['no title', { title: '  ', criteria: ['c'], skill: 'ui' }],
    ['no criteria', { title: 'T', criteria: [], skill: 'ui' }],
    ['four criteria', { title: 'T', criteria: ['a', 'b', 'c', 'd'], skill: 'ui' }],
    ['empty criterion', { title: 'T', criteria: ['a', ' '], skill: 'ui' }],
    ['bad skill', { title: 'T', criteria: ['a'], skill: 'art' }],
    ['long details', { title: 'T', details: 'x'.repeat(4001), criteria: ['a'], skill: 'ui' }],
    ['not an object', 'wish'],
  ])('rejects %s', (_name, input) => {
    const r = validateWish(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBeGreaterThan(0);
  });

  it('formats task text exactly like head-elf', () => {
    const wish = { title: 'Pause menu', details: 'Esc pauses the game', criteria: ['Esc pauses', 'Esc resumes'], skill: 'ui' as const };
    expect(formatBuildTaskText(wish)).toBe(headElfBuildText(wish));
    expect(formatPlaytestTaskText(wish, 'msg_x_1')).toBe(headElfPlaytestText(wish, 'msg_x_1'));
    const noDetails = { ...wish, details: '' };
    expect(formatBuildTaskText(noDetails)).toBe(headElfBuildText(noDetails));
  });

  it('creates the build task, the playtest task, then makes the playtest need the build', async () => {
    const calls: unknown[] = [];
    let n = 0;
    const fake: WishBoard = {
      tasks: {
        create: async (channel, input) => {
          calls.push(['create', channel, input.labels, input.text.split('\n', 1)[0]]);
          return { task: { id: `msg_${++n}` } };
        },
        needs: async (id, needs) => {
          calls.push(['needs', id, needs]);
          return {};
        },
      },
    };
    const wish = { title: 'Snowfall', details: '', criteria: ['150 flakes'], skill: 'fx' as const };
    await expect(createWishTasks(fake, wish)).resolves.toEqual({ buildTaskId: 'msg_1', playtestTaskId: 'msg_2' });
    expect(calls).toEqual([
      ['create', 'workshop/nice-list', { kind: 'build', skill: 'fx', attempt: '1' }, 'Toy: Snowfall'],
      ['create', 'workshop/nice-list', { kind: 'playtest', toy: 'msg_1', attempt: '1' }, 'Playtest: Snowfall'],
      ['needs', 'msg_2', ['msg_1']],
    ]);
  });
});
