import { describe, expect, it } from 'vitest';
import { factoryCredits, parseDroidOutput } from '../droid.ts';

describe('factory credits', () => {
  it('reads usage.factory_credits plus subagent usage from droid exec -o json', () => {
    const out = JSON.stringify({
      type: 'result',
      is_error: false,
      result: 'OK',
      session_id: 's1',
      usage: { input_tokens: 2, output_tokens: 4, factory_credits: 10_444 },
      child_usage: { factory_credits: 556 },
    });
    expect(parseDroidOutput(out)?.credits).toBe(11_000);
  });

  it('is null when droid reports no credits (for example gateway models)', () => {
    expect(factoryCredits({ input_tokens: 5 })).toBeNull();
    expect(parseDroidOutput(JSON.stringify({ is_error: false, result: 'x', usage: null }))?.credits).toBeNull();
  });
});
