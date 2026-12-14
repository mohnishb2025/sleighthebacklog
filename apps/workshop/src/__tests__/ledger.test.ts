import { describe, expect, it } from 'vitest';
import { computeRoster, deriveToy, groupToys, toBoardMsg, type BoardMsg, type TaskBundle } from '../lib/derive';
import { B, shippedToy } from './fixtures';

const json = (v: unknown) => `\n\n\`\`\`json\n${JSON.stringify(v, null, 2)}\n\`\`\``;

function award(id: string, toy: string, winner: string, gold: number, at: string): BoardMsg {
  const m = toBoardMsg({
    id,
    text: `${winner} wins at ${gold} gold${json({ winner, profile: `elf-${winner.toLowerCase()}`, bid: { gold, confidence: 0.8 }, reason: 'auction' })}`,
    labels: { kind: 'award', toy },
    by: { actor: 'vercel:user:x+head-elf', profile: 'head-elf' },
    createdAt: at,
    attachments: [],
  });
  if (!m) throw new Error('bad award fixture');
  return m;
}

/** The shipped Pause menu toy with an award on each build attempt: Tinsel at 12 gold, then Tinsel at 10. */
function withAwards(): TaskBundle[] {
  return shippedToy.map((b) => {
    if (b.root.id === B) return { ...b, replies: [...b.replies, award('aw1', B, 'Tinsel', 12, '2026-12-13T23:00:20.000Z')] };
    if (b.root.id === 'msg_b2_1') return { ...b, replies: [...b.replies, award('aw2', B, 'Tinsel', 10, '2026-12-13T23:08:30.000Z')] };
    return b;
  });
}

describe('ledger', () => {
  it('fines half the bid (rounded up) for BROKEN and pays the bid for PASS, per attempt', () => {
    const [g] = groupToys(withAwards());
    const toy = deriveToy(g!);
    expect(toy.awards).toEqual([
      { elf: 'Tinsel', gold: 12, attempt: 1 },
      { elf: 'Tinsel', gold: 10, attempt: 2 },
    ]);
    expect(toy.ledger.map((l) => [l.elf, l.verdict, l.delta])).toEqual([
      ['Tinsel', 'BROKEN', -6],
      ['Tinsel', 'PASS', 10],
    ]);
  });

  it('labels award replies as awards in the timeline', () => {
    const [g] = groupToys(withAwards());
    expect(deriveToy(g!).timeline.filter((e) => e.kind === 'award')).toHaveLength(2);
  });

  it('ignores BLOCKED verdicts: no gold change, no catch, not on the Booth', () => {
    const bundles = withAwards().map((b) => {
      if (b.root.id !== 'msg_b2_1') return b;
      const blocked = toBoardMsg({
        id: 'blk',
        text: `Krampus: BLOCKED - the build thread has no preview URL${json({ verdict: 'BLOCKED', reason: 'no preview' })}`,
        labels: { kind: 'verdict', toy: B },
        by: { actor: 'u+krampus', profile: 'krampus' },
        createdAt: '2026-12-13T23:15:00.000Z',
        attachments: [],
      });
      return { ...b, replies: [...b.replies, blocked!] };
    });
    const [g] = groupToys(bundles);
    const toy = deriveToy(g!);
    expect(toy.ledger.map((l) => l.verdict)).toEqual(['BROKEN', 'PASS']);
    expect(toy.verdicts.map((v) => v.verdict)).toEqual(['BROKEN', 'PASS']);
    expect(toy.timeline.some((e) => e.id === 'blk')).toBe(true);
  });

  it('pays nothing when there was no auction', () => {
    const [g] = groupToys(shippedToy);
    expect(deriveToy(g!).ledger).toEqual([]);
  });
});

describe('computeRoster', () => {
  it('starts every elf at 100 gold and applies the ledger, richest first', () => {
    const [g] = groupToys(withAwards());
    const roster = computeRoster([deriveToy(g!)]);
    expect(roster).toEqual([
      { elf: 'Tinsel', gold: 104, won: 2, passed: 1, broken: 1, buildCredits: 0, builds: 0 },
      { elf: 'Holly', gold: 100, won: 0, passed: 0, broken: 0, buildCredits: 0, builds: 0 },
      { elf: 'Sprocket', gold: 100, won: 0, passed: 0, broken: 0, buildCredits: 0, builds: 0 },
    ]);
  });

  it('ignores a send-back for a merge conflict', () => {
    const roster = computeRoster([
      {
        awards: [{ elf: 'Holly', gold: 30, attempt: 1 }],
        ledger: [],
      },
    ]);
    expect(roster.find((r) => r.elf === 'Holly')).toMatchObject({ gold: 100, won: 1 });
  });
});
