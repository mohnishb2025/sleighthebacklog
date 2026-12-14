import { extractJson } from './board.ts';
import type { ExecFn } from './exec.ts';
import { isRecord } from './util.ts';

/** The URL of the first READY deployment in a `/v6/deployments` response whose commit is `sha`, or null. */
export function readyDeploymentFor(payload: unknown, sha: string): string | null {
  const list = isRecord(payload) && Array.isArray(payload.deployments) ? payload.deployments : [];
  for (const d of list) {
    if (!isRecord(d) || d.state !== 'READY' || typeof d.url !== 'string' || !d.url) continue;
    const commit = isRecord(d.meta) && typeof d.meta.githubCommitSha === 'string' ? d.meta.githubCommitSha : '';
    if (commit !== sha) continue;
    return d.url.startsWith('http') ? d.url : `https://${d.url}`;
  }
  return null;
}

/**
 * Asks Vercel's REST API (through `vercel api`) for the project's READY deployment of commit `sha`. GitHub's
 * Deployments list is the usual source, but Vercel does not always write to it, so this is the fallback.
 * `sha` must be the full 40-character commit id: the API matches it exactly.
 */
export async function findVercelDeployment(
  execFn: ExecFn,
  opts: { project: string; sha: string; team: string; timeoutMs: number; signal?: AbortSignal },
): Promise<string | null> {
  const query = new URLSearchParams({ app: opts.project, sha: opts.sha, limit: '5' });
  query.set(opts.team.startsWith('team_') ? 'teamId' : 'slug', opts.team);
  const res = await execFn('vercel', ['api', `/v6/deployments?${query.toString()}`], {
    timeoutMs: opts.timeoutMs,
    signal: opts.signal,
    env: { NO_COLOR: '1', FORCE_COLOR: '0' },
  });
  if (res.code !== 0) return null;
  return readyDeploymentFor(extractJson(res.stdout), opts.sha);
}
