import { z } from 'zod';

export const SKILLS = ['gameplay', 'ui', 'fx'] as const;
export type Skill = (typeof SKILLS)[number];

export interface Wish {
  title: string;
  details: string;
  criteria: string[];
  skill: Skill;
}

export const MAX_TEXT = 10_000;
export const MAX_CRITERIA = 3;
export const CHANNEL = 'workshop/nice-list';

/** Same flattening as head-elf's `oneLine`, so the stored wish matches what Head Elf re-validates. */
export function oneLine(text: string, max = 300): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export const WishSchema = z.object({
  title: z
    .string()
    .transform((s) => oneLine(s, 120))
    .pipe(z.string().min(1, 'Wish needs a title')),
  details: z
    .string()
    .optional()
    .default('')
    .transform((s) => s.trim())
    .pipe(z.string().max(4000, 'Wish details are longer than 4000 characters')),
  criteria: z
    .array(
      z
        .string()
        .transform((c) => oneLine(c, 400))
        .pipe(z.string().min(1, 'Every criterion must be non-empty text')),
    )
    .min(1, `A wish needs 1 to ${MAX_CRITERIA} acceptance criteria`)
    .max(MAX_CRITERIA, `A wish needs 1 to ${MAX_CRITERIA} acceptance criteria`),
  skill: z.enum(SKILLS, { message: `Skill must be one of: ${SKILLS.join(', ')}` }),
});

export type WishResult = { ok: true; wish: Wish } | { ok: false; errors: string[] };

export function validateWish(input: unknown): WishResult {
  const parsed = WishSchema.safeParse(input);
  if (parsed.success) return { ok: true, wish: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)) };
}

export function fencedJson(value: unknown, pretty = true): string {
  return `\`\`\`json\n${JSON.stringify(value, null, pretty ? 2 : undefined)}\n\`\`\``;
}

function criteriaList(criteria: string[]): string {
  return criteria.map((c) => `- ${c}`).join('\n');
}

function assertLength(text: string): string {
  if (text.length > MAX_TEXT) throw new Error(`Message is ${text.length} characters; Board allows ${MAX_TEXT}`);
  return text;
}

/** Must match head-elf `formatBuildTaskText`: Head Elf parses this text back into the wish. */
export function formatBuildTaskText(w: Wish): string {
  const parts = [`Toy: ${w.title}`];
  if (w.details) parts.push(w.details);
  parts.push(`Acceptance criteria:\n${criteriaList(w.criteria)}`);
  parts.push(fencedJson(w));
  return assertLength(parts.join('\n\n'));
}

/** Must match head-elf `formatPlaytestTaskText`. */
export function formatPlaytestTaskText(w: Wish, buildTaskId: string): string {
  return assertLength(
    [
      `Playtest: ${w.title}`,
      `Krampus plays the preview of build task ${buildTaskId} and checks every criterion.`,
      `Acceptance criteria:\n${criteriaList(w.criteria)}`,
      fencedJson({ toy: buildTaskId, wish: w }),
    ].join('\n\n'),
  );
}

export function buildTaskLabels(skill: Skill, attempt = 1): Record<string, string> {
  return { kind: 'build', skill, attempt: String(attempt) };
}

export function playtestTaskLabels(buildTaskId: string, attempt = 1): Record<string, string> {
  return { kind: 'playtest', toy: buildTaskId, attempt: String(attempt) };
}

/** The minimal Board surface wish intake needs, so it can be tested without Board. */
export interface WishBoard {
  tasks: {
    create(channel: string, input: { text: string; labels: Record<string, string> }): Promise<{ task: { id: string } }>;
    needs(id: string, needs: string[]): Promise<unknown>;
  };
}

export async function createWishTasks(team: WishBoard, wish: Wish): Promise<{ buildTaskId: string; playtestTaskId: string }> {
  const { task: build } = await team.tasks.create(CHANNEL, { text: formatBuildTaskText(wish), labels: buildTaskLabels(wish.skill) });
  const { task: playtest } = await team.tasks.create(CHANNEL, {
    text: formatPlaytestTaskText(wish, build.id),
    labels: playtestTaskLabels(build.id),
  });
  await team.tasks.needs(playtest.id, [build.id]);
  return { buildTaskId: build.id, playtestTaskId: playtest.id };
}
