import { describe, expect, it } from 'vitest';
import { computeMetrics, deriveAll, deriveToy, groupToys, toView, type TaskBundle } from '../lib/derive';
import { A, ALL, B, C, D, buildingToy, openToy, shippedToy } from './fixtures';

const byId = (id: string) => {
  const t = deriveAll(ALL).find((x) => x.id === id);
  if (!t) throw new Error(`no toy ${id}`);
  return t;
};

describe('groupToys', () => {
  it('ignores SPIKE tasks and groups retries and playtests under the original build', () => {
    const groups = groupToys(ALL);
    expect(groups.map((g) => g.id).sort()).toEqual([A, B, C, D].sort());
    const b = groups.find((g) => g.id === B);
    expect(b?.builds.map((t) => t.root.id)).toEqual([B, 'msg_b2_1']);
    // the retry's playtest names the retry build, not the original
    expect(b?.playtests.map((t) => t.root.id)).toEqual(['msg_b_p', 'msg_b2_p']);
  });

  it('drops orphan tasks whose toy is unknown', () => {
    const orphan = shippedToy.slice(2);
    expect(groupToys(orphan)).toEqual([]);
  });
});

describe('deriveToy', () => {
  it('open: a ready build with no bids', () => {
    const t = byId(A);
    expect(t).toMatchObject({ state: 'open', title: 'Double boost', skill: 'gameplay', attempts: 1, winner: null, playtestTaskId: 'msg_a_p' });
    expect(t.criteria).toEqual(['A second Space press in the air gives another upward impulse']);
  });

  it('bidding: bids on a ready build', () => {
    const [build, playtest] = openToy as [TaskBundle, TaskBundle];
    const withBid: TaskBundle = {
      ...build,
      replies: (buildingToy[0] as TaskBundle).replies.slice(0, 1).map((r) => ({ ...r, labels: { kind: 'bid', toy: A } })),
    };
    const [g] = groupToys([withBid, playtest]);
    expect(deriveToy(g!).state).toBe('bidding');
  });

  it('building: winner from the claim actor and the latest progress line', () => {
    const t = byId(C);
    expect(t).toMatchObject({ state: 'building', winner: 'Sprocket', latestProgress: 'Sprocket: added 160 flakes' });
    expect(t.bids).toEqual([expect.objectContaining({ elf: 'Sprocket', gold: 20, confidence: 0.8 })]);
  });

  it('shipped: verdict history, preview, PR, shipped URL and attempts', () => {
    const t = byId(B);
    expect(t.state).toBe('shipped');
    expect(t.attempts).toBe(2);
    expect(t.buildTaskId).toBe('msg_b2_1');
    expect(t.playtestTaskId).toBe('msg_b2_p');
    expect(t.prUrl).toBe('https://github.com/o/night-workshop/pull/3');
    expect(t.previewUrl).toBe('https://sleigh-a.vercel.app');
    expect(t.shippedUrl).toBe('https://sleigh-run.vercel.app');
    expect(t.verdicts.map((v) => v.verdict)).toEqual(['BROKEN', 'PASS']);
    expect(t.verdicts[0]).toMatchObject({ gifAttachmentId: 'att_gif_1', gifUrl: '/api/attachments/att_gif_1', vision: { visible: false, bug: 'no overlay' } });
    expect(t.winner).toBe('Tinsel');
    expect(t.timeline[0]?.kind).toBe('build-task');
    expect(t.timeline.map((e) => e.at)).toEqual([...t.timeline.map((e) => e.at)].sort());
  });

  it('broken: the latest verdict is BROKEN and no retry exists yet', () => {
    const [first, playtest] = shippedToy as [TaskBundle, TaskBundle];
    const [g] = groupToys([{ ...first, replies: first.replies.slice(0, 4) }, playtest]);
    expect(deriveToy(g!).state).toBe('broken');
  });

  it('playtest: build completed, retry pending verdict', () => {
    const [first, p1, b2, p2] = shippedToy as [TaskBundle, TaskBundle, TaskBundle, TaskBundle];
    const [g] = groupToys([{ ...first, replies: first.replies.slice(0, 5) }, p1, b2, { ...p2, replies: [] }]);
    expect(deriveToy(g!).state).toBe('playtest');
  });

  it('blocked: falls back to the Toy: line when the wish JSON is missing', () => {
    const t = byId(D);
    expect(t).toMatchObject({ state: 'blocked', title: 'Storm clouds', attempts: 3, blockedReason: 'needs a human' });
  });

  it('failed: a build task that failed with no retry', () => {
    const [build, playtest] = openToy as [TaskBundle, TaskBundle];
    const failed: TaskBundle = { ...build, root: { ...build.root, task: { state: 'failed', claim: null, result: null, reason: 'push timed out' } } };
    const [g] = groupToys([failed, playtest]);
    expect(deriveToy(g!)).toMatchObject({ state: 'failed', blockedReason: 'push timed out' });
  });

  it('failed: a closed reply retires a toy whose build completed but will never ship', () => {
    const [first, p1, b2, p2] = shippedToy as [TaskBundle, TaskBundle, TaskBundle, TaskBundle];
    const closedReply = { ...first.replies[0]!, id: 'msg_closed', text: 'Closed: duplicate of a toy that shipped', labels: { kind: 'closed', toy: B } };
    const [g] = groupToys([{ ...first, replies: [...first.replies.slice(0, 5), closedReply] }, p1, b2, { ...p2, replies: [] }]);
    expect(deriveToy(g!)).toMatchObject({ state: 'failed', blockedReason: 'Closed: duplicate of a toy that shipped' });
  });
});

describe('computeMetrics', () => {
  it('counts shipped, in progress, Krampus catches and average minutes to ship', () => {
    const toys = deriveAll(ALL).map(toView);
    expect(computeMetrics(toys)).toEqual({ shipped: 1, inProgress: 1, krampusCatches: 1, avgMinutesToShip: 30, creditsUsed: 0 });
  });

  it('has no average without shipped toys', () => {
    expect(computeMetrics([])).toEqual({ shipped: 0, inProgress: 0, krampusCatches: 0, avgMinutesToShip: null, creditsUsed: 0 });
  });
});
