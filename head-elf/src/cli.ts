import { parseArgs } from 'node:util';
import { Board, createBoardRunner } from './board.ts';
import { SEED_WISHES } from './catalog.ts';
import { ENV_VARS, loadConfig, type Config } from './config.ts';
import { loadElves, pickElf } from './elves.ts';
import { exec } from './exec.ts';
import { Git } from './git.ts';
import { GitHub } from './github.ts';
import { log, logError } from './log.ts';
import { runBuildPipeline } from './pipeline.ts';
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
                               Run the build pipeline for one task
  run [--interval 15] [--elf <name>]
                               Claim ready build tasks and build them until Ctrl-C
  cleanup                      Remove worktrees whose pull request was merged, or closed with the branch deleted
  help                         Show this help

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
  return () => process.off('SIGINT', handler);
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
  const elf = pickElf(loadElves(config.elvesFile), values.elf);
  const controller = new AbortController();
  const off = onCtrlC(controller);
  try {
    const outcome = await runBuildPipeline({ config, board: makeBoard(config), exec, elf }, taskId, {
      findings: readFindings(values.findings),
      signal: controller.signal,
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
  const elf = pickElf(loadElves(config.elvesFile), values.elf);
  const board = makeBoard(config);
  const controller = new AbortController();
  const off = onCtrlC(controller);
  const errorsByTask = new Map<string, number>();
  log('[head-elf]', `${elf.name} (${elf.profile}, ${elf.droidModelId}) is watching ${config.channel}`);
  try {
    while (!controller.signal.aborted) {
      let taskId: string | null = null;
      try {
        const claimed = await board.claimReady(config.channel, { as: elf.profile, label: 'kind=build', signal: controller.signal });
        taskId = claimed?.id ?? null;
      } catch (err) {
        if (controller.signal.aborted) break;
        logError('[head-elf]', `claim --ready failed: ${errorMessage(err)}`);
      }
      if (taskId) {
        log('[head-elf]', `claimed ${taskId}`);
        const previousErrors = errorsByTask.get(taskId) ?? 0;
        const outcome = await runBuildPipeline({ config, board, exec, elf }, taskId, {
          alreadyClaimed: true,
          signal: controller.signal,
          failOnEarlyError: previousErrors >= 1,
        });
        log('[head-elf]', `${taskId}: ${outcome.status}${outcome.error ? ` (${outcome.error})` : ''}`);
        if (outcome.status === 'error') errorsByTask.set(taskId, previousErrors + 1);
        if (outcome.status === 'completed') continue;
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
