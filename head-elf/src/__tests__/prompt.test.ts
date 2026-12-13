import { describe, expect, it } from 'vitest';
import { buildElfPrompt } from '../prompt.ts';
import type { Elf } from '../elves.ts';

const elf: Elf = { name: 'Sprocket', profile: 'elf-sprocket', droidModelId: 'claude-sonnet-5', tagline: 'Steady work, fair price.' };
const wish = { title: 'Snowfall', details: 'Gentle snow.', criteria: ['At least 150 particles', 'state().fx.snow.count >= 150'], skill: 'fx' as const };

describe('elf prompt', () => {
  const prompt = buildElfPrompt({ wish, elf, buildTaskId: 'msg_a_1', branch: 'toy/msg_a_1' });

  it('contains the wish and its criteria', () => {
    expect(prompt).toContain('You are Sprocket');
    expect(prompt).toContain('## Toy: Snowfall');
    expect(prompt).toContain('Gentle snow.');
    expect(prompt).toContain('1. At least 150 particles');
    expect(prompt).toContain('2. state().fx.snow.count >= 150');
    expect(prompt).toContain('toy/msg_a_1');
  });

  it('contains the elf rules', () => {
    expect(prompt).toContain('apps/sleigh-run/AGENTS.md');
    expect(prompt).toContain('src/__tests__/');
    expect(prompt).toContain('window.__game.state()');
    expect(prompt).toContain('60 fps');
    expect(prompt).toMatch(/no new dependencies/i);
    expect(prompt).toMatch(/Never run `git commit`, `git push` or any deploy/);
    expect(prompt).toContain('Summary:');
    expect(prompt).not.toContain("Krampus's findings");
  });

  it('adds Krampus findings on a retry', () => {
    const retry = buildElfPrompt({ wish, elf, buildTaskId: 'msg_a_1', branch: 'toy/msg_a_1', attempt: 2, findings: 'Snow never renders.' });
    expect(retry).toContain("## Krampus's findings from the last playtest");
    expect(retry).toContain('Snow never renders.');
    expect(retry).toContain('(attempt 2)');
  });
});
