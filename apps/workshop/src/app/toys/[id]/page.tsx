import Link from 'next/link';
import { notFound } from 'next/navigation';
import { StateBadge } from '@/components/StateBadge';
import { getToy } from '@/lib/board';
import type { TimelineEvent } from '@/lib/derive';
import { errorText } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const KIND_LABEL: Record<TimelineEvent['kind'], string> = {
  'build-task': 'Wish / build task',
  'playtest-task': 'Playtest task',
  bid: 'Bid',
  award: 'Award',
  progress: 'Progress',
  preview: 'Preview',
  verdict: 'Verdict',
  shipped: 'Shipped',
  payout: 'Payout',
  retry: 'Retry',
  closed: 'Closed',
  note: 'Note',
};

function dotColor(e: TimelineEvent): string {
  if (e.kind === 'verdict') {
    if (/BLOCKED/i.test(e.headline) || e.payload?.verdict === 'BLOCKED') return 'bg-muted';
    return /BROKEN/i.test(e.headline) || e.payload?.verdict === 'BROKEN' ? 'bg-krampus' : 'bg-pine';
  }
  if (e.kind === 'shipped' || e.kind === 'payout') return 'bg-lamp';
  return 'bg-muted';
}

export default async function ToyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let toy: Awaited<ReturnType<typeof getToy>>;
  try {
    toy = await getToy(decodeURIComponent(id));
  } catch (err) {
    return (
      <main className="mx-auto max-w-3xl p-4">
        <Link href="/" className="text-sm text-muted underline">
          ← Workshop floor
        </Link>
        <p role="alert" className="mt-4 rounded border border-krampus/60 bg-krampus/10 px-3 py-2 text-sm text-krampus">
          Could not read the Board: {errorText(err)}. Reload to try again.
        </p>
      </main>
    );
  }
  if (!toy) notFound();

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-5 p-4">
      <Link href="/" className="text-sm text-muted underline">
        ← Workshop floor
      </Link>
      <header className={`rounded-md border bg-deep/80 p-4 ${toy.state === 'shipped' ? 'border-2 border-lamp' : 'border-muted/30'}`}>
        <h1 className="mb-2 text-sm text-lamp">{toy.title}</h1>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <StateBadge state={toy.state} />
          <span className="text-muted">skill {toy.skill}</span>
          {toy.winner && <span className="text-muted">elf {toy.winner}</span>}
          <span className="text-muted">attempts {toy.attempts}</span>
        </div>
        {toy.state === 'broken' && <span className="stamp mt-3 text-xs">✖ BROKEN</span>}
        {toy.wish.details && <p className="mt-3 text-sm">{toy.wish.details}</p>}
        <ul className="mt-3 list-disc pl-5 text-sm">
          {toy.criteria.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-4 text-sm">
          {toy.prUrl && (
            <a className="text-lamp underline" href={toy.prUrl} target="_blank" rel="noreferrer">
              Pull request
            </a>
          )}
          {toy.previewUrl && (
            <a className="text-lamp underline" href={toy.previewUrl} target="_blank" rel="noreferrer">
              Preview
            </a>
          )}
          {toy.shippedUrl && (
            <a className="text-lamp underline" href={toy.shippedUrl} target="_blank" rel="noreferrer">
              Play it in production
            </a>
          )}
        </div>
        <p className="mt-3 text-xs text-muted">
          Board thread: <code>{toy.id}</code>
        </p>
      </header>

      <section aria-labelledby="timeline">
        <h2 id="timeline" className="mb-3 text-xs">
          TIMELINE
        </h2>
        <ol className="relative border-l border-muted/40 pl-5">
          {toy.timeline.map((e) => (
            <li key={e.id} className="mb-5">
              <span className={`absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full ${dotColor(e)}`} aria-hidden="true" />
              <p className="text-xs text-muted">
                {KIND_LABEL[e.kind]} · {e.who} · <time dateTime={e.at}>{new Date(e.at).toLocaleString('en-US')}</time>
              </p>
              <p className="text-sm">{e.headline}</p>
              {e.kind === 'preview' && e.payload && (
                <p className="text-xs text-muted">
                  {typeof e.payload.diffStat === 'string' && e.payload.diffStat ? `${e.payload.diffStat} · ` : ''}
                  tests {e.payload.testsPassed === true ? 'passed' : 'failed'}
                </p>
              )}
              {e.gifUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={e.gifUrl} alt="Krampus's replay GIF" className="mt-2 max-w-full rounded border border-muted/30" />
              )}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
