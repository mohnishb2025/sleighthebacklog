import { describe, expect, it } from 'vitest';
import {
  Board,
  BoardError,
  extractJson,
  findMessage,
  isClaimedBy,
  parseBoardOutput,
  parseTaskList,
  parseThread,
  type BoardRunner,
} from '../board.ts';
import type { ExecResult } from '../exec.ts';

const CREATED = `{"task":{"id":"msg_3c058289-fc74-4552-aae4-803744efd379_1","channel":"workshop/nice-list","text":"SPIKE build: test task","thread":"thr_3c058289-fc74-4552-aae4-803744efd379","labels":{"board.task":"ready"},"by":{"actor":"vercel:user:abc","profile":null},"task":{"state":"ready","owner":"vercel:user:abc","needs":[],"epoch":0,"claim":null,"result":null}},"outcome":"created"}`;
const REPLY = `{"message":{"id":"msg_3c058289-fc74-4552-aae4-803744efd379_2","channel":"workshop/nice-list","text":"Tinsel bids 12 gold","re":"msg_3c058289-fc74-4552-aae4-803744efd379_1","thread":"thr_3c058289-fc74-4552-aae4-803744efd379","labels":{"kind":"bid"},"by":{"actor":"vercel:user:abc+elf-tinsel","profile":"elf-tinsel"}}}`;
const ERROR = `{"status":"error","reason":"task_finished","message":"This task is finished"}`;

function res(stdout: string, code = 0, stderr = ''): ExecResult {
  return { code, stdout, stderr, timedOut: false, aborted: false };
}

describe('Board JSON parsing', () => {
  it('parses a created task', () => {
    const msg = findMessage(parseBoardOutput(res(CREATED)));
    expect(msg).toMatchObject({
      id: 'msg_3c058289-fc74-4552-aae4-803744efd379_1',
      thread: 'thr_3c058289-fc74-4552-aae4-803744efd379',
      labels: { 'board.task': 'ready' },
      by: { profile: null },
      task: { state: 'ready', needs: [], epoch: 0, claim: null, result: null },
    });
  });

  it('parses a reply posted as a profile', () => {
    const msg = findMessage(parseBoardOutput(res(REPLY)));
    expect(msg?.re).toBe('msg_3c058289-fc74-4552-aae4-803744efd379_1');
    expect(msg?.by).toEqual({ actor: 'vercel:user:abc+elf-tinsel', profile: 'elf-tinsel' });
    expect(msg?.task).toBeNull();
  });

  it('accepts a bare message and a tasks list', () => {
    const bare = JSON.parse(CREATED).task;
    expect(findMessage(bare)?.id).toBe(bare.id);
    expect(findMessage({ tasks: [{ message: bare, replies: 0 }] })?.id).toBe(bare.id);
    expect(findMessage({ outcome: 'none' })).toBeNull();
  });

  it('parses a task list oldest first', () => {
    const root = JSON.parse(CREATED).task;
    const newer = { ...root, id: 'msg_b_1', createdAt: '2026-12-13T10:00:00Z' };
    const older = { ...root, id: 'msg_a_1', createdAt: '2026-12-13T09:00:00Z' };
    expect(parseTaskList({ tasks: [{ message: newer, replies: 0 }, { message: older, replies: 2 }], cursor: 'c' }).map((t) => t.id)).toEqual(['msg_a_1', 'msg_b_1']);
    expect(parseTaskList({ tasks: [] })).toEqual([]);
  });

  it('parses a thread', () => {
    const thread = parseThread({ message: JSON.parse(CREATED).task, replies: [JSON.parse(REPLY).message], cursor: 'x' });
    expect(thread.message.task?.state).toBe('ready');
    expect(thread.replies).toHaveLength(1);
  });

  it('maps status:error to a BoardError carrying the reason', () => {
    for (const out of [res(ERROR, 1), res('', 1, ERROR), res(ERROR, 0)]) {
      try {
        parseBoardOutput(out);
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(BoardError);
        expect((err as BoardError).reason).toBe('task_finished');
      }
    }
  });

  it.each(['already_a_task', 'task_claimed', 'claim_lost'])('keeps reason %s', (reason) => {
    expect(() => parseBoardOutput(res(`{"status":"error","reason":"${reason}"}`, 1))).toThrow(
      expect.objectContaining({ reason }),
    );
  });

  it('maps a failed run without JSON to cli_error, or a known reason from the text', () => {
    expect(() => parseBoardOutput(res('', 1, 'boom'))).toThrow(expect.objectContaining({ reason: 'cli_error' }));
    expect(() => parseBoardOutput(res('', 1, 'Error: not_logged_in'))).toThrow(expect.objectContaining({ reason: 'not_logged_in' }));
    expect(() => parseBoardOutput(res('hello', 0))).toThrow(expect.objectContaining({ reason: 'invalid_json' }));
  });

  it('finds JSON behind a hint line', () => {
    expect(extractJson(`<claude-code-hint v="1" />\n${CREATED}`)).toEqual(JSON.parse(CREATED));
  });

  it('detects a claim held by a profile', () => {
    const task = { state: 'claimed', owner: null, needs: [], epoch: 1, result: null, reason: null };
    expect(isClaimedBy({ ...task, claim: { by: 'vercel:user:abc+elf-sprocket' } }, 'elf-sprocket')).toBe(true);
    expect(isClaimedBy({ ...task, claim: { by: 'vercel:user:abc+elf-tinsel' } }, 'elf-sprocket')).toBe(false);
    expect(isClaimedBy({ ...task, state: 'ready', claim: null }, 'elf-sprocket')).toBe(false);
  });
});

describe('Board commands', () => {
  function fake(outputs: ExecResult[]) {
    const calls: string[][] = [];
    const runner: BoardRunner = async (args) => {
      calls.push(args);
      return outputs.shift() ?? res('{}');
    };
    return { board: new Board(runner, { lease: '15m' }), calls };
  }

  it('builds the CLI arguments', async () => {
    const { board, calls } = fake([res(CREATED), res(CREATED), res(REPLY), res(CREATED), res('{}'), res('{}'), res('{}'), res('{}')]);
    await board.createTask('workshop/nice-list', 'Toy: X', { kind: 'build', skill: 'ui' });
    await board.setNeeds('p1', ['b1']);
    await board.reply('b1', 'hi', { as: 'elf-sprocket', labels: { kind: 'progress', toy: 'b1' }, attach: ['a.gif'] });
    await board.claim('b1', { as: 'elf-sprocket' });
    await board.complete('b1', '-done', { as: 'elf-sprocket' });
    await board.fail('b1', 'no changes', { as: 'elf-sprocket' });
    await board.block('b1', 'needs a human');
    await board.renew('b1', { as: 'elf-sprocket' });
    expect(calls).toEqual([
      ['tasks', 'create', 'workshop/nice-list', 'Toy: X', '--label', 'kind=build', '--label', 'skill=ui', '--json'],
      ['tasks', 'needs', 'p1', 'b1', '--json'],
      ['reply', 'b1', 'hi', '--as', 'elf-sprocket', '--label', 'kind=progress', '--label', 'toy=b1', '--attach', 'a.gif', '--json'],
      ['tasks', 'claim', 'b1', '--as', 'elf-sprocket', '--lease', '15m', '--json'],
      ['tasks', 'complete', 'b1', '\u200b-done', '--as', 'elf-sprocket', '--json'],
      ['tasks', 'fail', 'b1', 'no changes', '--as', 'elf-sprocket', '--json'],
      ['tasks', 'block', 'b1', 'needs a human', '--json'],
      ['tasks', 'renew', 'b1', '--as', 'elf-sprocket', '--lease', '15m', '--json'],
    ]);
  });

  it('lists tasks by state and label', async () => {
    const root = JSON.parse(CREATED).task;
    const { board, calls } = fake([res(JSON.stringify({ tasks: [{ message: root, replies: 0 }] }))]);
    const tasks = await board.listTasks('workshop/nice-list', { state: 'ready', label: 'kind=build' });
    expect(tasks.map((t) => t.id)).toEqual([root.id]);
    expect(calls).toEqual([['tasks', 'workshop/nice-list', '--state', 'ready', '--label', 'kind=build', '--json']]);
  });

  it('claimReady returns the task, or null when nothing is ready', async () => {
    const { board, calls } = fake([res(CREATED), res('{"task":null}'), res('{"status":"error","reason":"no_ready_task"}', 1)]);
    expect((await board.claimReady('workshop/nice-list', { as: 'elf-sprocket', label: 'kind=build' }))?.id).toBe(
      'msg_3c058289-fc74-4552-aae4-803744efd379_1',
    );
    expect(await board.claimReady('workshop/nice-list', { as: 'elf-sprocket' })).toBeNull();
    expect(await board.claimReady('workshop/nice-list', { as: 'elf-sprocket' })).toBeNull();
    expect(calls[0]).toEqual(['tasks', 'claim', 'workshop/nice-list', '--ready', '--as', 'elf-sprocket', '--label', 'kind=build', '--lease', '15m', '--json']);
  });

  it('claimReady still throws real errors', async () => {
    const { board } = fake([res('{"status":"error","reason":"not_logged_in"}', 1)]);
    await expect(board.claimReady('workshop/nice-list', { as: 'elf-sprocket' })).rejects.toMatchObject({ reason: 'not_logged_in' });
  });
});
