import { describe, expect, it } from 'vitest';
import { branchForTask, parseWorktreeList, sanitizeRefSegment, shortId } from '../git.ts';

const VALID_REF = /^(?!.*\.\.)(?!.*\/\.)(?!.*@\{)(?!.*\.lock(?:\/|$))[^\x00-\x20~^:?*[\\\x7f]+$/;

describe('branch names', () => {
  it('keeps a Board task ID as is', () => {
    expect(branchForTask('msg_3c058289-fc74-4552-aae4-803744efd379_1')).toBe('toy/msg_3c058289-fc74-4552-aae4-803744efd379_1');
  });

  it.each([
    ['a b~c^d:e?f*g[h]\\i', 'a-b-c-d-e-f-g-h-i'],
    ['..hidden..name..', 'hidden.name'],
    ['-dash-', 'dash'],
    ['thing.lock', 'thing-lock'],
    ['weird@{1}', 'weird-1'],
    ['', 'task'],
    ['////', 'task'],
  ])('sanitizes %j', (input, expected) => {
    expect(sanitizeRefSegment(input)).toBe(expected);
    expect(`toy/${sanitizeRefSegment(input)}`).toMatch(VALID_REF);
  });

  it('caps the length', () => {
    expect(sanitizeRefSegment('x'.repeat(300))).toHaveLength(100);
  });
});

describe('short IDs', () => {
  it('shortens Board message IDs', () => {
    expect(shortId('msg_3c058289-fc74-4552-aae4-803744efd379_1')).toBe('3c058289-1');
    expect(shortId('msg_14e57415-f6a3-4786-a019-bf4e0fe0dcda')).toBe('14e57415');
    expect(shortId('weird id/with:stuff')).toBe('weird-id-with-stuff');
  });
});

describe('worktree list', () => {
  it('parses porcelain output', () => {
    const out = 'worktree C:/repo\nHEAD abc\nbranch refs/heads/main\n\nworktree C:/wt/3c058289-1\nHEAD def\nbranch refs/heads/toy/msg_x_1\n\nworktree C:/wt/gone\nHEAD 123\ndetached\nprunable gitdir file points to non-existent location\n';
    expect(parseWorktreeList(out)).toEqual([
      { path: 'C:/repo', branch: 'main', prunable: false },
      { path: 'C:/wt/3c058289-1', branch: 'toy/msg_x_1', prunable: false },
      { path: 'C:/wt/gone', branch: null, prunable: true },
    ]);
  });
});
