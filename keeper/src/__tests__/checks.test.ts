import { describe, expect, it } from 'vitest';
import {
  alertMessage,
  assessDaemons,
  dailyReport,
  diagnosisPrompt,
  lastDay,
  logCheck,
  overall,
  siteCheck,
  staleToys,
  toyCheck,
  type Check,
  type DaemonInstance,
  type ToyWithTimes,
} from '../checks.ts';

const NOW = Date.parse('2026-12-14T18:00:00.000Z');
const iso = (hoursBefore: number) => new Date(NOW - hoursBefore * 3_600_000).toISOString();

const inst = (daemon: string, alive: boolean, startedHoursAgo = 2): DaemonInstance => ({
  id: `dmni_${daemon}_${alive ? 'up' : 'down'}`,
  daemon,
  region: 'iad1',
  startedAt: iso(startedHoursAgo),
  alive,
  memoryMiB: 2048,
});

describe('siteCheck', () => {
  it('passes on HTTP 200 with the expected text', () => {
    expect(siteCheck('game', 200, '<title>Sleigh Run</title>', 'Sleigh Run').status).toBe('ok');
  });

  it('fails on no answer, a bad status, or the wrong page', () => {
    expect(siteCheck('game', null, '', 'Sleigh Run', 'ETIMEDOUT')).toMatchObject({ status: 'fail', detail: 'no answer (ETIMEDOUT)' });
    expect(siteCheck('game', 502, '', 'Sleigh Run').detail).toBe('HTTP 502');
    expect(siteCheck('game', 200, 'Deployment not found', 'Sleigh Run').status).toBe('fail');
  });
});

describe('assessDaemons', () => {
  it('is happy with one live instance of each', () => {
    const a = assessDaemons([inst('head-elf', true), inst('krampus', true, 0.5)], NOW);
    expect(a.checks.map((c) => c.status)).toEqual(['ok', 'ok']);
    expect(a.checks[1]?.detail).toBe('alive, up 30 min, 2 GiB');
    expect(a.restart).toEqual([]);
  });

  it('restarts instances that are not alive and fails the daemon with none alive', () => {
    const dead = inst('krampus', false);
    const a = assessDaemons([inst('head-elf', true), dead], NOW);
    expect(a.restart).toEqual([dead]);
    expect(a.checks[1]).toMatchObject({ name: 'daemon krampus', status: 'fail' });
  });

  it('reports a missing daemon without trying to restart anything', () => {
    const a = assessDaemons([inst('krampus', true)], NOW);
    expect(a.checks[0]).toMatchObject({ name: 'daemon head-elf', status: 'fail' });
    expect(a.restart).toEqual([]);
  });
});

describe('logCheck', () => {
  it('tolerates a few errors and warns on many', () => {
    expect(logCheck([], 6).status).toBe('ok');
    expect(logCheck(['x ERROR one'], 6).status).toBe('ok');
    expect(logCheck(Array.from({ length: 12 }, (_, i) => `e${i}`), 6).status).toBe('warn');
  });
});

const toys: ToyWithTimes[] = [
  { title: 'Sled', state: 'shipped', createdAt: iso(20), updatedAt: iso(19), shippedAt: iso(19), cost: { total: 1_000_000 }, verdicts: [{ verdict: 'BROKEN' }, { verdict: 'PASS' }] },
  { title: 'Snowfall dup', state: 'playtest', createdAt: iso(30), updatedAt: iso(17) },
  { title: 'Comet', state: 'building', createdAt: iso(1), updatedAt: iso(0.2), cost: { total: 200_000 } },
  { title: 'Old', state: 'shipped', createdAt: iso(60), updatedAt: iso(50), shippedAt: iso(50), cost: { total: 5 } },
];

describe('toys', () => {
  it('flags working toys that went quiet, never resting ones', () => {
    expect(staleToys(toys, NOW).map((t) => t.title)).toEqual(['Snowfall dup']);
    expect(toyCheck(toys, NOW)).toMatchObject({ status: 'warn', detail: 'stuck: Snowfall dup (playtest, 17 h quiet)' });
  });

  it('sums the last 24 hours', () => {
    expect(lastDay(toys, NOW)).toEqual({ wished: 2, shipped: ['Sled'], catches: 1, credits: 1_200_000 });
  });
});

describe('messages', () => {
  const checks: Check[] = [
    { name: 'game', status: 'ok', detail: 'HTTP 200' },
    { name: 'daemon krampus', status: 'fail', detail: '1 instance(s), none alive' },
  ];
  const base = { checks, actions: ['restarted krampus instance dmni_1'], diagnosis: null, now: NOW, workshopUrl: 'https://w.example', runUrl: null };

  it('overall is the worst status', () => {
    expect(overall(checks)).toBe('fail');
    expect(overall([checks[0]!])).toBe('ok');
  });

  it('the daily report has health, the last day, totals and gold', () => {
    const msg = dailyReport({
      ...base,
      state: { toys: toys as never, roster: [{ elf: 'Holly', gold: 182, won: 7, passed: 3, broken: 0 }], metrics: { shipped: 7, krampusCatches: 8, creditsUsed: 5_664_054 } },
    });
    const e = msg.embeds[0]!;
    expect(e.title).toBe('❌ Night Workshop daily report, 2026-12-14');
    expect(e.fields.map((f) => f.name)).toEqual(['Health', 'Last 24 hours', 'All time', 'Gold', 'Fixed']);
    expect(e.fields[2]?.value).toBe('7 shipped · 8 catches · 5.66M credits');
    expect(msg.allowed_mentions).toEqual({ parse: [] });
  });

  it('the alert lists checks and what the keeper fixed', () => {
    const msg = alertMessage({ ...base, state: null, diagnosis: 'Krampus crashed on start.' });
    expect(msg.embeds[0]?.fields.map((f) => f.name)).toEqual(['Checks', 'Fixed', 'Droid diagnosis']);
  });

  it('the diagnosis prompt carries the checks and the log lines, and forbids running anything', () => {
    const p = diagnosisPrompt(checks, ['2026 krampus ERROR boom'], []);
    expect(p).toContain('- [fail] daemon krampus: 1 instance(s), none alive');
    expect(p).toContain('2026 krampus ERROR boom');
    expect(p).toContain('Do not run commands');
  });
});
