import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_REPO_ROOT = path.resolve(PACKAGE_ROOT, '..');

export interface Timeouts {
  droidMs: number;
  installMs: number;
  testMs: number;
  buildMs: number;
  gitMs: number;
  ghMs: number;
  boardMs: number;
  previewPollIntervalMs: number;
  previewMaxWaitMs: number;
  claimRenewMs: number;
}

export interface Config {
  /** GitHub `owner/name`. */
  repo: string;
  baseBranch: string;
  remote: string;
  channel: string;
  vercelProject: string;
  vercelTeam: string;
  /** Passed as `--scope` to `vercel board` calls only when set. */
  boardScope: string | null;
  repoRoot: string;
  worktreeRoot: string;
  droidPath: string;
  elvesFile: string;
  /** Lease requested on claim and renew, e.g. `15m`. */
  claimLease: string;
  /** `MARKET=off` gives every toy to Holly without quotes (baseline mode). */
  market: 'on' | 'off';
  timeouts: Timeouts;
}

/** Env var names that override each setting. Values are never printed. */
export const ENV_VARS = {
  repo: 'HEAD_ELF_REPO',
  baseBranch: 'HEAD_ELF_BASE_BRANCH',
  remote: 'HEAD_ELF_REMOTE',
  channel: 'HEAD_ELF_CHANNEL',
  vercelProject: 'HEAD_ELF_VERCEL_PROJECT',
  vercelTeam: 'HEAD_ELF_VERCEL_TEAM',
  boardScope: 'HEAD_ELF_BOARD_SCOPE',
  repoRoot: 'HEAD_ELF_REPO_ROOT',
  worktreeRoot: 'HEAD_ELF_WORKTREE_ROOT',
  droidPath: 'HEAD_ELF_DROID_PATH',
  elvesFile: 'HEAD_ELF_ELVES_FILE',
  claimLease: 'HEAD_ELF_CLAIM_LEASE',
  market: 'MARKET',
  droidMs: 'HEAD_ELF_DROID_TIMEOUT_MS',
  installMs: 'HEAD_ELF_INSTALL_TIMEOUT_MS',
  testMs: 'HEAD_ELF_TEST_TIMEOUT_MS',
  buildMs: 'HEAD_ELF_BUILD_TIMEOUT_MS',
  gitMs: 'HEAD_ELF_GIT_TIMEOUT_MS',
  ghMs: 'HEAD_ELF_GH_TIMEOUT_MS',
  boardMs: 'HEAD_ELF_BOARD_TIMEOUT_MS',
  previewPollIntervalMs: 'HEAD_ELF_PREVIEW_POLL_MS',
  previewMaxWaitMs: 'HEAD_ELF_PREVIEW_MAX_WAIT_MS',
  claimRenewMs: 'HEAD_ELF_CLAIM_RENEW_MS',
} as const;

function text(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const value = env[name]?.trim();
  return value ? value : fallback;
}

function int(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer`);
  return n;
}

function defaultDroidPath(): string {
  return path.join(os.homedir(), 'bin', process.platform === 'win32' ? 'droid.exe' : 'droid');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const repoRoot = path.resolve(text(env, ENV_VARS.repoRoot, DEFAULT_REPO_ROOT));
  return {
    repo: text(env, ENV_VARS.repo, 'mohnishb2025/sleighthebacklog'),
    baseBranch: text(env, ENV_VARS.baseBranch, 'main'),
    remote: text(env, ENV_VARS.remote, 'origin'),
    channel: text(env, ENV_VARS.channel, 'workshop/nice-list'),
    vercelProject: text(env, ENV_VARS.vercelProject, 'sleigh-run'),
    vercelTeam: text(env, ENV_VARS.vercelTeam, 'mohnishs-projects-98a26d2d'),
    boardScope: env[ENV_VARS.boardScope]?.trim() || null,
    repoRoot,
    worktreeRoot: path.resolve(
      text(env, ENV_VARS.worktreeRoot, path.join(path.dirname(repoRoot), 'night-workshop-wt')),
    ),
    droidPath: text(env, ENV_VARS.droidPath, defaultDroidPath()),
    elvesFile: path.resolve(text(env, ENV_VARS.elvesFile, path.join(PACKAGE_ROOT, 'elves.json'))),
    claimLease: text(env, ENV_VARS.claimLease, '15m'),
    market: text(env, ENV_VARS.market, 'on').toLowerCase() === 'off' ? 'off' : 'on',
    timeouts: {
      droidMs: int(env, ENV_VARS.droidMs, 20 * 60_000),
      installMs: int(env, ENV_VARS.installMs, 10 * 60_000),
      testMs: int(env, ENV_VARS.testMs, 10 * 60_000),
      buildMs: int(env, ENV_VARS.buildMs, 10 * 60_000),
      gitMs: int(env, ENV_VARS.gitMs, 90_000),
      ghMs: int(env, ENV_VARS.ghMs, 2 * 60_000),
      boardMs: int(env, ENV_VARS.boardMs, 45_000),
      previewPollIntervalMs: int(env, ENV_VARS.previewPollIntervalMs, 10_000),
      previewMaxWaitMs: int(env, ENV_VARS.previewMaxWaitMs, 8 * 60_000),
      claimRenewMs: int(env, ENV_VARS.claimRenewMs, 5 * 60_000),
    },
  };
}
