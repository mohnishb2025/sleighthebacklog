import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface ExecOptions {
  cwd?: string;
  /** Merged over `process.env`; an `undefined` value removes the variable. */
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  input?: string;
  signal?: AbortSignal;
}

export interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
}

export type ExecFn = (command: string, args: readonly string[], options?: ExecOptions) => Promise<ExecResult>;

export interface ResolvedCommand {
  file: string;
  prefixArgs: string[];
  /** True only for a batch file we could not map to a Node script. */
  viaCmd: boolean;
}

const IS_WINDOWS = process.platform === 'win32';
const MAX_CAPTURE = 20 * 1024 * 1024;
const SHIM_TARGET = /"%~?dp0%?\\([^"%]+?\.[cm]?js)"\s+%\*/i;
const CMD_SAFE_ARG = /^[A-Za-z0-9_@+=:,./\\-]*$/;

/**
 * npm writes `.cmd` shims that run `node <script> %*`. Returns that script's absolute path so it can be
 * spawned with node directly, which keeps arguments out of cmd.exe's parser.
 */
export function parseCmdShim(content: string, shimDir: string): string | null {
  const m = SHIM_TARGET.exec(content);
  return m?.[1] ? path.join(shimDir, m[1]) : null;
}

const resolved = new Map<string, ResolvedCommand>();

function findOnPath(command: string, env: NodeJS.ProcessEnv): string | null {
  const hasExt = path.extname(command) !== '';
  const exts = hasExt ? [''] : ['.exe', '.com', '.cmd', '.bat'];
  const candidates = command.includes('/') || command.includes('\\') ? [path.dirname(command)] : (env.PATH ?? env.Path ?? '').split(path.delimiter);
  const base = command.includes('/') || command.includes('\\') ? path.basename(command) : command;
  for (const dir of candidates) {
    if (!dir) continue;
    for (const ext of exts) {
      const file = path.join(dir, base + ext);
      try {
        if (fs.statSync(file).isFile()) return file;
      } catch {
        // not here
      }
    }
  }
  return null;
}

export function resolveCommand(command: string, env: NodeJS.ProcessEnv = process.env): ResolvedCommand {
  if (!IS_WINDOWS) return { file: command, prefixArgs: [], viaCmd: false };
  const cached = resolved.get(command);
  if (cached) return cached;
  const found = findOnPath(command, env);
  let result: ResolvedCommand = { file: found ?? command, prefixArgs: [], viaCmd: false };
  if (found && /\.(cmd|bat)$/i.test(found)) {
    const script = parseCmdShim(fs.readFileSync(found, 'utf8'), path.dirname(found));
    result =
      script && fs.existsSync(script)
        ? { file: process.execPath, prefixArgs: [script], viaCmd: false }
        : { file: found, prefixArgs: [], viaCmd: true };
  }
  resolved.set(command, result);
  return result;
}

function killTree(pid: number | undefined, child: ReturnType<typeof spawn>): void {
  if (pid === undefined) return;
  if (IS_WINDOWS) {
    try {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      child.kill();
    }
    return;
  }
  child.kill('SIGTERM');
  setTimeout(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  }, 5000).unref();
}

/**
 * Runs a command with an argument array and never through a shell, so task text can be passed safely.
 * Resolves for every exit code; rejects only when the process cannot start.
 */
export const exec: ExecFn = (command, args, options = {}) => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const target = resolveCommand(command, env);
  let file = target.file;
  let argv = [...target.prefixArgs, ...args];
  let verbatim = false;
  if (target.viaCmd) {
    const unsafe = args.find((a) => !CMD_SAFE_ARG.test(a));
    if (unsafe !== undefined) {
      return Promise.reject(new Error(`Refusing to pass an argument with special characters through cmd.exe to ${command}`));
    }
    file = env.ComSpec ?? 'cmd.exe';
    argv = ['/d', '/s', '/c', `""${target.file}" ${args.map((a) => `"${a}"`).join(' ')}"`];
    verbatim = true;
  }

  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      resolve({ code: null, stdout: '', stderr: '', timedOut: false, aborted: true });
      return;
    }
    const child = spawn(file, argv, {
      cwd: options.cwd,
      env,
      stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true,
      windowsVerbatimArguments: verbatim,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (stdout.length < MAX_CAPTURE) stdout += chunk;
    });
    child.stderr?.on('data', (chunk: string) => {
      if (stderr.length < MAX_CAPTURE) stderr += chunk;
    });
    if (options.input !== undefined) {
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(options.input);
    }
    const timer =
      options.timeoutMs && options.timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            killTree(child.pid, child);
          }, options.timeoutMs)
        : undefined;
    const onAbort = () => {
      aborted = true;
      killTree(child.pid, child);
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    const done = () => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    };
    child.on('error', (err) => {
      done();
      reject(err);
    });
    child.on('close', (code) => {
      done();
      resolve({ code, stdout, stderr, timedOut, aborted });
    });
  });
};
