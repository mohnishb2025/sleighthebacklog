import { NextResponse } from 'next/server';
import { getState } from '@/lib/board';
import { errorText } from '@/lib/errors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    return NextResponse.json(await getState(), { headers: { 'cache-control': 'no-store' } });
  } catch (err) {
    return NextResponse.json({ error: errorText(err) }, { status: 502 });
  }
}
