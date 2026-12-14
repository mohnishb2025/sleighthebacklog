import { formatBuildTaskText, formatPlaytestTaskText, buildTaskLabels, playtestTaskLabels, type Wish } from '../../head-elf/src/toy.ts';
import { isRecord, oneLine } from '../../head-elf/src/util.ts';

export type VerdictKind = 'PASS' | 'BROKEN' | 'BLOCKED';

export interface Assertion {
  name: string;
  pass: boolean;
  detail?: string;
}

export interface Verdict {
  verdict: VerdictKind;
  assertions: Assertion[];
  consoleErrors: string[];
  gifPath: string | null;
  durationMs: number;
  previewUrl: string;
  prUrl: string | null;
  /** Why the playtest could not run; set only for BLOCKED. */
  reason?: string;
  /** Stills saved from the replay for the vision check. */
  keyFrames?: string[];
  /** What a vision model saw in the key frames. Advisory: it never changes the verdict. */
  vision?: { visible: boolean; bug?: string; confidence: number } | null;
}

export const MAX_ATTEMPTS = 3;
const MAX_DETAILS = 4000;

/** Coerces whatever a playtest returned into assertions; anything malformed becomes a failed assertion. */
export function normalizeAssertions(raw: unknown): Assertion[] {
  if (!Array.isArray(raw)) {
    return [{ name: 'playtest returned assertions', pass: false, detail: `playtest returned ${raw === null ? 'null' : typeof raw}, not an array` }];
  }
  return raw.map((item, i) => {
    if (!isRecord(item) || typeof item.pass !== 'boolean') {
      return { name: `assertion ${i + 1}`, pass: false, detail: 'malformed assertion (needs { name, pass })' };
    }
    const name = typeof item.name === 'string' && item.name.trim() ? oneLine(item.name, 200) : `assertion ${i + 1}`;
    const detail = item.detail === undefined || item.detail === null ? undefined : oneLine(String(item.detail), 500);
    return detail ? { name, pass: item.pass, detail } : { name, pass: item.pass };
  });
}

/** Hostile probes ("Hostile: ...") report risks; only acceptance-criteria assertions and console errors block. */
export function isHostile(a: Assertion): boolean {
  return /^hostile\b/i.test(a.name.trim());
}

/** PASS when at least one blocking assertion exists, every blocking assertion passes, and the console stayed clean. */
export function computeVerdict(assertions: Assertion[], consoleErrors: string[]): 'PASS' | 'BROKEN' {
  const blocking = assertions.filter((a) => !isHostile(a));
  return blocking.length > 0 && blocking.every((a) => a.pass) && consoleErrors.length === 0 ? 'PASS' : 'BROKEN';
}

/** Failed hostile probes, reported as warnings on a PASS. */
export function hostileWarnings(assertions: Assertion[]): Assertion[] {
  return assertions.filter((a) => isHostile(a) && !a.pass);
}

/** The reason a BROKEN verdict gives first: a failed blocking assertion, else a console error, else the empty playtest. */
export function firstFailure(v: Pick<Verdict, 'assertions' | 'consoleErrors'>): string {
  const failed = v.assertions.find((a) => !a.pass && !isHostile(a)) ?? v.assertions.find((a) => !a.pass);
  if (failed) return oneLine(failed.detail ? `${failed.name} (${failed.detail})` : failed.name, 240);
  if (v.consoleErrors[0]) return oneLine(`console error: ${v.consoleErrors[0]}`, 240);
  if (v.assertions.length === 0) return 'the playtest made no assertions';
  return 'unknown failure';
}

export function verdictHeadline(v: Pick<Verdict, 'verdict' | 'assertions' | 'consoleErrors' | 'reason'>): string {
  if (v.verdict === 'PASS') {
    const warnings = hostileWarnings(v.assertions).length;
    return warnings > 0 ? `Krampus: PASS (${warnings} hostile warning${warnings === 1 ? '' : 's'})` : 'Krampus: PASS';
  }
  if (v.verdict === 'BLOCKED') return `Krampus: BLOCKED - ${oneLine(v.reason ?? 'unknown reason', 240)}`;
  return `Krampus: BROKEN - ${firstFailure(v)}`;
}

/** Markdown for the pull request comment: headline, assertion checklist, console errors. */
export function verdictMarkdown(v: Verdict, boardThreadId?: string): string {
  const lines = [`**${verdictHeadline(v)}**`, ''];
  for (const a of v.assertions) lines.push(`- [${a.pass ? 'x' : ' '}] ${a.name}${a.detail ? ` - ${a.detail}` : ''}`);
  if (v.consoleErrors.length > 0) {
    lines.push('', 'Console errors:');
    for (const e of v.consoleErrors.slice(0, 10)) lines.push(`- \`${oneLine(e, 300).replace(/`/g, "'")}\``);
  }
  if (v.vision) {
    const seen = v.vision.visible ? 'feature visible' : 'feature NOT visible';
    lines.push('', `Vision check (advisory): ${seen}, confidence ${v.vision.confidence.toFixed(2)}${v.vision.bug ? ` - ${oneLine(v.vision.bug, 200)}` : ''}`);
  }
  lines.push('', `Preview: ${v.previewUrl} | ${Math.round(v.durationMs / 1000)} s`);
  if (boardThreadId) lines.push(`Replay GIF: attached to the Board verdict on ${boardThreadId}.`);
  return lines.join('\n');
}

/** The "Krampus findings" section appended to a retried wish's details. */
export function findingsSection(v: Pick<Verdict, 'assertions' | 'consoleErrors'>, attempt: number): string {
  const lines = [`Krampus findings (attempt ${attempt}):`];
  const failed = v.assertions.filter((a) => !a.pass);
  for (const a of failed.slice(0, 10)) lines.push(`- Failed: ${oneLine(a.detail ? `${a.name} - ${a.detail}` : a.name, 300)}`);
  for (const e of v.consoleErrors.slice(0, 5)) lines.push(`- Console error: ${oneLine(e, 300)}`);
  if (failed.length === 0 && v.consoleErrors.length === 0) lines.push(`- ${firstFailure(v)}`);
  return lines.join('\n');
}

/** Wish details with the findings appended, trimming the older text (never the new findings) to fit Board's limit. */
export function detailsWithFindings(details: string, findings: string): string {
  const base = details.trim();
  if (!base) return findings.slice(0, MAX_DETAILS);
  const room = MAX_DETAILS - findings.length - 2;
  if (room <= 0) return findings.slice(0, MAX_DETAILS);
  const kept = base.length > room ? `${base.slice(0, Math.max(0, room - 1))}…` : base;
  return `${kept}\n\n${findings}`;
}

export interface RetryPair {
  buildText: string;
  buildLabels: Record<string, string>;
  /** Playtest text and labels need the new build task's ID. */
  playtest(newBuildId: string): { text: string; labels: Record<string, string> };
}

export function retryPair(wish: Wish, v: Pick<Verdict, 'assertions' | 'consoleErrors'>, attempt: number, toyId: string): RetryPair {
  const next = attempt + 1;
  const retryWish: Wish = { ...wish, details: detailsWithFindings(wish.details, findingsSection(v, attempt)) };
  return {
    buildText: formatBuildTaskText(retryWish),
    buildLabels: buildTaskLabels(wish.skill, next, toyId),
    playtest: (newBuildId) => ({ text: formatPlaytestTaskText(retryWish, newBuildId), labels: playtestTaskLabels(newBuildId, next) }),
  };
}

export function parseAttempt(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}
