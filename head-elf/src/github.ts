import type { ExecFn } from './exec.ts';
import { extractJson } from './board.ts';
import { tail } from './log.ts';
import { isRecord, sleep } from './util.ts';

export interface GhDeployment {
  id: number;
  sha?: string;
  environment?: string;
  created_at?: string;
}

export interface GhDeploymentStatus {
  state?: string;
  environment_url?: string | null;
  target_url?: string | null;
  created_at?: string;
}

export function parseDeployments(payload: unknown): GhDeployment[] {
  if (!Array.isArray(payload)) return [];
  return payload
    .filter(isRecord)
    .filter((d) => typeof d.id === 'number')
    .map((d) => ({
      id: d.id as number,
      sha: typeof d.sha === 'string' ? d.sha : undefined,
      environment: typeof d.environment === 'string' ? d.environment : undefined,
      created_at: typeof d.created_at === 'string' ? d.created_at : undefined,
    }));
}

export function parseStatuses(payload: unknown): GhDeploymentStatus[] {
  return Array.isArray(payload) ? (payload.filter(isRecord) as GhDeploymentStatus[]) : [];
}

/** Preview deployments for the commit, newest first, the Vercel project's own environment first. */
export function previewCandidates(deployments: GhDeployment[], sha?: string, project?: string): GhDeployment[] {
  const wanted = project?.toLowerCase();
  return deployments
    .filter((d) => !sha || !d.sha || d.sha === sha)
    .filter((d) => !/production/i.test(d.environment ?? ''))
    .sort((a, b) => {
      const pa = wanted && (a.environment ?? '').toLowerCase().includes(wanted) ? 0 : 1;
      const pb = wanted && (b.environment ?? '').toLowerCase().includes(wanted) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return (b.created_at ?? '').localeCompare(a.created_at ?? '') || b.id - a.id;
    });
}

/** The `environment_url` of the first `success` status, scanning candidates in order. */
export function extractPreviewUrl(
  deployments: GhDeployment[],
  statusesById: Record<number, GhDeploymentStatus[]>,
  sha?: string,
  project?: string,
): string | null {
  for (const d of previewCandidates(deployments, sha, project)) {
    const success = (statusesById[d.id] ?? []).find(
      (s) => s.state === 'success' && typeof s.environment_url === 'string' && /^https?:\/\//.test(s.environment_url),
    );
    if (success?.environment_url) return success.environment_url;
  }
  return null;
}

export function parsePrUrl(text: string): string | null {
  const matches = text.match(/https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/pull\/\d+/g);
  return matches?.at(-1) ?? null;
}

export class GitHub {
  private readonly execFn: ExecFn;
  private readonly repo: string;
  private readonly timeoutMs: number;

  constructor(execFn: ExecFn, repo: string, timeoutMs: number) {
    this.execFn = execFn;
    this.repo = repo;
    this.timeoutMs = timeoutMs;
  }

  private async gh(args: string[], cwd?: string, signal?: AbortSignal): Promise<string> {
    const res = await this.execFn('gh', args, {
      cwd,
      signal,
      timeoutMs: this.timeoutMs,
      env: { GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0' },
    });
    if (res.code !== 0) {
      const why = res.timedOut ? 'timed out' : res.aborted ? 'was stopped' : `exited with code ${res.code}`;
      throw new Error(`gh ${args.slice(0, 2).join(' ')} ${why}: ${tail(res.stderr || res.stdout, 6, 600)}`);
    }
    return res.stdout;
  }

  async findOpenPr(branch: string): Promise<string | null> {
    const out = await this.gh(['pr', 'list', '--repo', this.repo, '--head', branch, '--state', 'open', '--json', 'url', '--limit', '1']);
    const list = extractJson(out);
    if (Array.isArray(list) && isRecord(list[0]) && typeof list[0].url === 'string') return list[0].url;
    return null;
  }

  async prStates(branch: string): Promise<string[]> {
    const out = await this.gh(['pr', 'list', '--repo', this.repo, '--head', branch, '--state', 'all', '--json', 'state', '--limit', '20']);
    const list = extractJson(out);
    return Array.isArray(list) ? list.filter(isRecord).map((p) => String(p.state ?? '')) : [];
  }

  async ensureToyLabel(): Promise<void> {
    await this.gh(['label', 'create', 'toy', '--repo', this.repo, '--force', '--color', 'F5B942', '--description', 'Built by a Night Workshop elf']);
  }

  async createPr(opts: { branch: string; base: string; title: string; bodyFile: string }): Promise<string> {
    const out = await this.gh([
      'pr', 'create', '--repo', this.repo, '--base', opts.base, '--head', opts.branch,
      '--title', opts.title, '--body-file', opts.bodyFile, '--label', 'toy',
    ]);
    const url = parsePrUrl(out);
    if (!url) throw new Error('gh pr create did not print a pull request URL');
    return url;
  }

  async commentPr(prUrl: string, bodyFile: string): Promise<void> {
    await this.gh(['pr', 'comment', prUrl, '--repo', this.repo, '--body-file', bodyFile]);
  }

  /** Polls GitHub deployments for the commit until a preview succeeds; null after `maxWaitMs`. */
  async waitForPreviewUrl(
    sha: string,
    opts: {
      intervalMs: number;
      maxWaitMs: number;
      project?: string;
      signal?: AbortSignal;
      onPoll?: (n: number) => void;
      /** Another way to find the preview (Vercel itself), tried on every poll where GitHub has none. */
      fallback?: () => Promise<string | null>;
    },
  ): Promise<string | null> {
    const deadline = Date.now() + opts.maxWaitMs;
    for (let poll = 1; ; poll++) {
      opts.onPoll?.(poll);
      try {
        const deployments = parseDeployments(extractJson(await this.gh(['api', `repos/${this.repo}/deployments?sha=${sha}`], undefined, opts.signal)));
        const statuses: Record<number, GhDeploymentStatus[]> = {};
        for (const d of previewCandidates(deployments, sha, opts.project)) {
          statuses[d.id] = parseStatuses(extractJson(await this.gh(['api', `repos/${this.repo}/deployments/${d.id}/statuses`], undefined, opts.signal)));
        }
        const url = extractPreviewUrl(deployments, statuses, sha, opts.project);
        if (url) return url;
      } catch (err) {
        if (opts.signal?.aborted) throw err;
      }
      if (opts.fallback) {
        try {
          const url = await opts.fallback();
          if (url) return url;
        } catch (err) {
          if (opts.signal?.aborted) throw err;
        }
      }
      if (Date.now() + opts.intervalMs > deadline) return null;
      await sleep(opts.intervalMs, opts.signal);
    }
  }
}
