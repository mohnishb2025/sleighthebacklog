import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BoardMessage } from '../../../head-elf/src/board.ts';
import { buildNotesMarkdown, prepareWorkspace } from '../author.ts';
import { awardOf, buildNotes, payoutDelta } from '../krampus.ts';

function msg(id: string, labels: Record<string, string>, text: string): BoardMessage {
  return { id, channel: null, text, thread: 't', re: 't', labels, by: { actor: null, profile: null }, task: null, createdAt: null };
}
const fence = (v: unknown) => `\`\`\`json\n${JSON.stringify(v)}\n\`\`\``;

describe('payoutDelta', () => {
  it('pays the bid on PASS and fines half of it, rounded up, on BROKEN', () => {
    expect(payoutDelta('PASS', 14)).toBe(14);
    expect(payoutDelta('BROKEN', 14)).toBe(-7);
    expect(payoutDelta('BROKEN', 15)).toBe(-8);
  });
});

describe('awardOf', () => {
  it('reads the latest award on the build thread', () => {
    const replies = [
      msg('a', { kind: 'award' }, `Tinsel wins\n\n${fence({ winner: 'Tinsel', profile: 'elf-tinsel', bid: { gold: 22 } })}`),
      msg('b', { kind: 'progress' }, 'Holly picked up the order'),
      msg('c', { kind: 'award' }, `Holly wins\n\n${fence({ winner: 'Holly', profile: 'elf-holly', bid: { gold: 14, confidence: 0.93 } })}`),
    ];
    expect(awardOf(replies)).toEqual({ elf: 'Holly', profile: 'elf-holly', gold: 14 });
  });

  it('is null without an auction or without a bid', () => {
    expect(awardOf([msg('a', { kind: 'progress' }, 'x')])).toBeNull();
    expect(awardOf([msg('a', { kind: 'award' }, `Holly gets it\n\n${fence({ winner: 'Holly', profile: 'elf-holly', bid: null, reason: 'baseline' })}`)])).toBeNull();
  });
});

describe('build notes for the playtest author', () => {
  it('keeps the first line of each progress reply', () => {
    const replies = [
      msg('a', { kind: 'progress' }, 'Tinsel picked up the order'),
      msg('b', { kind: 'bid' }, 'Tinsel bids 22 gold'),
      msg('c', { kind: 'progress' }, `Tinsel: Added fx.sled\n\n${fence({ sessionId: 's' })}`),
    ];
    expect(buildNotes(replies)).toEqual(['Tinsel picked up the order', 'Tinsel: Added fx.sled']);
  });

  it('writes build-notes.md and state-sample.json into the workspace only when known', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krampus-ws-'));
    const testing = path.join(dir, 'TESTING.src.md');
    fs.writeFileSync(testing, '# test api');
    const ws = path.join(dir, 'ws');
    const wish = { title: 'Sled', details: '', criteria: ['Sled moves smoothly'], skill: 'gameplay' as const };

    prepareWorkspace(ws, testing, wish, { notes: ['Tinsel: Added fx.sled'], stateSample: '{"fx":{"sled":{}}}' });
    expect(fs.readFileSync(path.join(ws, 'build-notes.md'), 'utf8')).toBe(buildNotesMarkdown(['Tinsel: Added fx.sled']));
    expect(fs.readFileSync(path.join(ws, 'state-sample.json'), 'utf8')).toBe('{"fx":{"sled":{}}}');

    prepareWorkspace(ws, testing, wish);
    expect(fs.existsSync(path.join(ws, 'build-notes.md'))).toBe(false);
    expect(fs.existsSync(path.join(ws, 'state-sample.json'))).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
