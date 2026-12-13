import { describe, expect, it } from 'vitest';
import { extractPreviewUrl, parseDeployments, parsePrUrl, parseStatuses } from '../github.ts';

const SHA = '9f1c2d3e4b5a69788796a5b4c3d2e1f0a9b8c7d6';

const deployments = parseDeployments([
  { id: 3, sha: SHA, environment: 'Production – sleigh-run', created_at: '2026-12-13T22:05:00Z' },
  { id: 2, sha: SHA, environment: 'Preview – sleigh-run', created_at: '2026-12-13T22:01:00Z' },
  { id: 1, sha: SHA, environment: 'Preview – other-app', created_at: '2026-12-13T22:02:00Z' },
  { bogus: true },
]);

describe('preview URL extraction', () => {
  it('uses environment_url from a success status of the project preview', () => {
    const statuses = {
      1: parseStatuses([{ state: 'success', environment_url: 'https://other-app-git-x.vercel.app' }]),
      2: parseStatuses([
        { state: 'success', environment_url: 'https://sleigh-run-git-toy-msg-abc-team.vercel.app', target_url: 'https://vercel.com/team/sleigh-run/xyz' },
        { state: 'pending', environment_url: null },
      ]),
      3: parseStatuses([{ state: 'success', environment_url: 'https://sleigh-run.vercel.app' }]),
    };
    expect(extractPreviewUrl(deployments, statuses, SHA, 'sleigh-run')).toBe('https://sleigh-run-git-toy-msg-abc-team.vercel.app');
  });

  it('returns null while deployments are pending or failed', () => {
    const statuses = {
      2: parseStatuses([{ state: 'pending', environment_url: null }]),
      1: parseStatuses([{ state: 'failure', environment_url: 'https://x.vercel.app' }]),
    };
    expect(extractPreviewUrl(deployments, statuses, SHA, 'sleigh-run')).toBeNull();
    expect(extractPreviewUrl([], {}, SHA)).toBeNull();
  });

  it('ignores deployments for other commits and non-array payloads', () => {
    const other = parseDeployments([{ id: 9, sha: 'deadbeef', environment: 'Preview' }]);
    expect(extractPreviewUrl(other, { 9: [{ state: 'success', environment_url: 'https://x.vercel.app' }] }, SHA)).toBeNull();
    expect(parseDeployments({ message: 'Not Found' })).toEqual([]);
  });
});

describe('pull request URL', () => {
  it('finds the URL gh prints', () => {
    expect(parsePrUrl('Creating pull request...\nhttps://github.com/mohnishb2025/sleighthebacklog/pull/7\n')).toBe(
      'https://github.com/mohnishb2025/sleighthebacklog/pull/7',
    );
    expect(parsePrUrl('nothing')).toBeNull();
  });
});
