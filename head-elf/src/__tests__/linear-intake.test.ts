import { describe, expect, it } from 'vitest';
import type { Board } from '../board.ts';
import type { ExecFn } from '../exec.ts';
import type { Linear, LinearWishIssue } from '../linear.ts';
import { alreadyTaken, criteriaFromDescription, detailsFromDescription, directWish, intakeLinearWishes, skillFromLabels } from '../linear-intake.ts';

const W = 'https://w.example';

const issue = (over: Partial<LinearWishIssue> = {}): LinearWishIssue => ({
  id: 'i1',
  identifier: 'MOH-7',
  title: 'Shooting star',
  description: '',
  url: 'https://linear.app/x/MOH-7',
  createdAt: '2026-12-14T07:40:00Z',
  labels: ['wish'],
  attachmentUrls: [],
  ...over,
});

describe('reading a hand-written wish from an issue', () => {
  const description = ['A star streaks across the sky now and then.', '', '**Acceptance criteria**', '- [ ] state().fx.shootingStar exists', '* It crosses in under 2 s', '1. It never hits the sleigh', '- a fourth one is dropped'].join('\n');

  it('takes bullet, checkbox and numbered lines as criteria, at most 3', () => {
    expect(criteriaFromDescription(description)).toEqual(['state().fx.shootingStar exists', 'It crosses in under 2 s', 'It never hits the sleigh']);
  });

  it('keeps the prose as details, without bullets or headings', () => {
    expect(detailsFromDescription(description)).toBe('A star streaks across the sky now and then.');
  });

  it('reads the skill from a label, defaulting to gameplay', () => {
    expect(skillFromLabels(['wish', 'FX'])).toBe('fx');
    expect(skillFromLabels(['wish'])).toBeNull();
    expect(directWish(issue({ description, labels: ['wish', 'fx'] }))).toMatchObject({ title: 'Shooting star', skill: 'fx', criteria: expect.any(Array) });
    expect(directWish(issue({ description }))?.skill).toBe('gameplay');
  });

  it('needs a model when there are no criteria', () => {
    expect(directWish(issue({ description: 'Make it snow harder.' }))).toBeNull();
  });

  it('skips issues already linked to the workshop', () => {
    expect(alreadyTaken(issue({ attachmentUrls: [`${W}/toys/msg_1`] }), W)).toBe(true);
    expect(alreadyTaken(issue({ attachmentUrls: ['https://github.com/x'] }), W)).toBe(false);
  });
});

function fakes(issues: LinearWishIssue[], droidReply?: string, failList = false) {
  const events: string[] = [];
  const linear = {
    workshop: W,
    toyUrl: (id: string) => `${W}/toys/${id}`,
    issuesWithLabel: async () => {
      if (failList) throw new Error('Linear: Authentication required');
      return issues;
    },
    linkIssue: async (id: string, url: string) => void events.push(`link ${id} ${url}`),
    comment: async (id: string, body: string) => void events.push(`comment ${id} ${body.split('\n')[0]}`),
  } as unknown as Linear;
  let n = 0;
  const board = {
    createTask: async (_c: string, text: string) => {
      events.push(`task ${text.split('\n')[0]}`);
      return { id: `msg_${++n}_1` };
    },
    setNeeds: async () => null,
  } as unknown as Board;
  const exec = (async () => {
    events.push('droid');
    return { code: 0, stdout: JSON.stringify({ is_error: false, result: droidReply ?? '', usage: { factory_credits: 9000 } }), stderr: '', timedOut: false, aborted: false };
  }) as unknown as ExecFn;
  const logs: string[] = [];
  return {
    events,
    logs,
    deps: { linear, board, channel: 'workshop/nice-list', exec, droidPath: 'droid', model: 'claude-sonnet-5', workDir: 'C:/tmp/intake-test', log: (m: string) => logs.push(m), logError: (m: string) => logs.push(`ERR ${m}`) },
  };
}

describe('intakeLinearWishes', () => {
  it('files a hand-written wish without a model, then links and comments the issue', async () => {
    const f = fakes([issue({ description: 'Stars!\n- state().fx.shootingStar exists', labels: ['wish', 'fx'] })]);
    expect(await intakeLinearWishes(f.deps, 1)).toBe(1);
    expect(f.events).toEqual([
      'task Toy: Shooting star',
      'task Playtest: Shooting star',
      `link i1 ${W}/toys/msg_1_1`,
      'comment i1 On the Nice List as **Shooting star** (fx). The elves are bidding.',
    ]);
  });

  it('asks the model to write criteria when the issue has none', async () => {
    const reply = '{"title":"Heavier snow","details":"More flakes.","criteria":["state().fx.snow.count is at least 300"],"skill":"fx"}';
    const f = fakes([issue({ title: 'More snow', description: 'Make it snow harder.' })], reply);
    expect(await intakeLinearWishes(f.deps, 1)).toBe(1);
    expect(f.events[0]).toBe('droid');
    expect(f.events).toContain('task Toy: Heavier snow');
  });

  it('marks a refused issue so it is not tried again', async () => {
    const f = fakes([issue({ title: 'Do my taxes', description: 'please' })], '{"error":"not about this game"}');
    expect(await intakeLinearWishes(f.deps, 1)).toBe(0);
    expect(f.events).toEqual(['droid', `link i1 ${W}/#not-a-wish-MOH-7`, 'comment i1 The Night Workshop did not take this wish: not about this game']);
  });

  it('skips taken issues, honours max, and never throws', async () => {
    const f = fakes([issue({ attachmentUrls: [`${W}/toys/x`] }), issue({ id: 'i2', identifier: 'MOH-8', description: '- a' }), issue({ id: 'i3', description: '- b' })]);
    expect(await intakeLinearWishes(f.deps, 1)).toBe(1);
    expect(f.events.filter((e) => e.startsWith('link'))).toEqual([`link i2 ${W}/toys/msg_1_1`]);
    expect(await intakeLinearWishes(f.deps, 0)).toBe(0);

    const broken = fakes([], undefined, true);
    expect(await intakeLinearWishes(broken.deps, 1)).toBe(0);
    expect(broken.logs[0]).toMatch(/could not list wish issues: Linear: Authentication required/);
  });
});
