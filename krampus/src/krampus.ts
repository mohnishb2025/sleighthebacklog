import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Board, isBoardError, isClaimedBy, type BoardMessage } from '../../head-elf/src/board.ts';
import { extractJson } from '../../head-elf/src/board.ts';
import type { ExecFn } from '../../head-elf/src/exec.ts';
import { shortId } from '../../head-elf/src/git.ts';
import { log, logError, tail } from '../../head-elf/src/log.ts';
import { formatReply, parseReply, parseWish, replyLabels, type Wish } from '../../head-elf/src/toy.ts';
import { errorMessage, isRecord, oneLine, sleep } from '../../head-elf/src/util.ts';
import { loadPlaytest, writePlaytest } from './author.ts';
import { latestPreview } from './preview.ts';
import { runPlaytest } from './runner.ts';
import { asVerdict, playInSandbox, SAMPLE_STATE_PLAYTEST, type SandboxMode } from './sandbox.ts';
import { runVisionCheck } from './vision.ts';
import { onDutyMessage, postToDiscord, verdictMessage } from './discord.ts';
import { issueDescription, type Linear, type Step } from '../../head-elf/src/linear.ts';
import { firstFailure, isHostile, MAX_ATTEMPTS, parseAttempt, retryPair, verdictHeadline, verdictMarkdown, type Verdict } from './verdict.ts';

export const KRAMPUS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = path.resolve(KRAMPUS_ROOT, '..');
export const PROFILE = 'krampus';
export const PRODUCTION_URL = 'https://sleigh-run-chi.vercel.app';
/** Pause after a BLOCKED playtest before the loop looks for work again. */
const BLOCKED_BACKOFF_MS = 60_000;

export interface KrampusConfig {
  channel: string;
  droidPath: string;
  model: string;
  reasoning: string;
  droidTimeoutMs: number;
  ghTimeoutMs: number;
  renewMs: number;
  pollMs: number;
  workspaceRoot: string;
  outputRoot: string;
  testingMd: string;
  droidFile: string;
  bypassSecret?: string;
  /** Model for the advisory vision check on key frames, or `off`. */
  visionModel: string;
  /** Discord webhook for verdict posts; unset turns them off. Never logged. */
  discordWebhookUrl?: string;
  /** The public dashboard, for links in Discord posts. */
  workshopUrl: string;
  /** `on` plays every playtest in a Vercel Sandbox microVM; `off` plays it in Chromium on this machine. */
  sandbox?: SandboxMode;
}

export interface Deps {
  board: Board;
  exec: ExecFn;
  config: KrampusConfig;
  /** Optional one-way mirror of each toy into Linear. */
  linear?: Linear | null;
}

export type Outcome =
  | { status: 'pass'; verdict: Verdict; mergeCommit: string | null }
  | { status: 'broken'; verdict: Verdict; retry: { buildTaskId: string; playtestTaskId: string } | null }
  | { status: 'blocked'; reason: string };

export interface PlaytestTarget {
  playtestTaskId: string;
  buildTaskId: string;
  toyId: string;
  attempt: number;
  wish: Wish;
  prUrl: string | null;
  previewUrl: string | null;
  /** First line of each progress reply on the build thread: what the elf says it built. */
  buildNotes: string[];
  /** Who won this build's auction and for how much; null when there was no auction. */
  award: AwardInfo | null;
}

export interface AwardInfo {
  elf: string;
  profile: string;
  gold: number;
}

/** The latest award reply on a build thread, if it names a winner and a positive bid. */
export function awardOf(replies: BoardMessage[]): AwardInfo | null {
  const award = replies.filter((r) => r.labels.kind === 'award').at(-1);
  if (!award) return null;
  const { payload } = parseReply(award.text);
  if (!isRecord(payload)) return null;
  const profile = typeof payload.profile === 'string' ? payload.profile : null;
  const elf = typeof payload.winner === 'string' ? payload.winner : null;
  const gold = isRecord(payload.bid) && typeof payload.bid.gold === 'number' ? payload.bid.gold : null;
  if (!profile || !elf || gold === null || gold <= 0) return null;
  return { elf, profile, gold };
}

/** Gold change for a verdict: the bid on PASS, minus half the bid (rounded up) on BROKEN. */
export function payoutDelta(verdict: 'PASS' | 'BROKEN', gold: number): number {
  return verdict === 'PASS' ? gold : -Math.ceil(gold / 2);
}

/** First lines of the build thread's progress replies, oldest first. */
export function buildNotes(replies: BoardMessage[]): string[] {
  return replies
    .filter((r) => r.labels.kind === 'progress')
    .map((r) => (r.text ?? '').split('\n')[0]?.trim() ?? '')
    .filter((line) => line.length > 0);
}

/** Cuts long arrays so a state sample stays small enough to read. */
function compactState(_key: string, value: unknown): unknown {
  if (Array.isArray(value) && value.length > 4) return [...value.slice(0, 3), `...(${value.length} items in all)`];
  return value;
}

/** Real `state()` from the preview at the title screen and after about 3 s of play, as JSON; null if it cannot be read. */
export async function sampleState(previewUrl: string, outDir: string, bypassSecret?: string, sandbox: SandboxMode = 'off'): Promise<string | null> {
  let sample: unknown = null;
  try {
    if (sandbox === 'on') {
      const result = await playInSandbox({
        previewUrl,
        prUrl: null,
        source: SAMPLE_STATE_PLAYTEST,
        outDir,
        bypassSecret,
        timeoutMs: 30_000,
        log: (msg) => log(PROFILE, msg),
      });
      if (result.verdict === 'BLOCKED') logError(PROFILE, `could not sample state from ${previewUrl}: ${result.reason ?? 'blocked'}`);
      sample = result.sample ?? null;
      return sample ? JSON.stringify(sample, compactState, 2) : null;
    }
    await runPlaytest({
      previewUrl,
      prUrl: null,
      outDir,
      bypassSecret,
      timeoutMs: 30_000,
      playtest: async (_page, game) => {
        await game.ready();
        await game.pause();
        await game.seed(42);
        const title = await game.state();
        for (let i = 0; i < 9; i++) {
          await game.press('Space');
          await game.step(20);
        }
        sample = { titleScreen: title, afterAbout3sOfPlay: await game.state() };
        return [];
      },
    });
  } catch (err) {
    logError(PROFILE, `could not sample state from ${previewUrl}: ${errorMessage(err)}`);
  }
  return sample ? JSON.stringify(sample, compactState, 2) : null;
}

/** Reads the playtest task and its build thread into everything a playtest needs. */
export async function resolveTarget(board: Board, playtest: BoardMessage): Promise<PlaytestTarget> {
  if (playtest.labels.kind !== 'playtest') throw new Error(`${playtest.id} is not a playtest task (kind=${playtest.labels.kind ?? 'none'})`);
  const buildTaskId = playtest.labels.toy;
  if (!buildTaskId) throw new Error(`playtest task ${playtest.id} has no toy label`);
  const build = await board.read(buildTaskId);
  const preview = latestPreview(build.replies);
  return {
    playtestTaskId: playtest.id,
    buildTaskId,
    toyId: build.message.labels.toy ?? buildTaskId,
    attempt: parseAttempt(playtest.labels.attempt),
    wish: parseWish(build.message.text),
    prUrl: preview?.prUrl ?? null,
    previewUrl: preview?.previewUrl ?? null,
    buildNotes: buildNotes(build.replies),
    award: awardOf(build.replies),
  };
}

async function retrying<T>(what: string, fn: () => Promise<T>, delaysMs = [3_000, 8_000]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const delay = delaysMs[attempt];
      if (delay === undefined) throw err;
      log(PROFILE, `${what} failed (${errorMessage(err)}); retrying in ${delay / 1000} s`);
      await sleep(delay);
    }
  }
}

async function gh(deps: Deps, args: string[]): Promise<string> {
  const res = await deps.exec('gh', args, {
    cwd: os.tmpdir(),
    timeoutMs: deps.config.ghTimeoutMs,
    env: { GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0' },
  });
  if (res.code !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')} ${res.timedOut ? 'timed out' : `exited with code ${res.code}`}: ${tail(res.stderr || res.stdout, 6, 600)}`);
  return res.stdout;
}

async function commentOnPr(deps: Deps, prUrl: string | null, body: string, scratchDir: string): Promise<void> {
  if (!prUrl) return;
  const file = path.join(scratchDir, 'pr-comment.md');
  fs.mkdirSync(scratchDir, { recursive: true });
  fs.writeFileSync(file, body);
  try {
    await retrying('PR comment', () => gh(deps, ['pr', 'comment', prUrl, '--body-file', file]));
  } catch (err) {
    logError(PROFILE, `could not comment on ${prUrl}: ${errorMessage(err)}`);
  }
}

async function say(deps: Deps, threadId: string, kind: 'verdict' | 'shipped' | 'retry' | 'payout', toyId: string, headline: string, payload: unknown, attach?: string[]) {
  return retrying(`Board ${kind} reply`, () =>
    deps.board.reply(threadId, formatReply(headline, payload), { as: PROFILE, labels: replyLabels(kind, toyId), attach }),
  );
}

/** Mirrors a verdict into the toy's Linear issue (if configured): a comment, and a state when given. Never throws. */
async function mirrorVerdict(deps: Deps, t: PlaytestTarget, v: Verdict, step: Step | undefined, note: string): Promise<void> {
  const linear = deps.linear;
  if (!linear) return;
  const failed = v.assertions.filter((a) => !a.pass && !isHostile(a)).slice(0, 5);
  const gold = t.award && v.verdict !== 'BLOCKED' ? payoutDelta(v.verdict, t.award.gold) : null;
  const lines = [
    `**${verdictHeadline(v)}** (attempt ${t.attempt})`,
    note,
    ...failed.map((a) => `- ✗ ${oneLine(a.detail ? `${a.name}: ${a.detail}` : a.name, 300)}`),
    ...(v.consoleErrors[0] ? [`- Console error: ${oneLine(v.consoleErrors[0], 200)}`] : []),
    ...(v.vision ? [`Vision check (advisory): ${v.vision.visible ? 'visible' : 'not visible'}, ${v.vision.confidence.toFixed(2)}${v.vision.bug ? ` - ${oneLine(v.vision.bug, 150)}` : ''}`] : []),
    ...(gold !== null && t.award ? [`Gold: ${t.award.elf} ${gold >= 0 ? '+' : ''}${gold}`] : []),
    `Replay GIF and full history: ${linear.toyUrl(t.toyId)}`,
  ].filter(Boolean);
  await linear.update(
    { toyId: t.toyId, title: t.wish.title, description: issueDescription(t.wish, linear.toyUrl(t.toyId)) },
    { step, comment: lines.join('\n'), log: (m) => logError(PROFILE, m) },
  );
}

/** Tells the Discord channel about a verdict, with the replay GIF. Best effort: never throws. */
async function notifyDiscord(deps: Deps, t: PlaytestTarget, v: Verdict, shippedUrl: string | null): Promise<void> {
  const url = deps.config.discordWebhookUrl;
  if (!url || v.verdict === 'BLOCKED') return;
  const goldDelta = t.award ? payoutDelta(v.verdict, t.award.gold) : null;
  const message = verdictMessage({
    verdict: v,
    title: t.wish.title,
    toyId: t.toyId,
    attempt: t.attempt,
    elf: t.award?.elf ?? null,
    bid: t.award?.gold ?? null,
    goldDelta,
    shippedUrl,
    workshopUrl: deps.config.workshopUrl,
    hasGif: Boolean(v.gifPath),
  });
  try {
    await postToDiscord(url, message, v.gifPath);
  } catch (err) {
    logError(PROFILE, `could not post to Discord: ${errorMessage(err)}`);
  }
}

/** Posts the gold change for this verdict on the build thread. Best effort: the ledger is read from verdicts anyway. */
async function payOut(deps: Deps, t: PlaytestTarget, verdict: 'PASS' | 'BROKEN'): Promise<void> {
  if (!t.award) return;
  const delta = payoutDelta(verdict, t.award.gold);
  const headline = delta >= 0 ? `${t.award.elf} earns ${delta} gold (PASS)` : `${t.award.elf} pays ${-delta} gold (BROKEN)`;
  try {
    await say(deps, t.buildTaskId, 'payout', t.toyId, headline, { elf: t.award.elf, profile: t.award.profile, bid: t.award.gold, delta, verdict });
  } catch (err) {
    logError(PROFILE, `could not post the payout: ${errorMessage(err)}`);
  }
}

/** True when GitHub says the PR cannot merge into its base because of conflicts. Waits briefly while GitHub computes it. */
async function prConflicts(deps: Deps, prUrl: string): Promise<boolean> {
  for (let i = 0; i < 4; i++) {
    try {
      const view = extractJson(await gh(deps, ['pr', 'view', prUrl, '--json', 'mergeable']));
      const mergeable = isRecord(view) ? view.mergeable : undefined;
      if (mergeable === 'CONFLICTING') return true;
      if (mergeable === 'MERGEABLE') return false;
    } catch (err) {
      logError(PROFILE, `could not read mergeable state of ${prUrl}: ${errorMessage(err)}`);
    }
    await sleep(3_000);
  }
  return false;
}

async function ship(deps: Deps, t: PlaytestTarget): Promise<string | null> {
  if (!t.prUrl) throw new Error('PASS but the preview reply has no prUrl to merge');
  await gh(deps, ['pr', 'merge', t.prUrl, '--squash', '--delete-branch']);
  const view = extractJson(await retrying('gh pr view', () => gh(deps, ['pr', 'view', t.prUrl as string, '--json', 'mergeCommit,state'])));
  const merge = isRecord(view) && isRecord(view.mergeCommit) && typeof view.mergeCommit.oid === 'string' ? view.mergeCommit.oid : null;
  await say(deps, t.buildTaskId, 'shipped', t.toyId, `Shipped: ${PRODUCTION_URL}`, { url: PRODUCTION_URL, prUrl: t.prUrl, mergeCommit: merge });
  return merge;
}

async function retryOrGiveUp(
  deps: Deps,
  t: PlaytestTarget,
  v: Verdict,
  opts: { ignoreLimit?: boolean } = {},
): Promise<{ buildTaskId: string; playtestTaskId: string } | null> {
  // A merge conflict is not the elf's fault, so it may go past the attempt limit.
  if (!opts.ignoreLimit && t.attempt >= MAX_ATTEMPTS) {
    await deps.board.block(t.buildTaskId, 'needs a human').catch((err) => logError(PROFILE, `could not block ${t.buildTaskId}: ${errorMessage(err)}`));
    log(PROFILE, `attempt ${t.attempt} of ${MAX_ATTEMPTS} failed; ${t.buildTaskId} needs a human`);
    return null;
  }
  const pair = retryPair(t.wish, v, t.attempt, t.toyId);
  const build = await deps.board.createTask(deps.config.channel, pair.buildText, pair.buildLabels);
  const pt = pair.playtest(build.id);
  const playtest = await deps.board.createTask(deps.config.channel, pt.text, pt.labels);
  await deps.board.setNeeds(playtest.id, [build.id]);
  const ids = { buildTaskId: build.id, playtestTaskId: playtest.id, attempt: t.attempt + 1 };
  await say(deps, t.toyId, 'retry', t.toyId, `Krampus sent it back: attempt ${t.attempt + 1} is build ${build.id}`, ids).catch((err) =>
    logError(PROFILE, `could not post the retry reply: ${errorMessage(err)}`),
  );
  return { buildTaskId: build.id, playtestTaskId: playtest.id };
}

/**
 * Runs the advisory vision check on the replay's key frames and stores the result on the verdict. Never throws and
 * never changes PASS/BROKEN. Returns the Factory credits it used.
 */
async function addVision(deps: Deps, v: Verdict, wish: Wish, workDir: string, scope: string): Promise<number | null> {
  if (v.verdict === 'BLOCKED' || !v.keyFrames?.length || deps.config.visionModel === 'off') return null;
  try {
    const { vision, credits } = await runVisionCheck(deps.exec, {
      droidPath: deps.config.droidPath,
      model: deps.config.visionModel,
      frames: v.keyFrames,
      wish,
      workDir,
      timeoutMs: 3 * 60_000,
    });
    v.vision = vision;
    if (vision) log(scope, `vision: ${vision.visible ? 'visible' : 'not visible'} ${vision.confidence.toFixed(2)}${vision.bug ? ` (${vision.bug})` : ''}`);
    return credits;
  } catch (err) {
    logError(scope, `vision check skipped: ${errorMessage(err)}`);
    return null;
  }
}

/**
 * Plays the droid's playtest file against the preview: in a Vercel Sandbox when `config.sandbox` is on (the
 * droid's code never runs next to Krampus's tokens), otherwise in Chromium on this machine.
 */
async function playFile(config: KrampusConfig, t: { previewUrl: string; prUrl: string | null }, file: string, outDir: string, scope: string): Promise<Verdict> {
  if (config.sandbox === 'on') {
    log(scope, `playing ${t.previewUrl} in a Vercel Sandbox`);
    const result = await playInSandbox({
      previewUrl: t.previewUrl,
      prUrl: t.prUrl,
      source: fs.readFileSync(file, 'utf8'),
      outDir,
      bypassSecret: config.bypassSecret,
      log: (msg) => log(scope, msg),
    });
    return asVerdict(result);
  }
  log(scope, `playing ${t.previewUrl}`);
  return runPlaytest({ previewUrl: t.previewUrl, prUrl: t.prUrl, playtest: await loadPlaytest(file), outDir, bypassSecret: config.bypassSecret });
}

/** Writes and runs a playtest for a task without claiming, posting, merging or retrying. */
export async function dryRun(deps: Deps, playtestTaskId: string): Promise<Verdict | { blocked: string }> {
  const { board, config } = deps;
  const t = await resolveTarget(board, (await board.read(playtestTaskId)).message);
  if (!t.previewUrl) return { blocked: 'the build thread has no preview URL' };
  const id = `dry-${shortId(playtestTaskId)}`;
  const scope = `${PROFILE} ${id}`;
  log(scope, 'sampling state() from the preview');
  const stateSample = await sampleState(t.previewUrl, path.join(config.outputRoot, id, 'state-sample'), config.bypassSecret, config.sandbox);
  log(scope, 'writing the playtest with the Krampus droid');
  const { file } = await writePlaytest(deps.exec, {
    droidPath: config.droidPath,
    workspaceDir: path.join(config.workspaceRoot, id),
    testingMdPath: config.testingMd,
    wish: t.wish,
    context: { notes: t.buildNotes, stateSample },
    model: config.model,
    reasoning: config.reasoning,
    droidFile: config.droidFile,
    timeoutMs: config.droidTimeoutMs,
  });
  const outDir = path.join(config.outputRoot, id);
  const v = await playFile(config, { previewUrl: t.previewUrl, prUrl: t.prUrl }, file, outDir, scope);
  await addVision(deps, v, t.wish, path.join(config.workspaceRoot, `${id}-vision`), scope);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'verdict.json'), JSON.stringify(v, null, 2));
  log(scope, verdictHeadline(v));
  return v;
}

/** Plays one playtest task end to end: claim, write, run, post, then ship, retry or release. */
export async function playOnce(deps: Deps, playtestTaskId: string, opts: { alreadyClaimed?: boolean } = {}): Promise<Outcome> {
  const { board, config } = deps;
  const thread = await board.read(playtestTaskId);
  const t = await resolveTarget(board, thread.message);
  const scope = `${PROFILE} ${shortId(playtestTaskId)}`;
  if (!opts.alreadyClaimed && !isClaimedBy(thread.message.task, PROFILE)) {
    try {
      await board.claim(playtestTaskId, { as: PROFILE });
    } catch (err) {
      // A retried claim whose first try landed reports task_claimed; accept it when the claim is Krampus's.
      if (!isBoardError(err, 'task_claimed') || !isClaimedBy((await board.read(playtestTaskId)).message.task, PROFILE)) throw err;
    }
  }
  log(scope, `claimed; toy ${t.toyId}, build ${t.buildTaskId}, attempt ${t.attempt}`);

  const renew = setInterval(() => {
    board.renew(playtestTaskId, { as: PROFILE }).catch((err) => logError(scope, `lease renew failed: ${errorMessage(err)}`));
  }, config.renewMs);
  let finished = false;
  try {
    if (!t.previewUrl) {
      // The build task is finished, so its thread will never get a preview. Releasing the task would only let the
      // loop claim it again at once; fail it so a person can resume the toy.
      const reason = 'the build thread has no preview URL';
      await say(deps, t.buildTaskId, 'verdict', t.toyId, `Krampus: BLOCKED - ${reason}`, { verdict: 'BLOCKED', reason, prUrl: t.prUrl });
      await board.fail(playtestTaskId, `BLOCKED: ${reason}`, { as: PROFILE });
      finished = true;
      return { status: 'blocked', reason };
    }

    const id = shortId(playtestTaskId);
    const workspaceDir = path.join(config.workspaceRoot, id);
    log(scope, 'sampling state() from the preview');
    const stateSample = await sampleState(t.previewUrl, path.join(config.outputRoot, id, 'state-sample'), config.bypassSecret, config.sandbox);
    log(scope, 'writing the playtest with the Krampus droid');
    const { file, credits } = await writePlaytest(deps.exec, {
      droidPath: config.droidPath,
      workspaceDir,
      testingMdPath: config.testingMd,
      wish: t.wish,
      context: { notes: t.buildNotes, stateSample },
      model: config.model,
      reasoning: config.reasoning,
      droidFile: config.droidFile,
      timeoutMs: config.droidTimeoutMs,
    });
    const outDir = path.join(config.outputRoot, id);
    const v = await playFile(config, { previewUrl: t.previewUrl, prUrl: t.prUrl }, file, outDir, scope);
    const visionCredits = await addVision(deps, v, t.wish, path.join(config.workspaceRoot, `${id}-vision`), scope);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'verdict.json'), JSON.stringify(v, null, 2));
    log(scope, verdictHeadline(v));

    const spent = (credits ?? 0) + (visionCredits ?? 0);
    const { keyFrames: _frames, ...posted } = v;
    await say(deps, t.buildTaskId, 'verdict', t.toyId, verdictHeadline(v), { ...posted, factoryCredits: spent || null }, v.gifPath ? [v.gifPath] : undefined);
    if (v.verdict !== 'BLOCKED') await commentOnPr(deps, t.prUrl, verdictMarkdown(v, t.buildTaskId), outDir);

    if (v.verdict === 'BLOCKED') {
      await board.release(playtestTaskId, { as: PROFILE });
      finished = true;
      return { status: 'blocked', reason: v.reason ?? 'unknown' };
    }
    if (v.verdict === 'PASS') {
      if (t.prUrl && (await prConflicts(deps, t.prUrl))) {
        // Another toy shipped while this one was in the workshop. Send it back so Head Elf merges main and the elf
        // resolves the conflicts; never merge by hand here.
        const conflict: Verdict = {
          ...v,
          verdict: 'BROKEN',
          assertions: [
            ...v.assertions,
            { name: 'Merge: the PR merges cleanly into main', pass: false, detail: 'GitHub reports merge conflicts with main (another toy shipped first). Merge main and resolve the conflicts, keeping both features.' },
          ],
        };
        log(scope, 'PASS, but the PR conflicts with main; sending it back to merge main');
        await say(deps, t.buildTaskId, 'verdict', t.toyId, 'Krampus: PASS, but the PR conflicts with main. Sent back to merge main.', conflict);
        await board.fail(playtestTaskId, 'PR conflicts with main', { as: PROFILE });
        finished = true;
        const retry = await retryOrGiveUp(deps, t, conflict, { ignoreLimit: true });
        await mirrorVerdict(deps, t, v, 'progress', 'The playtest passed, but the PR conflicts with main (another toy shipped first). Sent back to merge main.');
        return { status: 'broken', verdict: conflict, retry };
      }
      // Ship first: a Board claim problem must never block a merge Krampus has approved.
      finished = true;
      const mergeCommit = await ship(deps, t);
      await payOut(deps, t, 'PASS');
      await notifyDiscord(deps, t, v, PRODUCTION_URL);
      await mirrorVerdict(deps, t, v, 'done', `Merged and live: ${PRODUCTION_URL}`);
      try {
        await board.complete(playtestTaskId, verdictHeadline(v), { as: PROFILE });
      } catch (err) {
        logError(PROFILE, `shipped, but could not complete the playtest task (continuing): ${errorMessage(err)}`);
      }
      return { status: 'pass', verdict: v, mergeCommit };
    }
    await board.fail(playtestTaskId, firstFailure(v), { as: PROFILE });
    finished = true;
    await payOut(deps, t, 'BROKEN');
    await notifyDiscord(deps, t, v, null);
    const retry = await retryOrGiveUp(deps, t, v);
    await mirrorVerdict(
      deps,
      t,
      v,
      retry ? 'progress' : undefined,
      retry ? `Sent back to the workshop: attempt ${t.attempt + 1} is on the Nice List.` : `Out of attempts (${MAX_ATTEMPTS}); this toy needs a human.`,
    );
    return { status: 'broken', verdict: v, retry };
  } finally {
    clearInterval(renew);
    if (!finished) {
      await board.release(playtestTaskId, { as: PROFILE }).catch((err) => logError(scope, `could not release the task: ${errorMessage(err)}`));
    }
  }
}

/** Claims ready playtest tasks as `krampus` until stopped, checking every `pollMs`. */
export async function runLoop(deps: Deps, signal: AbortSignal): Promise<void> {
  log(PROFILE, `watching ${deps.config.channel} for playtest tasks`);
  if (deps.config.discordWebhookUrl) {
    // Also proves the webhook works every time Krampus starts.
    await postToDiscord(deps.config.discordWebhookUrl, onDutyMessage(deps.config.workshopUrl))
      .then(() => log(PROFILE, 'posted the on-duty message to Discord'))
      .catch((err: unknown) => logError(PROFILE, `could not post to Discord: ${errorMessage(err)}`));
  }
  while (!signal.aborted) {
    try {
      const task = await deps.board.claimReady(deps.config.channel, { as: PROFILE, label: 'kind=playtest', signal });
      if (task) {
        const outcome = await playOnce(deps, task.id, { alreadyClaimed: true });
        log(PROFILE, `${task.id}: ${outcome.status}`);
        // A released BLOCKED task is ready again at once; wait before looking so it is not replayed every few seconds.
        if (outcome.status === 'blocked') await sleep(BLOCKED_BACKOFF_MS, signal).catch(() => undefined);
        continue;
      }
      // `claim --ready` can answer nothing_ready while the list shows ready playtests (seen for wishes made in the
      // live Workshop form). Fall back to a listed ready playtest and claim it by id.
      const ready = await deps.board.listTasks(deps.config.channel, { state: 'ready', label: 'kind=playtest', limit: 10 });
      // A playtest is briefly "ready" between being created and being told to wait for its build. Only take one
      // whose build task has completed, so there is a preview to play.
      let next: BoardMessage | undefined;
      for (const candidate of [...ready].reverse()) {
        const buildId = candidate.labels.toy;
        if (!buildId) continue;
        if ((await deps.board.read(buildId)).message.task?.state === 'completed') {
          next = candidate;
          break;
        }
      }
      if (next) {
        const outcome = await playOnce(deps, next.id);
        log(PROFILE, `${next.id}: ${outcome.status}`);
        if (outcome.status === 'blocked') await sleep(BLOCKED_BACKOFF_MS, signal).catch(() => undefined);
        continue;
      }
    } catch (err) {
      if (signal.aborted) break;
      logError(PROFILE, errorMessage(err));
    }
    await sleep(deps.config.pollMs, signal).catch(() => undefined);
  }
}
