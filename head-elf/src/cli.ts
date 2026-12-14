import { parseArgs } from 'node:util';
import { Board, createBoardRunner, isClaimedBy, type BoardMessage } from './board.ts';
import { SEED_WISHES } from './catalog.ts';
import { ENV_VARS, loadConfig, type Config } from './config.ts';
import { loadElves, pickElf, type Elf } from './elves.ts';
import { exec } from './exec.ts';
import { Git } from './git.ts';
import { GitHub } from './github.ts';
import { linearFromEnv } from './linear.ts';
import { intakeLinearWishes, WISH_LABEL } from './linear-intake.ts';
import { log, logError } from './log.ts';
import { awardHeadline, awardPayload, bidHeadline, runAuction } from './market.ts';
import { runBuildPipeline, type WinningBid } from './pipeline.ts';
import {
  SKILLS,
  buildTaskLabels,
  formatBuildTaskText,
  formatPlaytestTaskText,
  isSkill,
  playtestTaskLabels,
  validateWish,
  type Wish,
} from './toy.ts';
import { errorMessage, sleep } from './util.ts';
import path from 'node:path';
import fs from 'node:fs';

const HELP = `Head Elf: turns Board build tasks into pull requests with Vercel previews.

Usage: pnpm head-elf <command> [options]

Commands:
  seed                         Create the first 3 catalog cards (build + playtest pairs)
  wish --title <t> --skill <gameplay|ui|fx> --criteria <c> [--criteria <c> ...] [--details <d>] [--resume-from <buildTaskId>]
                               Create one build + playtest pair; --resume-from reuses that toy's
                               branch and pushes its earlier work without a new droid run
  once <buildTaskId> [--elf <name>] [--findings <text>]
                               Run the elf market for one task, then the build pipeline
                               with the winner; --elf skips bidding
  run [--interval 15] [--elf <name>]
                               Take the oldest ready build task, run the market, build it,
                               and repeat until Ctrl-C; --elf skips bidding
  market <buildTaskId>         Show the quotes and the award for a task; posts nothing
  cleanup                      Remove worktrees whose pull request was merged, or closed with the branch deleted
  help                         Show this help

MARKET=off is baseline mode: Holly gets every toy and no quotes are asked.

Settings can be overridden with these env vars (values are never printed):
${Object.values(ENV_VARS)
  .map((v) => `  ${v}`)
  .join('\n')}
`;

function makeBoard(config: Config): Board {
  return new Board(createBoardRunner(exec, config.boardScope), { timeoutMs: config.timeouts.boardMs, lease: config.claimLease });
}

async function createPair(
  board: Board,
  channel: string,
  wish: Wish,
  resumeFrom?: string,
): Promise<{ build: string; playtest: string; thread: string | null }> {
  const labels = resumeFrom ? { ...buildTaskLabels(wish.skill, 2, resumeFrom), resume: '1' } : buildTaskLabels(wish.skill);
  const build = await board.createTask(channel, formatBuildTaskText(wish), labels);
  const playtest = await board.createTask(channel, formatPlaytestTaskText(wish, build.id), playtestTaskLabels(build.id));
  await board.setNeeds(playtest.id, [build.id]);
  return { build: build.id, playtest: playtest.id, thread: build.thread };
}

async function cmdSeed(config: Config): Promise<number> {
  const board = makeBoard(config);
  for (const wish of SEED_WISHES) {
    const pair = await createPair(board, config.channel, wish);
    console.log(`${wish.title}: build ${pair.build}  playtest ${pair.playtest}  thread ${pair.thread ?? '?'}`);
  }
  return 0;
}

async function cmdWish(config: Config, argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      title: { type: 'string' },
      skill: { type: 'string' },
      criteria: { type: 'string', multiple: true },
      details: { type: 'string' },
      'resume-from': { type: 'string' },
      toy: { type: 'string' },
      attempt: { type: 'string' },
    },
    strict: true,
  });
  if (!isSkill(values.skill)) throw new Error(`--skill must be one of: ${SKILLS.join(', ')}`);
  const wish = validateWish({ title: values.title, skill: values.skill, criteria: values.criteria ?? [], details: values.details ?? '' });
  const resumeFrom = values['resume-from'];
  const taskId = /^msg_[0-9a-f-]+_\d+$/;
  if (resumeFrom !== undefined && !taskId.test(resumeFrom)) throw new Error('--resume-from must be a build task ID (msg_..._1)');
  if (values.toy !== undefined && !taskId.test(values.toy)) throw new Error('--toy must be a build task ID (msg_..._1)');
  const board = makeBoard(config);
  if (values.toy !== undefined) {
    // A new attempt on an existing toy: same branch and pull request, with a fresh droid run.
    const attempt = Number(values.attempt ?? '2');
    const build = await board.createTask(config.channel, formatBuildTaskText(wish), buildTaskLabels(wish.skill, attempt, values.toy));
    const playtest = await board.createTask(config.channel, formatPlaytestTaskText(wish, build.id), playtestTaskLabels(build.id, attempt));
    await board.setNeeds(playtest.id, [build.id]);
    console.log(`${wish.title} (attempt ${attempt} of toy ${values.toy}): build ${build.id}  playtest ${playtest.id}  thread ${build.thread ?? '?'}`);
    return 0;
  }
  const pair = await createPair(board, config.channel, wish, resumeFrom);
  console.log(`${wish.title}: build ${pair.build}  playtest ${pair.playtest}  thread ${pair.thread ?? '?'}`);
  return 0;
}

function readFindings(value: string | undefined): string | null {
  if (!value) return null;
  const file = path.resolve(value);
  return fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file, 'utf8') : value;
}

function onCtrlC(controller: AbortController): () => void {
  let pressed = false;
  const handler = () => {
    if (pressed) process.exit(130);
    pressed = true;
    log('[head-elf]', 'stopping; press Ctrl-C again to quit at once');
    controller.abort(new Error('Head Elf was stopped'));
  };
  process.on('SIGINT', handler);
  // Vercel Daemons stop instances with SIGTERM: treat it like the first Ctrl-C so the claim is released.
  process.on('SIGTERM', handler);
  return () => {
    process.off('SIGINT', handler);
    process.off('SIGTERM', handler);
  };
}

interface Assignment {
  elf: Elf;
  bid: WinningBid | null;
  market: 'on' | 'off';
}

/** Runs the auction for a task (posting bids and the award), or uses the named elf without bidding. */
async function assign(config: Config, board: Board, elves: Elf[], task: BoardMessage, elfName: string | undefined, signal?: AbortSignal): Promise<Assignment> {
  if (elfName) return { elf: pickElf(elves, elfName), bid: null, market: config.market };
  const holder = elves.find((e) => isClaimedBy(task.task, e.profile));
  if (holder) {
    log('[market]', `${task.id} is already claimed by ${holder.name}; no auction`);
    return { elf: holder, bid: null, market: config.market };
  }
  const { award } = await runAuction({ config, board, exec, elves }, task, { market: config.market, post: true, signal });
  const bid = award.bid ? { elf: award.winner.name, gold: award.bid.gold, confidence: award.bid.confidence, plan: award.bid.plan } : null;
  return { elf: award.winner, bid, market: award.market };
}

async function cmdOnce(config: Config, argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { elf: { type: 'string' }, findings: { type: 'string' } },
    allowPositionals: true,
    strict: true,
  });
  const taskId = positionals[0];
  if (!taskId) throw new Error('Usage: once <buildTaskId>');
  const elves = loadElves(config.elvesFile);
  if (values.elf) pickElf(elves, values.elf);
  const board = makeBoard(config);
  const controller = new AbortController();
  const off = onCtrlC(controller);
  try {
    const task = values.elf ? null : (await board.read(taskId)).message;
    const { elf, bid, market } = task
      ? await assign(config, board, elves, task, undefined, controller.signal)
      : { elf: pickElf(elves, values.elf), bid: null, market: config.market };
    const outcome = await runBuildPipeline({ config, board, exec, elf, linear: linearFromEnv() }, taskId, {
      findings: readFindings(values.findings),
      signal: controller.signal,
      bid,
      market,
    });
    console.log(JSON.stringify(outcome));
    return outcome.status === 'completed' ? 0 : 1;
  } finally {
    off();
  }
}

async function cmdRun(config: Config, argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { interval: { type: 'string', default: '15' }, elf: { type: 'string' } },
    strict: true,
  });
  const intervalSec = Number(values.interval);
  if (!Number.isFinite(intervalSec) || intervalSec < 1) throw new Error('--interval must be a number of seconds, at least 1');
  const elves = loadElves(config.elvesFile);
  if (values.elf) pickElf(elves, values.elf);
  const board = makeBoard(config);
  const controller = new AbortController();
  const off = onCtrlC(controller);
  const errorsByTask = new Map<string, number>();
  const assigned = new Map<string, Assignment>();
  log(
    '[head-elf]',
    `watching ${config.channel} with ${values.elf ? `${pickElf(elves, values.elf).name} only` : `market ${config.market} (${elves.map((e) => e.name).join(', ')})`}`,
  );
  let linear = linearFromEnv();
  if (linear) {
    // Also proves the key and team work every time Head Elf starts.
    const ok = await linear
      .team()
      .then((t) => {
        log('[head-elf]', `mirroring toys to Linear team ${t.name} (${t.key}); issues labeled "${WISH_LABEL}" become wishes`);
        return true;
      })
      .catch((err: unknown) => {
        logError('[head-elf]', `Linear mirror off: ${errorMessage(err)}`);
        return false;
      });
    if (ok) await linear.ensureLabel(WISH_LABEL).catch((err: unknown) => logError('[head-elf]', `could not create the "${WISH_LABEL}" label: ${errorMessage(err)}`));
    else linear = null;
  }
  // Linear wish intake: look about once a minute, file at most one issue per look and LINEAR_WISHES_PER_HOUR per hour.
  const intakePerHour = Number(process.env.LINEAR_WISHES_PER_HOUR ?? '6') || 6;
  const intakeTimes: number[] = [];
  let lastIntake = 0;
  const intake = async () => {
    const now = Date.now();
    if (!linear || now - lastIntake < 60_000) return;
    lastIntake = now;
    while (intakeTimes.length && now - (intakeTimes[0] as number) > 60 * 60_000) intakeTimes.shift();
    const filed = await intakeLinearWishes(
      {
        linear,
        board,
        channel: config.channel,
        exec,
        droidPath: config.droidPath,
        model: process.env.HEAD_ELF_WISH_MODEL?.trim() || 'claude-sonnet-5',
        workDir: path.join(config.worktreeRoot, '.intake'),
        log: (m) => log('[head-elf]', m),
        logError: (m) => logError('[head-elf]', m),
      },
      Math.min(1, intakePerHour - intakeTimes.length),
    );
    for (let i = 0; i < filed; i++) intakeTimes.push(now);
  };
  try {
    while (!controller.signal.aborted) {
      await intake();
      let task: BoardMessage | null = null;
      try {
        const ready = await board.listTasks(config.channel, { state: 'ready', label: 'kind=build' });
        task = ready[0] ?? null;
      } catch (err) {
        if (controller.signal.aborted) break;
        logError('[head-elf]', `listing ready build tasks failed: ${errorMessage(err)}`);
      }
      if (task) {
        const taskId = task.id;
        log('[head-elf]', `next ready build task ${taskId}`);
        let assignment = assigned.get(taskId);
        if (!assignment) {
          try {
            assignment = await assign(config, board, elves, task, values.elf, controller.signal);
            assigned.set(taskId, assignment);
          } catch (err) {
            if (controller.signal.aborted) break;
            logError('[head-elf]', `${taskId}: auction failed: ${errorMessage(err)}`);
          }
        }
        if (assignment) {
          const previousErrors = errorsByTask.get(taskId) ?? 0;
          const outcome = await runBuildPipeline({ config, board, exec, elf: assignment.elf, linear }, taskId, {
            signal: controller.signal,
            failOnEarlyError: previousErrors >= 1,
            bid: assignment.bid,
            market: assignment.market,
          });
          log('[head-elf]', `${taskId}: ${outcome.status}${outcome.error ? ` (${outcome.error})` : ''}`);
          if (outcome.status === 'error') errorsByTask.set(taskId, previousErrors + 1);
          if (outcome.status !== 'error' && outcome.status !== 'aborted') assigned.delete(taskId);
          if (outcome.status === 'completed') continue;
        }
      }
      try {
        await sleep(intervalSec * 1000, controller.signal);
      } catch {
        break;
      }
    }
  } finally {
    off();
  }
  log('[head-elf]', 'stopped');
  return 0;
}

async function cmdMarket(config: Config, argv: string[]): Promise<number> {
  const { positionals } = parseArgs({ args: argv, options: {}, allowPositionals: true, strict: true });
  const taskId = positionals[0];
  if (!taskId) throw new Error('Usage: market <buildTaskId>');
  const elves = loadElves(config.elvesFile);
  const board = makeBoard(config);
  const task = (await board.read(taskId)).message;
  const { award, quotes, repFallback } = await runAuction({ config, board, exec, elves }, task, { market: config.market, post: false });
  for (const q of quotes) {
    console.log(q.bid ? `${bidHeadline(q.elf, q.bid)}: ${q.bid.plan} | risk: ${q.bid.risk}` : `${q.elf.name} does not bid: ${q.error ?? 'no quote'}`);
  }
  console.log(awardHeadline(award));
  console.log(
    JSON.stringify({
      ...awardPayload(award),
      repFallback,
      quotes: quotes.map((q) => ({ elf: q.elf.name, bid: q.bid, error: q.error ?? null, durationMs: q.durationMs })),
    }),
  );
  return 0;
}
async function cmdCleanup(config: Config): Promise<number> {
  const git = new Git(exec, config.timeouts.gitMs);
  const gh = new GitHub(exec, config.repo, config.timeouts.ghMs);
  await git.fetch(config.repoRoot, config.remote);
  await git.ok(config.repoRoot, ['worktree', 'prune']);
  const root = path.resolve(config.worktreeRoot).toLowerCase();
  const worktrees = (await git.listWorktrees(config.repoRoot)).filter(
    (w) => w.branch?.startsWith('toy/') && path.resolve(w.path).toLowerCase().startsWith(root + path.sep),
  );
  let removed = 0;
  for (const wt of worktrees) {
    const branch = wt.branch as string;
    const states = await gh.prStates(branch);
    const merged = states.includes('MERGED');
    const remoteGone = !(await git.refExists(config.repoRoot, `refs/remotes/${config.remote}/${branch}`));
    const closedAndDeleted = states.includes('CLOSED') && remoteGone;
    if (!merged && !closedAndDeleted) {
      console.log(`keep   ${wt.path} (${branch}): ${states.length ? states.join(',') : 'no pull request'}`);
      continue;
    }
    const res = await git.run(config.repoRoot, ['worktree', 'remove', wt.path]);
    if (res.code !== 0) {
      console.log(`skip   ${wt.path} (${branch}): has local changes or is locked`);
      continue;
    }
    if (merged) await git.run(config.repoRoot, ['branch', '-D', branch]);
    console.log(`remove ${wt.path} (${branch}): ${merged ? 'merged' : 'closed, branch deleted'}`);
    removed++;
  }
  console.log(`${removed} worktree(s) removed`);
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help' || command === '-h' || rest.includes('--help') || rest.includes('-h')) {
    console.log(HELP);
    return 0;
  }
  const config = loadConfig();
  switch (command) {
    case 'seed':
      return cmdSeed(config);
    case 'wish':
      return cmdWish(config, rest);
    case 'once':
      return cmdOnce(config, rest);
    case 'run':
      return cmdRun(config, rest);
    case 'market':
      return cmdMarket(config, rest);
    case 'cleanup':
      return cmdCleanup(config);
    default:
      console.error(`Unknown command: ${command}\n`);
      console.log(HELP);
      return 2;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    logError('[head-elf]', errorMessage(err));
    process.exitCode = 1;
  },
);
