import { describe, expect, it } from 'vitest';
import {
  WishError,
  buildTaskLabels,
  formatBuildTaskText,
  formatPlaytestTaskText,
  formatReply,
  parseReply,
  parseWish,
  playtestTaskLabels,
  replyLabels,
  type Wish,
} from '../toy.ts';
import { SEED_WISHES } from '../catalog.ts';

const wish: Wish = {
  title: 'Pause menu',
  details: 'Esc pauses the run.\nShow a small menu.',
  criteria: ['Esc pauses within 1 frame; `state().paused` is true', 'An overlay with Resume and Restart is visible'],
  skill: 'ui',
};

describe('build task text', () => {
  it('starts with the toy line, lists criteria and round-trips the wish', () => {
    const text = formatBuildTaskText(wish);
    const lines = text.split('\n');
    expect(lines[0]).toBe('Toy: Pause menu');
    expect(text).toContain('Acceptance criteria:\n- Esc pauses within 1 frame');
    expect(text).toMatch(/```json\n[\s\S]+\n```$/);
    expect(parseWish(text)).toEqual(wish);
  });

  it('round-trips every seed card', () => {
    for (const w of SEED_WISHES) expect(parseWish(formatBuildTaskText(w))).toEqual(w);
  });

  it('reads the wish from a playtest task too', () => {
    const text = formatPlaytestTaskText(wish, 'msg_abc_1');
    expect(text.split('\n')[0]).toBe('Playtest: Pause menu');
    expect(parseWish(text)).toEqual(wish);
  });

  it('uses the last json block even when details contain code fences', () => {
    const tricky: Wish = { ...wish, details: 'Example:\n```json\n{"not":"the wish"}\n```' };
    expect(parseWish(formatBuildTaskText(tricky))).toEqual(tricky);
  });

  it('rejects text without a wish and invalid wishes', () => {
    expect(() => parseWish('Toy: nothing here')).toThrow(WishError);
    expect(() => formatBuildTaskText({ ...wish, criteria: [] })).toThrow(/1 to 3/);
    expect(() => formatBuildTaskText({ ...wish, criteria: ['a', 'b', 'c', 'd'] })).toThrow(/1 to 3/);
    expect(() => formatBuildTaskText({ ...wish, skill: 'audio' as Wish['skill'] })).toThrow(/Skill/);
    expect(() => formatBuildTaskText({ ...wish, title: '  ' })).toThrow(/title/);
  });

  it('flattens a multi-line title into one line', () => {
    expect(formatBuildTaskText({ ...wish, title: 'Pause\nmenu' }).split('\n')[0]).toBe('Toy: Pause menu');
  });
});

describe('labels', () => {
  it('builds task and reply labels', () => {
    expect(buildTaskLabels('fx')).toEqual({ kind: 'build', skill: 'fx', attempt: '1' });
    expect(buildTaskLabels('ui', 2, 'msg_orig_1')).toEqual({ kind: 'build', skill: 'ui', attempt: '2', toy: 'msg_orig_1' });
    expect(playtestTaskLabels('msg_b_1')).toEqual({ kind: 'playtest', toy: 'msg_b_1', attempt: '1' });
    expect(replyLabels('preview', 'msg_b_1')).toEqual({ kind: 'preview', toy: 'msg_b_1' });
  });
});

describe('replies', () => {
  it('puts a human first line above a json payload', () => {
    const text = formatReply('Sprocket picked up\nthe order', { elf: 'Sprocket' });
    expect(text.split('\n')[0]).toBe('Sprocket picked up the order');
    expect(parseReply(text)).toEqual({ headline: 'Sprocket picked up the order', payload: { elf: 'Sprocket' } });
    expect(formatReply('just text')).toBe('just text');
  });
});
