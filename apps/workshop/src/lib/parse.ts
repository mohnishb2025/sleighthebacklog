import { SKILLS, type Skill, type Wish } from './wish';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The payload of the last fenced `json` block in a message, if any (same rule as head-elf). */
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

export function parseReply(text: string): { headline: string; payload: Record<string, unknown> | null } {
  const headline = text.split(/\r?\n/, 1)[0]?.trim() ?? '';
  const payload = extractFencedJson(text);
  return { headline, payload: isRecord(payload) ? payload : null };
}

function isSkill(value: unknown): value is Skill {
  return typeof value === 'string' && (SKILLS as readonly string[]).includes(value);
}

/** Reads the wish from a build task's text, falling back to its `Toy:` line when the JSON block is missing. */
export function parseWishText(text: string, skillLabel?: string): Wish {
  const raw = extractFencedJson(text);
  const p = isRecord(raw) && isRecord(raw.wish) ? raw.wish : raw;
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const fallbackTitle = first.replace(/^(Toy|Playtest):\s*/i, '').trim() || 'Untitled toy';
  if (!isRecord(p)) return { title: fallbackTitle, details: '', criteria: [], skill: isSkill(skillLabel) ? skillLabel : 'gameplay' };
  const skill = isSkill(p.skill) ? p.skill : isSkill(skillLabel) ? skillLabel : 'gameplay';
  return {
    title: str(p.title) ?? fallbackTitle,
    details: typeof p.details === 'string' ? p.details : '',
    criteria: Array.isArray(p.criteria) ? p.criteria.filter((c): c is string => typeof c === 'string') : [],
    skill,
  };
}

const URL_RE = /https?:\/\/[^\s)>\]"']+/;

export function firstUrl(text: string | null | undefined): string | null {
  if (!text) return null;
  return URL_RE.exec(text)?.[0] ?? null;
}
