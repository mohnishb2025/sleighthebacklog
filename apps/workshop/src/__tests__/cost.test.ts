import { describe, expect, it } from 'vitest';
import { computeMetrics, computeRoster, deriveToy, formatCredits, groupToys, toBoardMsg, type BoardMsg, type TaskBundle } from '../lib/derive';
import { formatBuildTaskText } from '../lib/wish';

const json = (v: unknown) => `\n\n\`\`\`json\n${JSON.stringify(v, null, 2)}\n\`\`\``;
let seq = 0;
function msg(text: string, labels: Record<string, string>, profile: string, at: string, task?: Record<string, unknown>): BoardMsg {
  const m = toBoardMsg({ id: `m${++seq}`, text, labels, by: { actor: `u+${profile}`, profile }, createdAt: at, attachments: [], ...(task ? { task } : {}) });
  if (!m) throw new Error('bad fixture');
  return m;
}

const wish = { title: 'Twinkling stars', details: '', criteria: ['At least 40 stars'], skill: 'fx' as const };
const BUILD = 'msg_stars_1';

function starsToy(): TaskBundle[] {
  return [
    {
      root: msg(formatBuildTaskText(wish), { kind: 'build', skill: 'fx', attempt: '1' }, 'owner', '2026-12-14T05:37:42.000Z', { state: 'completed' }),
      replies: [
        msg(`Tinsel bids 22 gold${json({ elf: 'Tinsel', gold: 22, confidence: 0.85, factoryCredits: 40_000 })}`, { kind: 'bid', toy: BUILD }, 'elf-tinsel', '2026-12-14T05:38:09.000Z'),
        msg(`Holly bids 14 gold${json({ elf: 'Holly', gold: 14, confidence: 0.93, factoryCredits: 60_000 })}`, { kind: 'bid', toy: BUILD }, 'elf-holly', '2026-12-14T05:38:09.500Z'),
        msg(`Holly's build is up${json({ elf: 'Holly', previewUrl: 'https://p.vercel.app', droidUsage: { factory_credits: 1_200_000 } })}`, { kind: 'preview', toy: BUILD }, 'elf-holly', '2026-12-14T05:44:30.000Z'),
        msg(`Krampus: PASS${json({ verdict: 'PASS', assertions: [], consoleErrors: [], factoryCredits: 300_000 })}`, { kind: 'verdict', toy: BUILD }, 'krampus', '2026-12-14T05:46:00.000Z'),
      ],
    },
  ].map((b) => ({ ...b, root: { ...b.root, id: BUILD } }));
}

describe('real cost', () => {
  it('adds up quote, build and playtest credits for a toy', () => {
    const [g] = groupToys(starsToy());
    const toy = deriveToy(g!);
    expect(toy.cost).toEqual({ quotes: 100_000, builds: 1_200_000, playtests: 300_000, total: 1_600_000 });
    expect(toy.buildCosts).toEqual([{ elf: 'Holly', credits: 1_200_000 }]);
  });

  it('puts build credits on the roster and the total in the metrics', () => {
    const [g] = groupToys(starsToy());
    const toy = deriveToy(g!);
    expect(computeRoster([toy]).find((r) => r.elf === 'Holly')).toMatchObject({ buildCredits: 1_200_000, builds: 1 });
    expect(computeMetrics([toy]).creditsUsed).toBe(1_600_000);
  });
});

describe('formatCredits', () => {
  it('shortens big numbers', () => {
    expect(formatCredits(950)).toBe('950');
    expect(formatCredits(10_444)).toBe('10.4k');
    expect(formatCredits(345_000)).toBe('345k');
    expect(formatCredits(2_500_000)).toBe('2.5M');
  });
});
