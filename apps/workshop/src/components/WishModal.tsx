'use client';

import { useEffect, useRef, useState } from 'react';
import { MAX_CRITERIA, SKILLS, type Skill } from '@/lib/wish';

export function WishModal({ onClose, onFiled }: { onClose: () => void; onFiled: () => void }) {
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [skill, setSkill] = useState<Skill>('gameplay');
  const [criteria, setCriteria] = useState<string[]>(['']);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors([]);
    try {
      const res = await fetch('/api/wish', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, details, skill, criteria: criteria.filter((c) => c.trim()) }),
      });
      const json = (await res.json()) as { errors?: string[] };
      if (!res.ok) {
        setErrors(json.errors ?? [`HTTP ${res.status}`]);
        return;
      }
      onFiled();
      onClose();
    } catch (err) {
      setErrors([err instanceof Error ? err.message : String(err)]);
    } finally {
      setBusy(false);
    }
  }

  const field = 'w-full rounded border border-muted/40 bg-night px-2 py-1.5 text-sm text-snow';
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-labelledby="wish-title"
      className="m-auto w-[min(32rem,92vw)] rounded-md border border-lamp bg-deep p-5 text-snow backdrop:bg-night/80"
    >
      <form onSubmit={submit} className="flex flex-col gap-3">
        <h2 id="wish-title" className="text-sm text-lamp">
          MAKE A WISH
        </h2>
        <label className="text-sm">
          Title
          <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required />
        </label>
        <label className="text-sm">
          Details
          <textarea className={field} rows={3} value={details} onChange={(e) => setDetails(e.target.value)} maxLength={4000} />
        </label>
        <label className="text-sm">
          Skill
          <select className={field} value={skill} onChange={(e) => setSkill(e.target.value as Skill)}>
            {SKILLS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend>Acceptance criteria (1 to {MAX_CRITERIA})</legend>
          {criteria.map((c, i) => (
            <div key={i} className="flex gap-2">
              <input
                className={field}
                aria-label={`Criterion ${i + 1}`}
                value={c}
                onChange={(e) => setCriteria(criteria.map((x, j) => (j === i ? e.target.value : x)))}
                required={i === 0}
              />
              {criteria.length > 1 && (
                <button type="button" className="text-muted" aria-label={`Remove criterion ${i + 1}`} onClick={() => setCriteria(criteria.filter((_, j) => j !== i))}>
                  ✕
                </button>
              )}
            </div>
          ))}
          {criteria.length < MAX_CRITERIA && (
            <button type="button" className="self-start text-xs text-lamp underline" onClick={() => setCriteria([...criteria, ''])}>
              + add a criterion
            </button>
          )}
        </fieldset>
        {errors.length > 0 && (
          <ul role="alert" className="text-sm text-krampus">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="rounded px-3 py-1.5 text-sm text-muted" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className="rounded bg-lamp px-3 py-1.5 text-sm font-semibold text-night disabled:opacity-60">
            {busy ? 'Sending…' : 'Send to the Nice List'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
