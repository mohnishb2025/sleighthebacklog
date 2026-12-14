import { NextResponse } from 'next/server';
import { fileWish } from '@/lib/board';
import { errorText } from '@/lib/errors';
import { validateWish } from '@/lib/wish';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ errors: ['Body must be JSON'] }, { status: 400 });
  }
  const result = validateWish(body);
  if (!result.ok) return NextResponse.json({ errors: result.errors }, { status: 400 });
  try {
    const created = await fileWish(result.wish);
    return NextResponse.json({ ...created, wish: result.wish }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ errors: [errorText(err)] }, { status: 502 });
  }
}
