import { NextResponse } from 'next/server';
import { getToy } from '@/lib/board';
import { errorText } from '@/lib/errors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const toy = await getToy(id);
    if (!toy) return NextResponse.json({ error: 'toy not found' }, { status: 404 });
    return NextResponse.json({ toy }, { headers: { 'cache-control': 'no-store' } });
  } catch (err) {
    return NextResponse.json({ error: errorText(err) }, { status: 502 });
  }
}
