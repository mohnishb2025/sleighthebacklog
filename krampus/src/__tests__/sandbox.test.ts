import { describe, expect, it } from 'vitest';
import { BASE_SANDBOX, PLAYWRIGHT_VERSION, SAMPLE_STATE_PLAYTEST, bundleHarness, previewNetworkPolicy, sandboxMode, transpilePlaytest } from '../sandbox.ts';

describe('sandboxMode', () => {
  it('follows KRAMPUS_SANDBOX when it is set', () => {
    expect(sandboxMode({ KRAMPUS_SANDBOX: 'on' })).toBe('on');
    expect(sandboxMode({ KRAMPUS_SANDBOX: 'OFF', VERCEL_OIDC_TOKEN: 'x' })).toBe('off');
  });

  it('turns on by itself only when Sandbox credentials exist', () => {
    expect(sandboxMode({})).toBe('off');
    expect(sandboxMode({ VERCEL_OIDC_TOKEN_FILE: '/run/oidc' })).toBe('on');
    expect(sandboxMode({ VERCEL_TOKEN: 't', VERCEL_ORG_ID: 'team_1', VERCEL_PROJECT_ID: 'prj_1' })).toBe('on');
    // A token alone does not say which project the sandboxes belong to.
    expect(sandboxMode({ VERCEL_TOKEN: 't' })).toBe('off');
  });
});

describe('previewNetworkPolicy', () => {
  it('allows only the preview host and vercel.com', () => {
    const policy = previewNetworkPolicy('https://sleigh-abc-team.vercel.app/?x=1');
    expect(Object.keys(policy.allow).sort()).toEqual(['*.vercel.com', 'sleigh-abc-team.vercel.app', 'vercel.com']);
    expect(policy.allow['sleigh-abc-team.vercel.app']).toEqual([]);
  });

  it('has the proxy add the bypass header, so the secret stays outside the VM', () => {
    const policy = previewNetworkPolicy('https://sleigh-abc-team.vercel.app', 's3cret');
    expect(policy.allow['sleigh-abc-team.vercel.app']).toEqual([{ transform: [{ headers: { 'x-vercel-protection-bypass': 's3cret' } }] }]);
  });
});

describe('base sandbox name', () => {
  it('changes with the Playwright version', () => {
    expect(BASE_SANDBOX).toBe(`krampus-chromium-${PLAYWRIGHT_VERSION.replace(/\./g, '-')}`);
    expect(BASE_SANDBOX).toMatch(/^krampus-chromium-\d+-\d+-\d+$/);
  });
});

describe('transpilePlaytest', () => {
  it('strips types and keeps the default export', async () => {
    const js = await transpilePlaytest('interface A { n: number }\nexport default async function p(page: any): Promise<A[]> { return []; }\n');
    expect(js).toContain('async function p(page)');
    expect(js).toMatch(/export (default|\{\s*p as default\s*\})/);
    expect(js).not.toContain('interface');
  });

  it('accepts the state-sample playtest', async () => {
    await expect(transpilePlaytest(SAMPLE_STATE_PLAYTEST)).resolves.toContain('__krampusSample');
  });
});

describe('bundleHarness', () => {
  it('bundles the runner into one ESM file with playwright left external', async () => {
    const js = await bundleHarness();
    expect(js).toMatch(/from ["']playwright["']/);
    expect(js).toContain('verdict.json');
    // gifenc is bundled in, so the base sandbox needs only playwright.
    expect(js).not.toMatch(/from ["']gifenc["']/);
  }, 30_000);
});
