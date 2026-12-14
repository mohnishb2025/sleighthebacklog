/**
 * Guards for the public wish form. Every wish spends AI credits and can ship code to production, so intake is capped:
 * a global hourly and daily cap counted from Board (shared by every server instance), a best-effort per-visitor limit
 * kept in memory, and an off switch.
 */

export interface WishLimits {
  perHour: number;
  perDay: number;
  perVisitor: number;
  visitorWindowMs: number;
  paused: boolean;
}

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw?.trim());
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function loadWishLimits(env: Record<string, string | undefined> = process.env): WishLimits {
  return {
    perHour: positiveInt(env.WISH_LIMIT_PER_HOUR, 6),
    perDay: positiveInt(env.WISH_LIMIT_PER_DAY, 30),
    perVisitor: positiveInt(env.WISH_LIMIT_PER_VISITOR, 2),
    visitorWindowMs: positiveInt(env.WISH_LIMIT_VISITOR_WINDOW_MIN, 10) * 60_000,
    paused: ['1', 'true', 'yes'].includes((env.WISHES_PAUSED ?? '').trim().toLowerCase()),
  };
}

export type LimitResult = { ok: true } | { ok: false; status: 429 | 503; error: string; retryAfterSec?: number };

/** Seconds until the oldest of `times` (epoch ms) leaves a window of `windowMs`. */
function retryAfter(times: number[], windowMs: number, now: number): number {
  const oldest = Math.min(...times);
  return Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
}

/**
 * Decides whether one more wish may be filed.
 * `wishTimes` are the creation times (epoch ms) of wishes already on Board; `visitorTimes` are this visitor's
 * recent wishes as remembered by this server instance.
 */
export function checkWishLimits(limits: WishLimits, now: number, wishTimes: number[], visitorTimes: number[]): LimitResult {
  if (limits.paused) return { ok: false, status: 503, error: 'The workshop is closed for now. Please try again later.' };
  const visitor = visitorTimes.filter((t) => now - t < limits.visitorWindowMs);
  if (visitor.length >= limits.perVisitor) {
    return {
      ok: false,
      status: 429,
      error: `You can make ${limits.perVisitor} wishes every ${Math.round(limits.visitorWindowMs / 60_000)} minutes. Please wait a little.`,
      retryAfterSec: retryAfter(visitor, limits.visitorWindowMs, now),
    };
  }
  const lastHour = wishTimes.filter((t) => now - t < HOUR_MS);
  if (lastHour.length >= limits.perHour) {
    return {
      ok: false,
      status: 429,
      error: `The elves are busy: ${limits.perHour} wishes came in during the last hour. Please try again later.`,
      retryAfterSec: retryAfter(lastHour, HOUR_MS, now),
    };
  }
  const lastDay = wishTimes.filter((t) => now - t < DAY_MS);
  if (lastDay.length >= limits.perDay) {
    return {
      ok: false,
      status: 429,
      error: `The workshop has taken ${limits.perDay} wishes today. Please come back tomorrow.`,
      retryAfterSec: retryAfter(lastDay, DAY_MS, now),
    };
  }
  return { ok: true };
}

/** The caller's IP from Vercel's forwarding headers, or `unknown`. */
export function visitorKey(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || headers.get('x-real-ip')?.trim() || 'unknown';
}

// Per-visitor memory for this server instance; best effort, since instances do not share it.
const g = globalThis as typeof globalThis & { __wishVisitors?: Map<string, number[]> };
const visitors: Map<string, number[]> = (g.__wishVisitors ??= new Map());

export function visitorHistory(key: string, now: number, windowMs: number): number[] {
  const kept = (visitors.get(key) ?? []).filter((t) => now - t < windowMs);
  visitors.set(key, kept);
  return kept;
}

export function rememberVisitor(key: string, now: number): void {
  visitors.set(key, [...(visitors.get(key) ?? []), now]);
  if (visitors.size > 5_000) visitors.delete(visitors.keys().next().value as string);
}
