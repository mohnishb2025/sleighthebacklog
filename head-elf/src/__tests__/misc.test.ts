import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_ROOT, loadConfig } from '../config.ts';
import { parseDroidOutput, summarizeDroidResult, droidArgs } from '../droid.ts';
import { loadElves, parseElves, pickElf } from '../elves.ts';
import { parseCmdShim } from '../exec.ts';
import { redact, tail } from '../log.ts';

describe('elves', () => {
  it('loads elves.json', () => {
    const elves = loadElves(path.join(PACKAGE_ROOT, 'elves.json'));
    expect(elves).toHaveLength(3);
    expect(elves[1]).toEqual({ name: 'Sprocket', profile: 'elf-sprocket', droidModelId: 'anthropic/claude-opus-5.5', tagline: 'Steady work, fair price.' });
    expect(pickElf(elves).name).toBe('Tinsel');
    expect(pickElf(elves, 'sprocket').profile).toBe('elf-sprocket');
    expect(pickElf(elves, 'elf-holly').name).toBe('Holly');
    expect(() => pickElf(elves, 'Rudolph')).toThrow(/No elf named/);
  });

  it('allows several elves and validates them', () => {
    const base = { name: 'Tinsel', profile: 'elf-tinsel', droidModelId: 'm', tagline: 't' };
    expect(parseElves({ elves: [base, { ...base, name: 'Holly', profile: 'elf-holly', gatewayModel: 'g', avatar: '/a.png' }] })).toHaveLength(2);
    expect(() => parseElves([base, base])).toThrow(/duplicate/);
    expect(() => parseElves([{ ...base, profile: 'Tinsel' }])).toThrow(/profile/);
    expect(() => parseElves([{ ...base, droidModelId: '' }])).toThrow(/droidModelId/);
    expect(() => parseElves([])).toThrow(/at least one/);
  });
});

describe('config', () => {
  it('has defaults and env overrides', () => {
    const def = loadConfig({});
    expect(def.repo).toBe('mohnishb2025/sleighthebacklog');
    expect(def.channel).toBe('workshop/nice-list');
    expect(def.worktreeRoot).toBe(path.join(path.dirname(def.repoRoot), 'night-workshop-wt'));
    expect(def.timeouts.droidMs).toBe(20 * 60_000);
    const over = loadConfig({ HEAD_ELF_CHANNEL: 'test/chan', HEAD_ELF_DROID_TIMEOUT_MS: '1000' });
    expect(over.channel).toBe('test/chan');
    expect(over.timeouts.droidMs).toBe(1000);
    expect(() => loadConfig({ HEAD_ELF_DROID_TIMEOUT_MS: 'soon' })).toThrow(/positive integer/);
  });
});

describe('droid output', () => {
  it('parses the exec JSON result', () => {
    const out = JSON.stringify({ type: 'result', is_error: false, result: 'Did things.\n\nSummary: Added double boost with tests.', session_id: 's1', usage: { input_tokens: 10 } });
    const parsed = parseDroidOutput(`some log line\n${out}\n`);
    expect(parsed).toMatchObject({ isError: false, sessionId: 's1', usage: { input_tokens: 10 } });
    expect(summarizeDroidResult(parsed?.result ?? '')).toBe('Added double boost with tests.');
    expect(summarizeDroidResult('First.\nLast line wins')).toBe('Last line wins');
    expect(summarizeDroidResult('**Summary:** Bold summary')).toBe('Bold summary');
    expect(parseDroidOutput('not json')).toBeNull();
    expect(parseDroidOutput('{"is_error":true,"result":"boom"}')?.isError).toBe(true);
  });

  it('builds the exec arguments', () => {
    expect(droidArgs({ cwd: 'C:/wt/a', modelId: 'claude-sonnet-5', promptFile: 'C:/p.md' })).toEqual([
      'exec', '--auto', 'medium', '--cwd', 'C:/wt/a', '-m', 'claude-sonnet-5', '-o', 'json', '-f', 'C:/p.md',
    ]);
  });
});

describe('windows shims and redaction', () => {
  it('finds the node script behind an npm .cmd shim', () => {
    const shim = 'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\vercel\\dist\\vc.js" %*\r\n';
    expect(parseCmdShim(shim, 'C:\\npm')).toBe(path.join('C:\\npm', 'node_modules\\vercel\\dist\\vc.js'));
    expect(parseCmdShim('@echo off\r\nsomething.exe %*', 'C:\\npm')).toBeNull();
  });

  it('redacts tokens and secret env values', () => {
    const text = 'token=abc123456789 ghp_abcdefghijklmnopqrstuvwxyz0123 and supersecretvalue';
    const out = redact(text, { MY_API_KEY: 'supersecretvalue' });
    expect(out).not.toContain('abc123456789');
    expect(out).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123');
    expect(out).not.toContain('supersecretvalue');
    expect(tail('a\nb\nc\n\u001b[31md\u001b[0m', 2)).toBe('c\nd');
  });
});
