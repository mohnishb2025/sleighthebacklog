import path from 'node:path';
import type { Board } from './board.ts';
import type { ExecFn } from './exec.ts';
import type { Linear, LinearWishIssue } from './linear.ts';
import { MAX_CRITERIA, isSkill, validateWish, type Skill, type Wish } from './toy.ts';
import { errorMessage, oneLine } from './util.ts';
import { fileWish, parseWishReply, runTextDroid, wishPrompt } from './wishes.ts';

/**
 * Linear wish intake: an unstarted issue labeled `wish` in the mirrored team becomes a wish on the Nice List. The issue
 * is then linked to the toy's timeline, so the Linear mirror keeps updating this same issue as the toy moves on.
 */

export const WISH_LABEL = 'wish';

/** Bullet or checkbox lines in a description, read as acceptance criteria (at most MAX_CRITERIA). */
export function criteriaFromDescription(description: string): string[] {
  return description
    .split(/\r?\n/)
    .map((l) => /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+?)\s*$/.exec(l)?.[1] ?? '')
    .map((c) => oneLine(c, 400))
    .filter((c) => c.length > 0)
    .slice(0, MAX_CRITERIA);
}

/** The text of a description without its bullet lines and headings. */
export function detailsFromDescription(description: string): string {
  return description
    .split(/\r?\n/)
    .filter((l) => !/^\s*(?:[-*+]|\d+[.)])\s+/.test(l) && !/^\s*#/.test(l) && !/^\s*\*\*[^*]+\*\*\s*$/.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1000);
}

export function skillFromLabels(labels: string[]): Skill | null {
  const found = labels.map((l) => l.trim().toLowerCase()).find((l) => isSkill(l));
  return (found as Skill | undefined) ?? null;
}

/** The wish written by hand in the issue, when its description lists criteria; null means a model should write it. */
export function directWish(issue: Pick<LinearWishIssue, 'title' | 'description' | 'labels'>): Wish | null {
  const criteria = criteriaFromDescription(issue.description);
  if (criteria.length === 0) return null;
  try {
    return validateWish({ title: issue.title, details: detailsFromDescription(issue.description), criteria, skill: skillFromLabels(issue.labels) ?? 'gameplay' });
  } catch {
    return null;
  }
}

/** True when the issue was already handled: linked to a toy, or marked as not a wish. */
export function alreadyTaken(issue: Pick<LinearWishIssue, 'attachmentUrls'>, workshopUrl: string): boolean {
  return issue.attachmentUrls.some((u) => u.startsWith(workshopUrl));
}

export interface IntakeDeps {
  linear: Linear;
  board: Board;
  channel: string;
  exec: ExecFn;
  droidPath: string;
  /** Model that writes a wish when the issue has no criteria. */
  model: string;
  workDir: string;
  log: (msg: string) => void;
  logError: (msg: string) => void;
}

/** Turns up to `max` waiting wish issues into wishes. Returns how many were filed. Never throws. */
export async function intakeLinearWishes(deps: IntakeDeps, max: number): Promise<number> {
  if (max <= 0) return 0;
  let issues: LinearWishIssue[];
  try {
    issues = (await deps.linear.issuesWithLabel(WISH_LABEL)).filter((i) => !alreadyTaken(i, deps.linear.workshop));
  } catch (err) {
    deps.logError(`Linear intake: could not list wish issues: ${errorMessage(err)}`);
    return 0;
  }
  let filed = 0;
  for (const issue of issues.slice(0, max)) {
    try {
      let wish = directWish(issue);
      if (!wish) {
        const { text } = await runTextDroid(deps.exec, {
          droidPath: deps.droidPath,
          model: deps.model,
          prompt: wishPrompt(`${issue.title}. ${issue.description}`),
          workDir: path.join(deps.workDir, `linear-${issue.identifier}`),
          timeoutMs: 2 * 60_000,
        });
        const parsed = parseWishReply(text);
        if ('error' in parsed) {
          await deps.linear.linkIssue(issue.id, `${deps.linear.workshop}/#not-a-wish-${encodeURIComponent(issue.identifier)}`, 'Night Workshop: not taken');
          await deps.linear.comment(issue.id, `The Night Workshop did not take this wish: ${parsed.error}`);
          deps.log(`Linear intake: ${issue.identifier} is not a wish (${parsed.error})`);
          continue;
        }
        wish = parsed.wish;
      }
      const { build } = await fileWish(deps.board, deps.channel, wish);
      const timeline = deps.linear.toyUrl(build);
      await deps.linear.linkIssue(issue.id, timeline, 'Night Workshop timeline');
      await deps.linear.comment(
        issue.id,
        [`On the Nice List as **${wish.title}** (${wish.skill}). The elves are bidding.`, ...wish.criteria.map((c) => `- ${c}`), `Timeline: ${timeline}`].join('\n'),
      );
      filed++;
      deps.log(`Linear intake: ${issue.identifier} filed as build ${build}`);
    } catch (err) {
      deps.logError(`Linear intake: ${issue.identifier} skipped: ${errorMessage(err)}`);
    }
  }
  return filed;
}
