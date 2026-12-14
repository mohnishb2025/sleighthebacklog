'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { formatCredits, type Metrics, type RosterEntry, type ToyView, type VerdictView } from '@/lib/derive';
import { STATE_META, StateBadge } from './StateBadge';
import { WishModal } from './WishModal';

interface StateResponse {
  toys: ToyView[];
  metrics: Metrics;
  roster?: RosterEntry[];
}

const ACTIVE = ['building', 'bidding', 'playtest', 'broken'] as const;

function clock(d: Date): string {
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function Floor() {
  const [data, setData] = useState<StateResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wishOpen, setWishOpen] = useState(false);
  const [now, setNow] = useState<Date | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      const json: unknown = await res.json();
      if (!res.ok) throw new Error((json as { error?: string }).error ?? `HTTP ${res.status}`);
      setData(json as StateResponse);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = setInterval(() => {
      void refresh();
      setNow(new Date());
    }, 3000);
    setNow(new Date());
    return () => clearInterval(id);
  }, [refresh]);

  const toys = data?.toys ?? [];
  const active = toys.find((t) => (ACTIVE as readonly string[]).includes(t.state)) ?? toys[0] ?? null;
  const latestVerdict = toys
    .flatMap((t) => t.verdicts.map((v) => ({ toy: t, v })))
    .sort((a, b) => b.v.at.localeCompare(a.v.at))[0];

  return (
    <main className="mx-auto flex min-h-screen max-w-7xl flex-col gap-4 p-4">
      <header className="flex items-center justify-between rounded-md border border-muted/30 bg-deep/80 px-4 py-3">
        <h1 className="text-sm text-lamp sm:text-base">THE NIGHT WORKSHOP</h1>
        <span className="text-sm text-muted">{now ? `${clock(now)} · Dec 24` : ''}</span>
      </header>

      {error && (
        <p role="alert" className="rounded border border-krampus/60 bg-krampus/10 px-3 py-2 text-sm text-krampus">
          Could not read the Board: {error}
        </p>
      )}

      <div className="grid flex-1 gap-4 lg:grid-cols-[1.1fr_1fr_1fr]">
        <section aria-labelledby="nice-list" className="rounded-md border border-muted/30 bg-deep/80 p-4">
          <h2 id="nice-list" className="mb-3 text-xs text-snow">
            NICE LIST <span className="font-sans text-muted">(Board)</span>
          </h2>
          {!data && !error && <p className="text-sm text-muted">Reading the Board…</p>}
          {data && toys.length === 0 && <p className="text-sm text-muted">No wishes yet.</p>}
          <ul className="flex flex-col gap-2">
            {toys.map((t) => (
              <li key={t.id}>
                <ToyCard toy={t} active={t.id === active?.id} />
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => setWishOpen(true)}
            className="mt-4 w-full rounded border border-lamp px-3 py-2 text-sm font-semibold text-lamp hover:bg-lamp hover:text-night"
          >
            + Make a wish
          </button>
        </section>

        <section aria-labelledby="workbench" className="rounded-md border border-muted/30 bg-deep/80 p-4">
          <h2 id="workbench" className="mb-3 text-xs text-snow">
            WORKBENCH
          </h2>
          {active ? <Workbench toy={active} /> : <p className="text-sm text-muted">The benches are quiet.</p>}
        </section>

        <section aria-labelledby="booth" className="rounded-md border border-krampus/40 bg-deep/80 p-4">
          <h2 id="booth" className="mb-3 text-xs text-krampus">
            KRAMPUS&apos;S BOOTH
          </h2>
          {latestVerdict ? (
            <Booth toy={latestVerdict.toy} verdict={latestVerdict.v} />
          ) : (
            <p className="text-sm text-muted">Krampus is waiting for something to break.</p>
          )}
        </section>
      </div>

      {data?.roster && data.roster.length > 0 && <Roster roster={data.roster} />}
      <MetricsBar metrics={data?.metrics ?? null} />
      {wishOpen && <WishModal onClose={() => setWishOpen(false)} onFiled={() => void refresh()} />}
    </main>
  );
}

function ToyCard({ toy, active }: { toy: ToyView; active: boolean }) {
  const m = STATE_META[toy.state];
  const dim = toy.state === 'open' || toy.state === 'blocked' ? 'opacity-70' : '';
  return (
    <Link
      href={`/toys/${encodeURIComponent(toy.id)}`}
      className={`relative block rounded border bg-night/60 px-3 py-2 hover:bg-night ${m.border} ${dim} ${active ? 'ring-1 ring-lamp/60' : ''}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium">{toy.title}</span>
        <StateBadge state={toy.state} />
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">
        <span>{toy.skill}</span>
        {toy.winner && <span>elf: {toy.winner}</span>}
        {toy.attempts > 1 && <span>attempt {toy.attempts}</span>}
        {toy.state === 'broken' && <span className="text-krampus">retry {Math.min(toy.attempts, 2)}/2</span>}
        {toy.state === 'blocked' && <span>{toy.blockedReason ?? 'needs a human'}</span>}
      </div>
    </Link>
  );
}

function Workbench({ toy }: { toy: ToyView }) {
  const bid = toy.bids.find((b) => b.elf === toy.winner) ?? null;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-lg font-semibold">{toy.title}</p>
        <StateBadge state={toy.state} />
      </div>
      <p className="text-sm">
        <span className="text-muted">Elf: </span>
        {toy.winner ?? (toy.bids.length ? 'auction running' : 'not claimed yet')}
        {bid?.gold != null && <span className="text-lamp"> · bid {bid.gold}g</span>}
      </p>
      {toy.bids.length > 0 && (
        <ul className="text-xs text-muted">
          {toy.bids.map((b, i) => (
            <li key={i}>
              {b.elf}: {b.gold ?? '?'}g{b.confidence != null ? ` · ${Math.round(b.confidence * 100)}%` : ''}
            </li>
          ))}
        </ul>
      )}
      <div className="rounded border border-muted/30 bg-night/60 p-3 text-sm">
        <p className="mb-1 text-xs text-muted">Latest progress</p>
        <p>{toy.latestProgress ?? 'No progress posted yet.'}</p>
      </div>
      {toy.cost && toy.cost.total > 0 && (
        <p className="text-xs text-muted">
          Real cost: <span className="text-snow">{formatCredits(toy.cost.total)} Factory credits</span> (quotes {formatCredits(toy.cost.quotes)} ·
          build {formatCredits(toy.cost.builds)} · playtest {formatCredits(toy.cost.playtests)})
        </p>
      )}
      <div className="flex flex-wrap gap-3 text-sm">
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
        <Link className="text-snow underline" href={`/toys/${encodeURIComponent(toy.id)}`}>
          Thread timeline
        </Link>
      </div>
    </div>
  );
}

function Booth({ toy, verdict }: { toy: ToyView; verdict: VerdictView }) {
  const passed = verdict.assertions.filter((a) => a.pass).length;
  return (
    <div className="flex flex-col gap-3">
      <p className="font-semibold">{toy.title}</p>
      {verdict.gifUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={verdict.gifUrl} alt={`Krampus's replay of ${toy.title}`} className="w-full rounded border border-muted/30" />
      ) : (
        <p className="text-xs text-muted">No replay GIF attached.</p>
      )}
      {verdict.verdict === 'BROKEN' ? (
        <span className="stamp self-start text-sm" role="status">
          ✖ BROKEN
        </span>
      ) : (
        <span className="self-start rounded border-2 border-pine px-2 py-1 text-sm font-semibold text-pine" role="status">
          ✔ PASS
        </span>
      )}
      <p className="text-sm">{verdict.headline}</p>
      {verdict.assertions.length > 0 && (
        <p className="text-xs text-muted">
          assertions {passed}/{verdict.assertions.length}
        </p>
      )}
      {verdict.vision && (
        <p className="text-xs text-muted">
          vision: {verdict.vision.visible ? 'ok' : 'not visible'} {verdict.vision.confidence.toFixed(2)}
          {verdict.vision.bug ? ` · ${verdict.vision.bug}` : ''}
        </p>
      )}
    </div>
  );
}

/** The elves' gold: everyone starts at 100; Krampus pays the bid on PASS and fines half of it on BROKEN. */
function Roster({ roster }: { roster: RosterEntry[] }) {
  return (
    <section aria-labelledby="roster" className="rounded-md border border-muted/30 bg-deep/80 px-4 py-3">
      <h2 id="roster" className="mb-2 text-xs text-snow">
        ELF ROSTER <span className="font-sans text-muted">(gold: +bid on PASS, −half on BROKEN)</span>
      </h2>
      <ul className="grid gap-2 sm:grid-cols-3">
        {roster.map((r, i) => (
          <li key={r.elf} className="flex items-center justify-between rounded border border-muted/20 px-3 py-2 text-sm">
            <span>
              {i === 0 && r.gold > 100 ? '★ ' : ''}
              <strong>{r.elf}</strong>
              <span className="ml-2 text-xs text-muted">
                won {r.won} · passed {r.passed} · broken {r.broken}
                {r.builds > 0 && ` · avg build ${formatCredits(r.buildCredits / r.builds)} cr`}
              </span>
            </span>
            <strong className={r.gold >= 100 ? 'text-lamp' : 'text-krampus'}>{r.gold}g</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MetricsBar({ metrics }: { metrics: Metrics | null }) {
  const cell = 'flex-1 px-3 py-2 text-center text-sm';
  return (
    <footer className="flex flex-wrap divide-x divide-muted/30 rounded-md border border-muted/30 bg-deep/80">
      <div className={cell}>
        <span className="text-muted">toys shipped </span>
        <strong className="text-lamp">{metrics?.shipped ?? '–'}</strong>
      </div>
      <div className={cell}>
        <span className="text-muted">in progress </span>
        <strong>{metrics?.inProgress ?? '–'}</strong>
      </div>
      <div className={cell}>
        <span className="text-muted">Krampus caught </span>
        <strong className="text-krampus">{metrics?.krampusCatches ?? '–'}</strong>
      </div>
      <div className={cell}>
        <span className="text-muted">avg wish→ship </span>
        <strong>{metrics?.avgMinutesToShip != null ? `${metrics.avgMinutesToShip} min` : '–'}</strong>
      </div>
      <div className={cell}>
        <span className="text-muted">Factory credits </span>
        <strong>{metrics?.creditsUsed ? formatCredits(metrics.creditsUsed) : '–'}</strong>
      </div>
    </footer>
  );
}
