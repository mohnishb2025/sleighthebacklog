import { isRecord, oneLine } from './util.ts';

export const SKILLS = ['gameplay', 'ui', 'fx'] as const;
export type Skill = (typeof SKILLS)[number];

export interface Wish {
  title: string;
  details: string;
  criteria: string[];
  skill: Skill;
}

/** `closed` marks a toy that will not ship (a duplicate, a withdrawn wish); the dashboard shows it as failed. */
export type ReplyKind = 'bid' | 'award' | 'progress' | 'preview' | 'verdict' | 'shipped' | 'payout' | 'retry' | 'closed';

/** Board's message text limit. */
export const MAX_TEXT = 10_000;
export const MAX_CRITERIA = 3;

export class WishError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WishError';
  }
}

export function isSkill(value: unknown): value is Skill {
  return typeof value === 'string' && (SKILLS as readonly string[]).includes(value);
}

export function validateWish(value: unknown): Wish {
  if (!isRecord(value)) throw new WishError('Wish must be an object');
  const title = typeof value.title === 'string' ? oneLine(value.title, 120) : '';
  if (!title) throw new WishError('Wish needs a title');
  const details = typeof value.details === 'string' ? value.details.trim() : '';
  if (details.length > 4000) throw new WishError('Wish details are longer than 4000 characters');
  if (!Array.isArray(value.criteria)) throw new WishError('Wish criteria must be a list');
  const criteria = value.criteria.map((c) => (typeof c === 'string' ? oneLine(c, 400) : '')).filter((c) => c.length > 0);
  if (criteria.length !== value.criteria.length) throw new WishError('Every criterion must be non-empty text');
  if (criteria.length < 1 || criteria.length > MAX_CRITERIA) {
    throw new WishError(`A wish needs 1 to ${MAX_CRITERIA} acceptance criteria`);
  }
  if (!isSkill(value.skill)) throw new WishError(`Skill must be one of: ${SKILLS.join(', ')}`);
  return { title, details, criteria, skill: value.skill };
}

export function fencedJson(value: unknown, pretty = true): string {
  return `\`\`\`json\n${JSON.stringify(value, null, pretty ? 2 : undefined)}\n\`\`\``;
}

/** The payload of the last fenced `json` block in a message, if any. */
export function extractFencedJson(text: string): unknown {
  const blocks = [...text.matchAll(/```json[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```/g)];
  const last = blocks.at(-1)?.[1];
  if (last === undefined) return undefined;
  try {
    return JSON.parse(last);
  } catch {
    return undefined;
  }
}

function assertLength(text: string): string {
  if (text.length > MAX_TEXT) throw new WishError(`Message is ${text.length} characters; Board allows ${MAX_TEXT}`);
  return text;
}

function criteriaList(criteria: string[]): string {
  return criteria.map((c) => `- ${c}`).join('\n');
}

export function formatBuildTaskText(wish: Wish): string {
  const w = validateWish(wish);
  const parts = [`Toy: ${w.title}`];
  if (w.details) parts.push(w.details);
  parts.push(`Acceptance criteria:\n${criteriaList(w.criteria)}`);
  parts.push(fencedJson(w));
  return assertLength(parts.join('\n\n'));
}

export function formatPlaytestTaskText(wish: Wish, buildTaskId: string): string {
  const w = validateWish(wish);
  return assertLength(
    [
      `Playtest: ${w.title}`,
      `Krampus plays the preview of build task ${buildTaskId} and checks every criterion.`,
      `Acceptance criteria:\n${criteriaList(w.criteria)}`,
      fencedJson({ toy: buildTaskId, wish: w }),
    ].join('\n\n'),
  );
}

/** Reads the wish back from a build task's text (or a playtest task's `{ wish }` payload). */
export function parseWish(text: string): Wish {
  const payload = extractFencedJson(text);
  if (payload === undefined) throw new WishError('Task text has no fenced json wish block');
  if (isRecord(payload) && isRecord(payload.wish)) return validateWish(payload.wish);
  return validateWish(payload);
}

export function buildTaskLabels(skill: Skill, attempt = 1, toyId?: string): Record<string, string> {
  return { kind: 'build', skill, attempt: String(attempt), ...(toyId ? { toy: toyId } : {}) };
}

export function playtestTaskLabels(buildTaskId: string, attempt = 1): Record<string, string> {
  return { kind: 'playtest', toy: buildTaskId, attempt: String(attempt) };
}

export function replyLabels(kind: ReplyKind, toyId: string): Record<string, string> {
  return { kind, toy: toyId };
}

/** A human first line, then an optional fenced json payload. */
export function formatReply(headline: string, payload?: unknown): string {
  const first = oneLine(headline, 300) || '(no message)';
  if (payload === undefined) return first;
  let text = `${first}\n\n${fencedJson(payload)}`;
  if (text.length > MAX_TEXT) text = `${first}\n\n${fencedJson(payload, false)}`;
  return assertLength(text);
}

export function parseReply(text: string): { headline: string; payload: unknown } {
  const headline = text.split(/\r?\n/, 1)[0]?.trim() ?? '';
  return { headline, payload: extractFencedJson(text) };
}
