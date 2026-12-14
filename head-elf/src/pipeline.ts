import fs from 'node:fs';
import path from 'node:path';
import { Board, BoardError, isBoardError, isClaimedBy, type BoardMessage } from './board.ts';
import type { Config } from './config.ts';
import { runDroid, summarizeDroidResult, type DroidResult } from './droid.ts';
import type { Elf } from './elves.ts';
import type { ExecFn } from './exec.ts';
import { Git, branchForTask, shortId } from './git.ts';
import { GitHub } from './github.ts';
import { findVercelDeployment } from './vercel.ts';
import { issueDescription, type Linear, type Step } from './linear.ts';
import { log, logError, redact, tail } from './log.ts';
import { buildElfPrompt } from './prompt.ts';
import { formatReply, parseWish, replyLabels, type ReplyKind, type Wish } from './toy.ts';
import { errorMessage, oneLine } from './util.ts';

export interface PipelineDeps {
  config: Config;
  board: Board;
  exec: ExecFn;
  elf: Elf;
  /** Optional one-way mirror of each toy into Linear. */
  linear?: Linear | null;
}

export interface PipelineOptions {
  /** Set when `run` already claimed the task through `claimReady`. */
  alreadyClaimed?: boolean;
  /** Krampus's findings from a failed playtest, for a retry. */
  findings?: string | null;
  signal?: AbortSignal;
  /** Fail (not release) the task even when the error came before the droid started. */
  failOnEarlyError?: boolean;
  /** The bid that won this task in the elf market, when there was one. */
  bid?: WinningBid | null;
  market?: 'on' | 'off';
}

export interface WinningBid {
  elf: string;
  gold: number;
  confidence: number;
  plan?: string;
}

export type PipelineStatus = 'completed' | 'failed' | 'error' | 'claim_lost' | 'aborted';

export interface PipelineOutcome {
  status: PipelineStatus;
  buildTaskId: string;
  prUrl?: string;
  previewUrl?: string | null;
  error?: string;
}

export interface CheckResult {
  passed: boolean;
  tail: string;
}

export interface PreviewPayload {
  prUrl: string;
  previewUrl: string | null;
  branch: string;
  sha: string;
  testsPassed: boolean;
  buildPassed: boolean;
  diffStat: string;
  elf: string;
  modelId: string;
  durationMs: number;
  droidUsage: unknown;
  /** Factory credits the build's droid run used (null when resumed without a run, or not reported). */
  factoryCredits: number | null;
  bid: { elf: string; gold: number; confidence: number } | null;
  market: 'on' | 'off';
}

class ClaimLostError extends Error {
  constructor() {
    super('The claim on the build task was lost');
    this.name = 'ClaimLostError';
  }
}

interface Ctx {
  deps: PipelineDeps;
  opts: PipelineOptions;
  git: Git;
  gh: GitHub;
  taskId: string;
  toyId: string;
  attempt: number;
  branch: string;
  worktree: string;
  scope: string;
  startedAt: number;
  controller: AbortController;
  stage: string;
  claimHeld: boolean;
  claimLost: boolean;
  droidStarted: boolean;
  task?: BoardMessage;
  wish?: Wish;
  scratch?: string;
  startSha?: string;
  /** Files left in conflict after merging the latest base branch into this toy branch. */
  conflicts?: string[];
  droid?: DroidResult;
  resumed?: boolean;
  summary?: string;
  tests?: CheckResult;
  build?: CheckResult;
  sha?: string;
  diffStat?: string;
  prUrl?: string;
  prCreated?: boolean;
  previewUrl?: string | null;
}

function checkpoint(ctx: Ctx): void {
  if (ctx.claimLost) throw new ClaimLostError();
  if (ctx.controller.signal.aborted) throw new Error('Head Elf was stopped');
}

async function step<T>(ctx: Ctx, name: string, fn: () => Promise<T>): Promise<T> {
  checkpoint(ctx);
  ctx.stage = name;
  const started = Date.now();
  log(ctx.scope, `${name}: start`);
  const result = await fn();
  log(ctx.scope, `${name}: done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  return result;
}

function say(ctx: Ctx, kind: ReplyKind, headline: string, payload?: unknown): Promise<BoardMessage> {
  return ctx.deps.board.reply(ctx.taskId, formatReply(headline, payload), {
    as: ctx.deps.elf.profile,
    labels: replyLabels(kind, ctx.toyId),
  });
}

/** Posts a status reply without letting a slow or failed post stop the build. */
async function sayBestEffort(ctx: Ctx, kind: ReplyKind, headline: string, payload?: unknown): Promise<void> {
  try {
    await say(ctx, kind, headline, payload);
  } catch (err) {
    if (isBoardError(err, 'claim_lost')) throw err;
    logError(ctx.scope, `could not post the ${kind} reply (continuing): ${errorMessage(err)}`);
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Comments on a pull request, retrying network failures; never stops the build. */
async function commentBestEffort(ctx: Ctx, prUrl: string, bodyFile: string): Promise<void> {
  const delaysMs = [3_000, 10_000];
  for (let attempt = 0; ; attempt++) {
    try {
      await ctx.gh.commentPr(prUrl, bodyFile);
      return;
    } catch (err) {
      const wait = delaysMs[attempt];
      if (wait === undefined) {
        logError(ctx.scope, `could not comment on ${prUrl} (continuing): ${oneLine(errorMessage(err), 200)}`);
        return;
      }
      await delay(wait);
    }
  }
}

// Step 1
async function readTask(ctx: Ctx): Promise<void> {
  const thread = await ctx.deps.board.read(ctx.taskId);
  const task = thread.message;
  if (!task.task) throw new Error(`${ctx.taskId} is not a Board task`);
  if (task.labels.kind && task.labels.kind !== 'build') throw new Error(`${ctx.taskId} is a ${task.labels.kind} task, not a build task`);
  ctx.task = task;
  ctx.wish = parseWish(task.text);
  log(ctx.scope, `wish "${ctx.wish.title}" (${ctx.wish.skill}), task state ${task.task.state}`);
}

async function claimTask(ctx: Ctx): Promise<void> {
  const { board, elf, config } = ctx.deps;
  if (ctx.opts.alreadyClaimed) {
    ctx.claimHeld = true;
    log(ctx.scope, `already claimed as ${elf.profile}`);
    return;
  }
  const state = ctx.task?.task?.state;
  if (state === 'claimed' && isClaimedBy(ctx.task?.task ?? null, elf.profile)) {
    await board.renew(ctx.taskId, { as: elf.profile, lease: config.claimLease });
    ctx.claimHeld = true;
    log(ctx.scope, `reusing the existing claim of ${elf.profile}`);
    return;
  }
  if (state !== 'ready') throw new Error(`Build task is ${state ?? 'in an unknown state'}, not ready`);
  try {
    await board.claim(ctx.taskId, { as: elf.profile, lease: config.claimLease });
  } catch (err) {
    // A retried claim whose first try landed reports task_claimed; accept it when the claim is ours.
    if (!isBoardError(err, 'task_claimed')) throw err;
    const fresh = await board.read(ctx.taskId);
    if (!isClaimedBy(fresh.message.task, elf.profile)) throw err;
    log(ctx.scope, `claim already held by ${elf.profile}`);
  }
  ctx.claimHeld = true;
}

function startRenewal(ctx: Ctx): () => void {
  const { board, elf, config } = ctx.deps;
  const timer = setInterval(() => {
    board.renew(ctx.taskId, { as: elf.profile, lease: config.claimLease }).then(
      () => log(ctx.scope, 'claim renewed'),
      (err: unknown) => {
        if (isBoardError(err, 'claim_lost', 'task_finished', 'task_claimed', 'not_claimed')) {
          ctx.claimLost = true;
          ctx.claimHeld = false;
          logError(ctx.scope, `claim lost (${(err as BoardError).reason}); stopping this build`);
          ctx.controller.abort(new ClaimLostError());
        } else {
          logError(ctx.scope, `claim renewal failed, will retry: ${errorMessage(err)}`);
        }
      },
    );
  }, config.timeouts.claimRenewMs);
  return () => clearInterval(timer);
}

// Step 3
async function prepareWorktree(ctx: Ctx): Promise<void> {
  const { config } = ctx.deps;
  const fetchDelaysMs = [5_000, 15_000];
  for (let attempt = 0; ; attempt++) {
    checkpoint(ctx);
    try {
      await ctx.git.fetch(config.repoRoot, config.remote);
      break;
    } catch (err) {
      const wait = fetchDelaysMs[attempt];
      if (wait === undefined) throw err;
      logError(ctx.scope, `fetch attempt ${attempt + 1} failed, retrying in ${wait / 1000}s: ${oneLine(errorMessage(err), 200)}`);
      await delay(wait);
    }
  }
  const how = await ctx.git.ensureWorktree({
    repoRoot: config.repoRoot,
    worktreePath: ctx.worktree,
    branch: ctx.branch,
    remote: config.remote,
    baseBranch: config.baseBranch,
  });
  ctx.scratch = await ctx.git.scratchDir(ctx.worktree);
  log(ctx.scope, `worktree ${how}: ${ctx.worktree} on ${ctx.branch}`);
  // Other toys may have shipped since this branch started. Bring their changes in now so the PR can merge cleanly.
  const base = `${config.remote}/${config.baseBranch}`;
  const { conflicts } = await ctx.git.mergeLatest(ctx.worktree, base);
  ctx.conflicts = conflicts;
  log(ctx.scope, conflicts.length > 0 ? `merged ${base}: conflicts in ${conflicts.join(', ')} for the elf to resolve` : `merged ${base}: clean`);
}

/** Extra instructions for the elf when merging the latest base branch left conflicts. */
export function conflictInstructions(files: string[], baseBranch: string): string {
  return [
    '',
    '## First: resolve merge conflicts',
    '',
    `Other toys shipped to ${baseBranch} while this one was being built. Head Elf merged ${baseBranch} into this branch and git left conflicts in:`,
    '',
    ...files.map((f) => `- ${f}`),
    '',
    'Before anything else, resolve every conflict so that both this toy and the features already on main keep working. Remove every conflict marker (<<<<<<<, =======, >>>>>>>). Do not run git commands; Head Elf commits the merge.',
    '',
  ].join('\n');
}

async function pnpm(ctx: Ctx, args: string[], timeoutMs: number): Promise<CheckResult> {
  const res = await ctx.deps.exec('pnpm', args, {
    cwd: ctx.worktree,
    timeoutMs,
    signal: ctx.controller.signal,
    env: { CI: 'true', FORCE_COLOR: '0', NO_COLOR: '1' },
  });
  if (res.aborted) checkpoint(ctx);
  const output = `${res.stdout}\n${res.stderr}`;
  return { passed: res.code === 0 && !res.timedOut, tail: res.timedOut ? `timed out\n${tail(output)}` : tail(output) };
}

// Step 4
async function installDeps(ctx: Ctx): Promise<void> {
  const res = await pnpm(ctx, ['install', '--frozen-lockfile'], ctx.deps.config.timeouts.installMs);
  if (!res.passed) throw new Error(`pnpm install --frozen-lockfile failed: ${oneLine(res.tail, 400)}`);
}

// Step 5
async function runElf(ctx: Ctx): Promise<void> {
  const { config, elf } = ctx.deps;
  if (!ctx.wish || !ctx.scratch) throw new Error('Pipeline state is incomplete');
  const promptFile = path.join(ctx.scratch, 'prompt.md');
  fs.writeFileSync(
    promptFile,
    buildElfPrompt({
      wish: ctx.wish,
      elf,
      buildTaskId: ctx.taskId,
      branch: ctx.branch,
      attempt: ctx.attempt,
      findings: ctx.opts.findings,
    }) + (ctx.conflicts && ctx.conflicts.length > 0 ? conflictInstructions(ctx.conflicts, config.baseBranch) : ''),
    'utf8',
  );
  ctx.startSha = await ctx.git.headSha(ctx.worktree);
  const hasConflicts = (ctx.conflicts?.length ?? 0) > 0;
  if (!hasConflicts && ctx.task?.labels.resume === '1' && (await hasEarlierWork(ctx))) {
    ctx.resumed = true;
    ctx.summary = `Resumed ${elf.name}'s earlier build on ${ctx.branch} (no new droid run)`;
    log(ctx.scope, ctx.summary);
    return;
  }
  log(ctx.scope, `droid exec as ${elf.name} with model ${elf.droidModelId}`);
  ctx.droidStarted = true;
  ctx.droid = await runDroid(ctx.deps.exec, {
    droidPath: config.droidPath,
    cwd: ctx.worktree,
    modelId: elf.droidModelId,
    promptFile,
    timeoutMs: config.timeouts.droidMs,
    signal: ctx.controller.signal,
  });
  ctx.summary = summarizeDroidResult(ctx.droid.result);
  log(ctx.scope, `droid session ${ctx.droid.sessionId ?? '(no id)'}: ${ctx.summary}`);
}

// Step 7
async function verify(ctx: Ctx): Promise<void> {
  const { timeouts } = ctx.deps.config;
  ctx.tests = await pnpm(ctx, ['--filter', 'sleigh-run', 'test'], timeouts.testMs);
  ctx.build = await pnpm(ctx, ['--filter', 'sleigh-run', 'build'], timeouts.buildMs);
  log(ctx.scope, `tests ${ctx.tests.passed ? 'passed' : 'FAILED'}, build ${ctx.build.passed ? 'passed' : 'FAILED'}`);
}

/** Uncommitted changes, or commits ahead of the base branch, left by an earlier run on this branch. */
async function hasEarlierWork(ctx: Ctx): Promise<boolean> {
  const { config } = ctx.deps;
  if (await ctx.git.isDirty(ctx.worktree)) return true;
  return (await ctx.git.diffStat(ctx.worktree, `${config.remote}/${config.baseBranch}`)).trim().length > 0;
}

// Step 8
async function hasWork(ctx: Ctx): Promise<boolean> {
  if (ctx.resumed) return hasEarlierWork(ctx);
  if (await ctx.git.isDirty(ctx.worktree)) return true;
  const head = await ctx.git.headSha(ctx.worktree);
  return head !== ctx.startSha;
}

// Step 9
async function commitAndPush(ctx: Ctx): Promise<void> {
  const { config, elf } = ctx.deps;
  if (ctx.conflicts && ctx.conflicts.length > 0) {
    const left = await ctx.git.filesWithConflictMarkers(ctx.worktree, ctx.conflicts);
    if (left.length > 0) throw new Error(`${elf.name} left merge conflict markers in ${left.join(', ')}`);
  }
  if (await ctx.git.isDirty(ctx.worktree)) {
    await ctx.git.commitAll(ctx.worktree, `Toy: ${ctx.wish?.title} (${elf.name})`);
  } else {
    log(ctx.scope, 'nothing left to commit; the droid already committed');
  }
  ctx.sha = await ctx.git.headSha(ctx.worktree);
  ctx.diffStat = await ctx.git.diffStat(ctx.worktree, `${config.remote}/${config.baseBranch}`);
  const pushDelaysMs = [5_000, 15_000];
  for (let attempt = 0; ; attempt++) {
    checkpoint(ctx);
    try {
      await ctx.git.push(ctx.worktree, config.remote, ctx.branch);
      break;
    } catch (err) {
      const wait = pushDelaysMs[attempt];
      if (wait === undefined) throw err;
      logError(ctx.scope, `push attempt ${attempt + 1} failed, retrying in ${wait / 1000}s: ${oneLine(errorMessage(err), 200)}`);
      await delay(wait);
    }
  }
  log(ctx.scope, `pushed ${ctx.branch} at ${ctx.sha.slice(0, 12)} (${ctx.diffStat || 'no diff stat'})`);
}

function checkLine(name: string, check: CheckResult | undefined): string {
  return `${name}: ${check?.passed ? 'passed' : 'FAILED'}`;
}

function outputBlock(title: string, check: CheckResult | undefined): string {
  if (!check?.tail) return '';
  return `<details><summary>${title}</summary>\n\n\`\`\`\n${check.tail.replace(/```/g, "'''")}\n\`\`\`\n\n</details>`;
}

export function formatPrBody(ctx: {
  wish: Wish;
  elf: Elf;
  taskId: string;
  thread: string | null;
  attempt: number;
  summary: string;
  tests?: CheckResult;
  build?: CheckResult;
  sha?: string;
  diffStat?: string;
  bid?: WinningBid | null;
}): string {
  const { wish, elf } = ctx;
  return [
    `## Toy: ${wish.title}`,
    `Skill: \`${wish.skill}\``,
    wish.details,
    '### Acceptance criteria',
    wish.criteria.map((c) => `- [ ] ${c}`).join('\n'),
    '### Build',
    [
      `- Elf: ${elf.name} (\`${elf.profile}\`), model \`${elf.droidModelId}\``,
      `- Attempt: ${ctx.attempt}`,
      ctx.bid ? `- Winning bid: ${ctx.bid.elf}, ${ctx.bid.gold} gold, confidence ${ctx.bid.confidence.toFixed(2)}${ctx.bid.plan ? `, plan: ${ctx.bid.plan}` : ''}` : '',
      ctx.sha ? `- Commit: ${ctx.sha}` : '',
      ctx.diffStat ? `- Diff: ${ctx.diffStat}` : '',
      `- ${checkLine('Tests (`pnpm --filter sleigh-run test`)', ctx.tests)}`,
      `- ${checkLine('Build (`pnpm --filter sleigh-run build`)', ctx.build)}`,
      `- Elf summary: ${ctx.summary}`,
    ]
      .filter(Boolean)
      .join('\n'),
    outputBlock('Test output (tail)', ctx.tests),
    outputBlock('Build output (tail)', ctx.build),
    '### Board',
    `- Build task: \`${ctx.taskId}\`\n- Thread: \`${ctx.thread ?? 'unknown'}\``,
    '_Opened by Head Elf. Krampus playtests the preview before anything ships._',
  ]
    .filter((p) => p.trim().length > 0)
    .join('\n\n');
}

// Step 10
async function openOrUpdatePr(ctx: Ctx): Promise<void> {
  const { config, elf } = ctx.deps;
  if (!ctx.wish || !ctx.scratch) throw new Error('Pipeline state is incomplete');
  const body = formatPrBody({
    wish: ctx.wish,
    elf,
    taskId: ctx.taskId,
    thread: ctx.task?.thread ?? null,
    attempt: ctx.attempt,
    summary: ctx.summary ?? '',
    tests: ctx.tests,
    build: ctx.build,
    sha: ctx.sha,
    diffStat: ctx.diffStat,
    bid: ctx.opts.bid,
  });
  const bodyFile = path.join(ctx.scratch, 'pr-body.md');
  const existing = await ctx.gh.findOpenPr(ctx.branch);
  if (existing) {
    fs.writeFileSync(bodyFile, `### New build (attempt ${ctx.attempt})\n\n${body}`, 'utf8');
    await commentBestEffort(ctx, existing, bodyFile);
    ctx.prUrl = existing;
    ctx.prCreated = false;
    log(ctx.scope, `commented on existing pull request ${existing}`);
    return;
  }
  fs.writeFileSync(bodyFile, body, 'utf8');
  await ctx.gh.ensureToyLabel();
  ctx.prUrl = await ctx.gh.createPr({ branch: ctx.branch, base: config.baseBranch, title: `Toy: ${ctx.wish.title}`, bodyFile });
  ctx.prCreated = true;
  log(ctx.scope, `opened pull request ${ctx.prUrl}`);
}

// Step 11
async function findPreview(ctx: Ctx): Promise<void> {
  const { config } = ctx.deps;
  if (!ctx.sha) throw new Error('Pipeline state is incomplete');
  ctx.previewUrl = await ctx.gh.waitForPreviewUrl(ctx.sha, {
    intervalMs: config.timeouts.previewPollIntervalMs,
    maxWaitMs: config.timeouts.previewMaxWaitMs,
    project: config.vercelProject,
    signal: ctx.controller.signal,
    onPoll: (n) => {
      if (n === 1 || n % 6 === 0) log(ctx.scope, `waiting for the Vercel preview (poll ${n})`);
    },
    fallback: () =>
      findVercelDeployment(ctx.deps.exec, {
        project: config.vercelProject,
        sha: ctx.sha as string,
        team: config.vercelTeam,
        timeoutMs: config.timeouts.ghMs,
        signal: ctx.controller.signal,
      }),
  });
  if (ctx.previewUrl) log(ctx.scope, `preview ${ctx.previewUrl}`);
  else log(ctx.scope, `no preview deployment found for ${ctx.sha.slice(0, 12)} within ${Math.round(config.timeouts.previewMaxWaitMs / 60_000)} minutes`);
}

// Step 12
async function announcePreview(ctx: Ctx): Promise<PreviewPayload> {
  const { elf } = ctx.deps;
  if (!ctx.prUrl || !ctx.sha || !ctx.scratch) throw new Error('Pipeline state is incomplete');
  const commentFile = path.join(ctx.scratch, 'preview-comment.md');
  fs.writeFileSync(
    commentFile,
    ctx.previewUrl
      ? `Vercel preview for ${ctx.sha.slice(0, 12)}: ${ctx.previewUrl}`
      : `No Vercel preview deployment showed up for ${ctx.sha.slice(0, 12)} within the wait window. Check the Vercel dashboard.`,
    'utf8',
  );
  await commentBestEffort(ctx, ctx.prUrl, commentFile);
  const payload: PreviewPayload = {
    prUrl: ctx.prUrl,
    previewUrl: ctx.previewUrl ?? null,
    branch: ctx.branch,
    sha: ctx.sha,
    testsPassed: ctx.tests?.passed ?? false,
    buildPassed: ctx.build?.passed ?? false,
    diffStat: ctx.diffStat ?? '',
    elf: elf.name,
    modelId: elf.droidModelId,
    durationMs: Date.now() - ctx.startedAt,
    droidUsage: ctx.droid?.usage ?? null,
    factoryCredits: ctx.droid?.credits ?? null,
    bid: ctx.opts.bid ? { elf: ctx.opts.bid.elf, gold: ctx.opts.bid.gold, confidence: ctx.opts.bid.confidence } : null,
    market: ctx.opts.market ?? ctx.deps.config.market,
  };
  const headline = ctx.previewUrl
    ? `${elf.name}'s build is up: ${ctx.previewUrl}`
    : `${elf.name}'s build is pushed (${ctx.prUrl}), but no preview URL appeared`;
  await sayBestEffort(ctx, 'preview', headline, payload);
  return payload;
}

/** Mirrors this toy into Linear (if configured): ensure its issue, then optionally move it and comment. Never throws. */
async function mirror(ctx: Ctx, step: Step | undefined, comment: string): Promise<void> {
  const linear = ctx.deps.linear;
  if (!linear || !ctx.wish) return;
  await linear.update(
    { toyId: ctx.toyId, title: ctx.wish.title, description: issueDescription(ctx.wish, linear.toyUrl(ctx.toyId)) },
    { step, comment, log: (m) => logError(ctx.scope, m) },
  );
}

async function handleError(ctx: Ctx, err: unknown): Promise<PipelineOutcome> {
  const { board, elf } = ctx.deps;
  const claimLost = ctx.claimLost || err instanceof ClaimLostError || isBoardError(err, 'claim_lost');
  if (claimLost) {
    logError(ctx.scope, `claim lost during ${ctx.stage}; the task returns to the pool`);
    return { status: 'claim_lost', buildTaskId: ctx.taskId, error: 'claim lost' };
  }
  const aborted = ctx.controller.signal.aborted;
  const message = oneLine(redact(errorMessage(err)), 500);
  logError(ctx.scope, `${ctx.stage}: ${message}`);
  if (!ctx.claimHeld) return { status: aborted ? 'aborted' : 'error', buildTaskId: ctx.taskId, error: message };

  const release = aborted || (!ctx.droidStarted && !ctx.opts.failOnEarlyError);
  try {
    await say(
      ctx,
      'progress',
      aborted
        ? `${elf.name} put the order down: Head Elf was stopped during ${ctx.stage}`
        : `${elf.name} hit a problem during ${ctx.stage}: ${message}`,
      { stage: ctx.stage, error: message, action: release ? 'released' : 'failed' },
    );
  } catch (replyErr) {
    logError(ctx.scope, `could not post the error reply: ${errorMessage(replyErr)}`);
  }
  try {
    if (release) {
      await board.release(ctx.taskId, { as: elf.profile });
      log(ctx.scope, 'claim released; the task is ready again');
    } else {
      await board.fail(ctx.taskId, oneLine(`Build failed during ${ctx.stage}: ${message}`, 300), { as: elf.profile });
      log(ctx.scope, 'build task failed');
      await mirror(ctx, undefined, `Build failed during ${ctx.stage}: ${message}`);
    }
  } catch (boardErr) {
    logError(ctx.scope, `could not ${release ? 'release' : 'fail'} the task: ${errorMessage(boardErr)}`);
  }
  return { status: aborted ? 'aborted' : 'error', buildTaskId: ctx.taskId, error: message, prUrl: ctx.prUrl };
}

/** Turns one Board build task into a pushed branch, a pull request and (when Vercel delivers) a preview URL. */
export async function runBuildPipeline(deps: PipelineDeps, buildTaskId: string, opts: PipelineOptions = {}): Promise<PipelineOutcome> {
  const { config } = deps;
  const controller = new AbortController();
  const onAbort = () => controller.abort(opts.signal?.reason);
  if (opts.signal?.aborted) controller.abort(opts.signal.reason);
  opts.signal?.addEventListener('abort', onAbort, { once: true });

  const short = shortId(buildTaskId);
  const ctx: Ctx = {
    deps,
    opts,
    git: new Git(deps.exec, config.timeouts.gitMs),
    gh: new GitHub(deps.exec, config.repo, config.timeouts.ghMs),
    taskId: buildTaskId,
    toyId: buildTaskId,
    attempt: 1,
    branch: branchForTask(buildTaskId),
    worktree: path.join(config.worktreeRoot, short),
    scope: `[${short}]`,
    startedAt: Date.now(),
    controller,
    stage: 'start',
    claimHeld: false,
    claimLost: false,
    droidStarted: false,
  };
  let stopRenewal: (() => void) | undefined;
  try {
    await step(ctx, '1 read task', () => readTask(ctx));
    const labels = ctx.task?.labels ?? {};
    if (labels.toy) {
      ctx.toyId = labels.toy;
      ctx.branch = branchForTask(labels.toy);
      ctx.worktree = path.join(config.worktreeRoot, shortId(labels.toy));
    }
    const attempt = Number(labels.attempt);
    if (Number.isInteger(attempt) && attempt > 0) ctx.attempt = attempt;

    await step(ctx, '1 claim', () => claimTask(ctx));
    stopRenewal = startRenewal(ctx);
    await step(ctx, '2 pick-up reply', () =>
      sayBestEffort(ctx, 'progress', `${deps.elf.name} picked up the order`, {
        elf: deps.elf.name,
        profile: deps.elf.profile,
        modelId: deps.elf.droidModelId,
        branch: ctx.branch,
        attempt: ctx.attempt,
      }),
    );
    const bid = ctx.opts.bid;
    await mirror(
      ctx,
      'progress',
      `**${deps.elf.name}** picked this up (attempt ${ctx.attempt}, ${deps.elf.droidModelId})` +
        (bid ? ` for **${bid.gold} gold** at ${Math.round(bid.confidence * 100)}% confidence.` : '.') +
        (bid?.plan ? `\n\nPlan: ${bid.plan}` : ''),
    );
    await step(ctx, '3 worktree', () => prepareWorktree(ctx));
    await step(ctx, '4 pnpm install', () => installDeps(ctx));
    await step(ctx, '5 droid exec', () => runElf(ctx));
    await step(ctx, '6 summary reply', () =>
      sayBestEffort(ctx, 'progress', `${deps.elf.name}: ${ctx.summary}`, {
        sessionId: ctx.droid?.sessionId ?? null,
        usage: ctx.droid?.usage ?? null,
        resumed: ctx.resumed ?? false,
      }),
    );
    await step(ctx, '7 test and build', () => verify(ctx));

    const changed = await step(ctx, '8 check changes', () => hasWork(ctx));
    if (!changed) {
      const reason = `${deps.elf.name} finished but left no changes in the worktree`;
      await say(ctx, 'progress', reason, { stage: ctx.stage, testsPassed: ctx.tests?.passed ?? false });
      await deps.board.fail(ctx.taskId, reason, { as: deps.elf.profile });
      ctx.claimHeld = false;
      log(ctx.scope, `build task failed: ${reason}`);
      await mirror(ctx, undefined, `Build failed: ${reason}.`);
      return { status: 'failed', buildTaskId, error: reason };
    }

    await step(ctx, '9 commit and push', () => commitAndPush(ctx));
    await step(ctx, '10 pull request', () => openOrUpdatePr(ctx));
    await step(ctx, '11 preview URL', () => findPreview(ctx));
    await step(ctx, '12 announce preview', () => announcePreview(ctx));
    await step(ctx, '13 complete', async () => {
      try {
        await deps.board.complete(ctx.taskId, oneLine(`PR ${ctx.prUrl} | preview ${ctx.previewUrl ?? 'none found'}`, 300), {
          as: deps.elf.profile,
        });
      } catch (err) {
        // A retried complete whose first try landed reports task_finished; accept it when the task did complete.
        if (!isBoardError(err, 'task_finished')) throw err;
        const fresh = await deps.board.read(ctx.taskId);
        if (fresh.message.task?.state !== 'completed') throw err;
        log(ctx.scope, 'task was already completed');
      }
      ctx.claimHeld = false;
    });
    await mirror(
      ctx,
      'review',
      `**${deps.elf.name}'s build is up.** Krampus is playtesting it.\n\n` +
        [ctx.prUrl ? `- Pull request: ${ctx.prUrl}` : null, ctx.previewUrl ? `- Preview: ${ctx.previewUrl}` : '- No preview was found.']
          .filter(Boolean)
          .join('\n'),
    );
    log(ctx.scope, `toy done in ${Math.round((Date.now() - ctx.startedAt) / 1000)}s`);
    return { status: 'completed', buildTaskId, prUrl: ctx.prUrl, previewUrl: ctx.previewUrl ?? null };
  } catch (err) {
    stopRenewal?.();
    stopRenewal = undefined;
    return await handleError(ctx, err);
  } finally {
    stopRenewal?.();
    opts.signal?.removeEventListener('abort', onAbort);
  }
}
