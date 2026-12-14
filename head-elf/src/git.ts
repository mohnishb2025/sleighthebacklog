import fs from 'node:fs';
import path from 'node:path';
import type { ExecFn, ExecOptions, ExecResult } from './exec.ts';
import { tail } from './log.ts';

export class GitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GitError';
  }
}

/** Makes one ref-name segment that `git check-ref-format` accepts. */
export function sanitizeRefSegment(raw: string): string {
  let out = raw
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/-{2,}/g, '-')
    .replace(/^[.-]+/, '')
    .replace(/[.-]+$/, '');
  if (out.toLowerCase().endsWith('.lock')) out = `${out.slice(0, -5)}-lock`;
  out = out.slice(0, 100).replace(/[.-]+$/, '');
  return out || 'task';
}

export function branchForTask(taskId: string): string {
  return `toy/${sanitizeRefSegment(taskId)}`;
}

/** Short, path-safe ID: `msg_3c058289-...-803744efd379_1` becomes `3c058289-1`. */
export function shortId(taskId: string): string {
  const m = /^(?:msg_)?([0-9a-f]{8})[0-9a-f-]*?(?:_(\d+))?$/i.exec(taskId);
  if (m?.[1]) return m[2] ? `${m[1].toLowerCase()}-${m[2]}` : m[1].toLowerCase();
  return sanitizeRefSegment(taskId).slice(0, 40);
}

export class Git {
  private readonly execFn: ExecFn;
  private readonly timeoutMs: number;

  constructor(execFn: ExecFn, timeoutMs: number) {
    this.execFn = execFn;
    this.timeoutMs = timeoutMs;
  }

  run(cwd: string, args: string[], opts: ExecOptions = {}): Promise<ExecResult> {
    return this.execFn('git', ['-C', cwd, ...args], {
      timeoutMs: this.timeoutMs,
      ...opts,
      env: { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...opts.env },
    });
  }

  async ok(cwd: string, args: string[], opts: ExecOptions = {}): Promise<string> {
    const res = await this.run(cwd, args, opts);
    if (res.code !== 0) {
      const why = res.timedOut ? 'timed out' : `exited with code ${res.code}`;
      throw new GitError(`git ${args.filter((a) => !a.startsWith('credential.helper')).slice(0, 3).join(' ')} ${why}: ${tail(res.stderr || res.stdout, 6, 600)}`);
    }
    return res.stdout.trim();
  }

  async refExists(cwd: string, ref: string): Promise<boolean> {
    const res = await this.run(cwd, ['show-ref', '--verify', '--quiet', ref]);
    return res.code === 0;
  }

  async fetch(repoRoot: string, remote: string): Promise<void> {
    await this.ok(repoRoot, ['fetch', remote, '--prune']);
  }

  /** Creates the worktree on `branch`, or reuses it when the folder already exists. */
  async ensureWorktree(opts: {
    repoRoot: string;
    worktreePath: string;
    branch: string;
    remote: string;
    baseBranch: string;
  }): Promise<'created' | 'reused'> {
    const { repoRoot, worktreePath, branch, remote, baseBranch } = opts;
    if (fs.existsSync(worktreePath)) {
      const top = await this.ok(worktreePath, ['rev-parse', '--show-toplevel']).catch(() => '');
      if (!top || path.resolve(top).toLowerCase() !== path.resolve(worktreePath).toLowerCase()) {
        throw new GitError(`${worktreePath} exists but is not a git worktree`);
      }
      const current = await this.ok(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD']);
      if (current !== branch) await this.ok(worktreePath, ['checkout', branch]);
      return 'reused';
    }
    fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
    await this.ok(repoRoot, ['worktree', 'prune']);
    if (await this.refExists(repoRoot, `refs/heads/${branch}`)) {
      await this.ok(repoRoot, ['worktree', 'add', worktreePath, branch]);
    } else if (await this.refExists(repoRoot, `refs/remotes/${remote}/${branch}`)) {
      await this.ok(repoRoot, ['worktree', 'add', '--track', '-b', branch, worktreePath, `${remote}/${branch}`]);
    } else {
      await this.ok(repoRoot, ['worktree', 'add', '--no-track', '-b', branch, worktreePath, `${remote}/${baseBranch}`]);
    }
    return 'created';
  }

  /** A folder inside the worktree's own git dir: never part of the working tree, so never committed. */
  async scratchDir(worktreePath: string): Promise<string> {
    const gitDir = await this.ok(worktreePath, ['rev-parse', '--absolute-git-dir']);
    const dir = path.join(path.resolve(gitDir), 'head-elf');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  headSha(cwd: string): Promise<string> {
    return this.ok(cwd, ['rev-parse', 'HEAD']);
  }

  async isDirty(cwd: string): Promise<boolean> {
    return (await this.ok(cwd, ['status', '--porcelain'])).length > 0;
  }

  async commitAll(cwd: string, message: string): Promise<void> {
    await this.ok(cwd, ['add', '-A']);
    await this.ok(cwd, ['commit', '-m', message]);
  }

  /** Pushes with the gh login as the credential helper for this one command, leaving git config untouched. */
  async push(cwd: string, remote: string, branch: string): Promise<void> {
    await this.ok(cwd, ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'push', '-u', remote, branch]);
  }

  /**
   * Merges `ref` (normally origin/main) into the current branch. A clean merge commits at once; a conflicted one is
   * left in progress with conflict markers in the files, which are returned so the elf can resolve them.
   */
  async mergeLatest(cwd: string, ref: string): Promise<{ conflicts: string[] }> {
    const res = await this.run(cwd, ['merge', '--no-edit', ref]);
    if (res.code === 0) return { conflicts: [] };
    const conflicts = (await this.ok(cwd, ['diff', '--name-only', '--diff-filter=U'])).split('\n').map((f) => f.trim()).filter(Boolean);
    if (conflicts.length === 0) {
      throw new GitError(`git merge ${ref} ${res.timedOut ? 'timed out' : `exited with code ${res.code}`}: ${tail(res.stderr || res.stdout, 6, 600)}`);
    }
    return { conflicts };
  }

  /** Files that still contain git conflict markers. */
  async filesWithConflictMarkers(cwd: string, files: string[]): Promise<string[]> {
    return files.filter((f) => {
      const full = path.join(cwd, f);
      if (!fs.existsSync(full)) return false;
      return /^(<{7}|>{7})( |$)/m.test(fs.readFileSync(full, 'utf8'));
    });
  }

  async diffStat(cwd: string, base: string): Promise<string> {
    return this.ok(cwd, ['diff', '--shortstat', `${base}...HEAD`]);
  }

  async listWorktrees(repoRoot: string): Promise<{ path: string; branch: string | null; prunable: boolean }[]> {
    const out = await this.ok(repoRoot, ['worktree', 'list', '--porcelain']);
    return parseWorktreeList(out);
  }
}

export function parseWorktreeList(porcelain: string): { path: string; branch: string | null; prunable: boolean }[] {
  const entries: { path: string; branch: string | null; prunable: boolean }[] = [];
  for (const block of porcelain.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/);
    const wt = lines.find((l) => l.startsWith('worktree '));
    if (!wt) continue;
    const branchLine = lines.find((l) => l.startsWith('branch '));
    entries.push({
      path: wt.slice('worktree '.length),
      branch: branchLine ? branchLine.slice('branch '.length).replace(/^refs\/heads\//, '') : null,
      prunable: lines.some((l) => l.startsWith('prunable')),
    });
  }
  return entries;
}
