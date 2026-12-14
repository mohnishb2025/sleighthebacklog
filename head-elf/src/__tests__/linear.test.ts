import { describe, expect, it } from 'vitest';
import { issueDescription, Linear, linearFromEnv, pickTeam, stateFor, type LinearTeam, type WorkflowState } from '../linear.ts';

const STATES: WorkflowState[] = [
  { id: 's-backlog', name: 'Backlog', type: 'backlog' },
  { id: 's-todo', name: 'Todo', type: 'unstarted' },
  { id: 's-prog', name: 'In Progress', type: 'started' },
  { id: 's-rev', name: 'In Review', type: 'started' },
  { id: 's-done', name: 'Done', type: 'completed' },
  { id: 's-cancel', name: 'Canceled', type: 'canceled' },
];
const TEAM: LinearTeam = { id: 't1', key: 'NW', name: 'Night Workshop', states: STATES };

describe('stateFor', () => {
  it('maps each step to the usual state names', () => {
    expect(stateFor(STATES, 'todo')?.id).toBe('s-todo');
    expect(stateFor(STATES, 'progress')?.id).toBe('s-prog');
    expect(stateFor(STATES, 'review')?.id).toBe('s-rev');
    expect(stateFor(STATES, 'done')?.id).toBe('s-done');
    expect(stateFor(STATES, 'canceled')?.id).toBe('s-cancel');
  });

  it('falls back to state types when a team renamed its states', () => {
    const custom: WorkflowState[] = [
      { id: 'a', name: 'Inbox', type: 'unstarted' },
      { id: 'b', name: 'Doing', type: 'started' },
      { id: 'c', name: 'Shipped', type: 'completed' },
    ];
    expect(stateFor(custom, 'todo')?.id).toBe('a');
    expect(stateFor(custom, 'review')?.id).toBe('b');
    expect(stateFor(custom, 'done')?.id).toBe('c');
    expect(stateFor(custom, 'canceled')).toBeNull();
  });
});

describe('pickTeam', () => {
  const other: LinearTeam = { ...TEAM, id: 't2', key: 'ENG', name: 'Engineering' };
  it('matches the team by name or key, ignoring case', () => {
    expect(pickTeam([TEAM, other], 'night workshop')?.id).toBe('t1');
    expect(pickTeam([TEAM, other], 'eng')?.id).toBe('t2');
    expect(pickTeam([TEAM, other], 'nope')).toBeNull();
  });

  it('uses the only team when none is named, and refuses to guess between several', () => {
    expect(pickTeam([TEAM])?.id).toBe('t1');
    expect(pickTeam([TEAM, other])).toBeNull();
  });
});

/** A fake Linear GraphQL API that records calls and answers by operation. */
function fakeLinear(opts: { existing?: boolean; fail?: string } = {}) {
  const calls: { query: string; variables: Record<string, unknown>; auth: string }[] = [];
  const fetchFn = async (_url: string, init: { headers: Record<string, string>; body: string }) => {
    const { query, variables } = JSON.parse(init.body) as { query: string; variables: Record<string, unknown> };
    calls.push({ query, variables, auth: init.headers.authorization ?? '' });
    const reply = (data: unknown, ok = true, errors?: unknown[]) => ({ ok, status: ok ? 200 : 400, json: async () => (errors ? { errors } : { data }) });
    if (opts.fail && query.includes(opts.fail)) return reply(null, false, [{ message: 'Authentication required' }]);
    if (query.includes('teams(')) return reply({ teams: { nodes: [{ ...TEAM, states: { nodes: STATES } }] } });
    if (query.includes('attachmentsForURL')) {
      return reply({ attachmentsForURL: { nodes: opts.existing ? [{ issue: { id: 'i1', identifier: 'NW-1', url: 'https://linear.app/x/NW-1' } }] : [] } });
    }
    if (query.includes('issueCreate')) return reply({ issueCreate: { success: true, issue: { id: 'i2', identifier: 'NW-2', url: 'https://linear.app/x/NW-2' } } });
    return reply({ ok: { success: true } });
  };
  return { calls, linear: new Linear({ apiKey: 'lin_api_test', workshopUrl: 'https://w.example/', fetchFn }) };
}

const toy = { toyId: 'msg_toy_1', title: 'Twinkling stars', description: 'desc' };

describe('Linear', () => {
  it('sends the personal key without "Bearer"', async () => {
    const { calls, linear } = fakeLinear();
    await linear.team();
    expect(calls[0]?.auth).toBe('lin_api_test');
  });

  it('creates an issue in the step state and links it to the toy timeline when there is none', async () => {
    const { calls, linear } = fakeLinear();
    const issue = await linear.ensureIssue(toy, 'progress');
    expect(issue.identifier).toBe('NW-2');
    const create = calls.find((c) => c.query.includes('issueCreate'));
    expect(create?.variables.input).toEqual({ teamId: 't1', title: 'Toy: Twinkling stars', description: 'desc', stateId: 's-prog' });
    const link = calls.find((c) => c.query.includes('attachmentLinkURL'));
    expect(link?.variables).toMatchObject({ issueId: 'i2', url: 'https://w.example/toys/msg_toy_1' });
  });

  it('reuses the issue already linked to the toy', async () => {
    const { calls, linear } = fakeLinear({ existing: true });
    expect((await linear.ensureIssue(toy)).identifier).toBe('NW-1');
    expect(calls.some((c) => c.query.includes('issueCreate'))).toBe(false);
  });

  it('update moves the issue and comments', async () => {
    const { calls, linear } = fakeLinear({ existing: true });
    await linear.update(toy, { step: 'done', comment: 'Krampus: PASS' });
    expect(calls.find((c) => c.query.includes('issueUpdate'))?.variables).toEqual({ id: 'i1', input: { stateId: 's-done' } });
    expect(calls.find((c) => c.query.includes('commentCreate'))?.variables).toEqual({ input: { issueId: 'i1', body: 'Krampus: PASS' } });
  });

  it('update never throws and reports why it skipped', async () => {
    const { linear } = fakeLinear({ fail: 'attachmentsForURL' });
    const logs: string[] = [];
    expect(await linear.update(toy, { step: 'done', comment: 'x', log: (m) => logs.push(m) })).toBeNull();
    expect(logs[0]).toMatch(/Linear update skipped: Linear: Authentication required/);
  });
});

describe('linearFromEnv', () => {
  it('is off without a key and reads team and workshop URL when set', () => {
    expect(linearFromEnv({})).toBeNull();
    const l = linearFromEnv({ LINEAR_API_KEY: 'k', LINEAR_TEAM: 'NW', WORKSHOP_URL: 'https://w.example' });
    expect(l?.toyUrl('a b')).toBe('https://w.example/toys/a%20b');
  });
});

describe('issueDescription', () => {
  it('lists the criteria and links the timeline', () => {
    const d = issueDescription({ details: 'Stars twinkle.', criteria: ['At least 40 stars', 'Brightness changes'], skill: 'fx' }, 'https://w.example/toys/x');
    expect(d).toContain('- At least 40 stars');
    expect(d).toContain('Timeline: https://w.example/toys/x');
  });
});
