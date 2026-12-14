import type { ToyState } from '@/lib/derive';

export const STATE_META: Record<ToyState, { label: string; icon: string; text: string; border: string }> = {
  open: { label: 'Open', icon: '○', text: 'text-muted', border: 'border-muted/40' },
  bidding: { label: 'Bidding', icon: '◎', text: 'text-lamp', border: 'border-lamp/50' },
  building: { label: 'Building', icon: '⚒', text: 'text-lamp', border: 'border-lamp' },
  playtest: { label: 'Playtest', icon: '◉', text: 'text-snow', border: 'border-snow/60' },
  broken: { label: 'BROKEN', icon: '✖', text: 'text-krampus', border: 'border-krampus' },
  shipped: { label: 'Shipped', icon: '★', text: 'text-lamp', border: 'border-lamp border-2' },
  blocked: { label: 'Needs a human', icon: '⏸', text: 'text-muted', border: 'border-muted' },
  failed: { label: 'Build failed', icon: '⚠', text: 'text-krampus', border: 'border-krampus/60' },
};

export function StateBadge({ state }: { state: ToyState }) {
  const m = STATE_META[state];
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wide ${m.text}`}>
      <span aria-hidden="true">{m.icon}</span>
      {m.label}
    </span>
  );
}
