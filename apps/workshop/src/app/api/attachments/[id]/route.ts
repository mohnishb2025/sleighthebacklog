import { NextResponse } from 'next/server';
import { isKnownAttachment, team } from '@/lib/board';
import { errorText } from '@/lib/errors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    if (!(await isKnownAttachment(id))) return NextResponse.json({ error: 'attachment not found' }, { status: 404 });
    const res = await team().download(id);
    return new Response(res.body, {
      headers: {
        'content-type': res.headers.get('content-type') ?? 'application/octet-stream',
        'cache-control': 'private, max-age=3600',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (err) {
    return NextResponse.json({ error: errorText(err) }, { status: 502 });
  }
}
