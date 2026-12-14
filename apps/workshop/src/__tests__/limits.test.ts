import { describe, expect, it } from 'vitest';
import { checkWishLimits, loadWishLimits, visitorKey, type WishLimits } from '../lib/limits';

const MIN = 60_000;
const HOUR = 60 * MIN;
const now = Date.parse('2026-12-14T06:00:00Z');
const limits: WishLimits = { perHour: 6, perDay: 30, perVisitor: 2, visitorWindowMs: 10 * MIN, paused: false };

describe('loadWishLimits', () => {
  it('uses the defaults', () => {
    expect(loadWishLimits({})).toEqual(limits);
  });

  it('reads overrides and the off switch, ignoring bad numbers', () => {
    const l = loadWishLimits({ WISH_LIMIT_PER_HOUR: '3', WISH_LIMIT_PER_DAY: 'lots', WISHES_PAUSED: 'true', WISH_LIMIT_VISITOR_WINDOW_MIN: '5' });
    expect(l).toMatchObject({ perHour: 3, perDay: 30, paused: true, visitorWindowMs: 5 * MIN });
  });
});

describe('checkWishLimits', () => {
  it('allows a wish when nothing is near a limit', () => {
    expect(checkWishLimits(limits, now, [now - 2 * HOUR], [])).toEqual({ ok: true });
  });

  it('refuses everything while paused', () => {
    expect(checkWishLimits({ ...limits, paused: true }, now, [], [])).toMatchObject({ ok: false, status: 503 });
  });

  it('limits one visitor to 2 wishes per 10 minutes and says when to retry', () => {
    const r = checkWishLimits(limits, now, [], [now - 8 * MIN, now - 1 * MIN]);
    expect(r).toMatchObject({ ok: false, status: 429, retryAfterSec: 2 * 60 });
  });

  it('forgets visitor wishes older than the window', () => {
    expect(checkWishLimits(limits, now, [], [now - 11 * MIN, now - 1 * MIN])).toEqual({ ok: true });
  });

  it('caps all wishes at 6 in the last hour', () => {
    const times = [5, 10, 20, 30, 40, 50].map((m) => now - m * MIN);
    expect(checkWishLimits(limits, now, times, [])).toMatchObject({ ok: false, status: 429, retryAfterSec: 10 * 60 });
  });

  it('caps all wishes at 30 in the last day', () => {
    const times = Array.from({ length: 30 }, (_, i) => now - (2 + i * 0.5) * HOUR);
    const r = checkWishLimits(limits, now, times, []);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/today/);
  });
});

describe('visitorKey', () => {
  it('takes the first forwarded address', () => {
    expect(visitorKey(new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }))).toBe('203.0.113.7');
  });

  it('falls back to x-real-ip, then unknown', () => {
    expect(visitorKey(new Headers({ 'x-real-ip': '198.51.100.2' }))).toBe('198.51.100.2');
    expect(visitorKey(new Headers())).toBe('unknown');
  });
});
