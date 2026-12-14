import { describe, expect, it } from 'vitest';
import type { ExecFn } from '../exec.ts';
import { GitHub } from '../github.ts';
import { findVercelDeployment, readyDeploymentFor } from '../vercel.ts';

const SHA = '25e709a35c71d1ba981d7ac70d47f7b31108c91d';

// Shape of a real `GET /v6/deployments?app=sleigh-run&sha=...` response, trimmed.
const response = (deployments: unknown[]) => JSON.stringify({ deployments, pagination: { count: deployments.length } });
const dep = (url: string, state: string, sha = SHA) => ({ url, state, target: null, meta: { githubCommitSha: sha } });

describe('readyDeploymentFor', () => {
  it('returns the first READY deployment of the commit as an https URL', () => {
    const payload = JSON.parse(response([dep('sleigh-a.vercel.app', 'CANCELED'), dep('sleigh-b.vercel.app', 'READY')]));
    expect(readyDeploymentFor(payload, SHA)).toBe('https://sleigh-b.vercel.app');
  });

  it('ignores deployments that are not READY or belong to another commit', () => {
    const payload = JSON.parse(response([dep('sleigh-a.vercel.app', 'BUILDING'), dep('sleigh-c.vercel.app', 'READY', 'f'.repeat(40))]));
    expect(readyDeploymentFor(payload, SHA)).toBeNull();
  });

  it('returns null for anything that is not a deployments list', () => {
    expect(readyDeploymentFor({ error: 'nope' }, SHA)).toBeNull();
    expect(readyDeploymentFor(null, SHA)).toBeNull();
  });
});

function fakeExec(handler: (cmd: string, args: string[]) => { code: number; stdout: string }): { exec: ExecFn; calls: string[][] } {
  const calls: string[][] = [];
  const exec = (async (cmd: string, args: string[]) => {
    calls.push([cmd, ...args]);
    const r = handler(cmd, args);
    return { code: r.code, stdout: r.stdout, stderr: '', timedOut: false, aborted: false };
  }) as unknown as ExecFn;
  return { exec, calls };
}

describe('findVercelDeployment', () => {
  it('queries the REST API by project, exact commit and team slug', async () => {
    const { exec, calls } = fakeExec(() => ({ code: 0, stdout: response([dep('sleigh-b.vercel.app', 'READY')]) }));
    const url = await findVercelDeployment(exec, { project: 'sleigh-run', sha: SHA, team: 'my-team', timeoutMs: 1000 });
    expect(url).toBe('https://sleigh-b.vercel.app');
    expect(calls[0]?.slice(0, 2)).toEqual(['vercel', 'api']);
    const query = new URLSearchParams((calls[0]?.[2] ?? '').split('?')[1]);
    expect(Object.fromEntries(query)).toEqual({ app: 'sleigh-run', sha: SHA, limit: '5', slug: 'my-team' });
  });

  it('uses teamId for team ids', async () => {
    const { exec, calls } = fakeExec(() => ({ code: 0, stdout: response([]) }));
    await findVercelDeployment(exec, { project: 'p', sha: SHA, team: 'team_abc', timeoutMs: 1000 });
    expect(calls[0]?.[2]).toContain('teamId=team_abc');
  });

  it('returns null when the CLI fails', async () => {
    const { exec } = fakeExec(() => ({ code: 1, stdout: '' }));
    expect(await findVercelDeployment(exec, { project: 'p', sha: SHA, team: 't', timeoutMs: 1000 })).toBeNull();
  });
});

describe('GitHub.waitForPreviewUrl fallback', () => {
  it('uses the fallback when GitHub lists no deployments', async () => {
    const { exec } = fakeExec(() => ({ code: 0, stdout: '[]' }));
    const gh = new GitHub(exec, 'owner/repo', 1000);
    const url = await gh.waitForPreviewUrl(SHA, { intervalMs: 1, maxWaitMs: 50, fallback: async () => 'https://from-vercel.vercel.app' });
    expect(url).toBe('https://from-vercel.vercel.app');
  });

  it('still returns null when neither source has a preview', async () => {
    const { exec } = fakeExec(() => ({ code: 0, stdout: '[]' }));
    const gh = new GitHub(exec, 'owner/repo', 1000);
    expect(await gh.waitForPreviewUrl(SHA, { intervalMs: 1, maxWaitMs: 5, fallback: async () => null })).toBeNull();
  });
});
