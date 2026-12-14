import { checkBotId } from 'botid/server';
import { NextResponse } from 'next/server';
import { fileWish, getToys } from '@/lib/board';
import { errorText } from '@/lib/errors';
import { checkWishLimits, loadWishLimits, rememberVisitor, visitorHistory, visitorKey } from '@/lib/limits';
import { validateWish } from '@/lib/wish';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Creation times of wishes already on Board; empty when Board cannot be read (filing will fail anyway then). */
async function wishTimes(): Promise<number[]> {
  try {
    return (await getToys()).map((t) => Date.parse(t.createdAt)).filter((t) => Number.isFinite(t));
  } catch {
    return [];
  }
}

export async function POST(req: Request) {
  // Scripts and bots get no wishes; only the dashboard's own form passes the BotID challenge.
  const { isBot } = await checkBotId();
  if (isBot) return NextResponse.json({ errors: ['Wishes can only be made from the workshop page.'] }, { status: 403 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ errors: ['Body must be JSON'] }, { status: 400 });
  }
  const result = validateWish(body);
  if (!result.ok) return NextResponse.json({ errors: result.errors }, { status: 400 });

  const limits = loadWishLimits();
  const now = Date.now();
  const visitor = visitorKey(req.headers);
  const verdict = checkWishLimits(limits, now, await wishTimes(), visitorHistory(visitor, now, limits.visitorWindowMs));
  if (!verdict.ok) {
    const headers = verdict.retryAfterSec ? { 'Retry-After': String(verdict.retryAfterSec) } : undefined;
    return NextResponse.json({ errors: [verdict.error] }, { status: verdict.status, headers });
  }

  try {
    const created = await fileWish(result.wish);
    rememberVisitor(visitor, now);
    return NextResponse.json({ ...created, wish: result.wish }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ errors: [errorText(err)] }, { status: 502 });
  }
}
