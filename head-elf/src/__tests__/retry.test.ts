import { describe, expect, it } from 'vitest';
import { Board, BoardError, isTransientBoardError, type BoardRunner } from '../board.ts';
import type { ExecResult } from '../exec.ts';

const ok = (stdout: string): ExecResult => ({ code: 0, stdout, stderr: '', timedOut: false, aborted: false });
const timedOut: ExecResult = { code: null, stdout: '', stderr: '', timedOut: true, aborted: false };
const taskJson = JSON.stringify({ task: { id: 'msg_abc_1', channel: 'c', text: 't', labels: {}, task: { state: 'ready' } } });
const finishedJson = JSON.stringify({ status: 'error', reason: 'task_finished', message: "It's finished." });

function scripted(results: ExecResult[]): { runner: BoardRunner; calls: () => number } {
  let n = 0;
  return {
    runner: async () => results[Math.min(n++, results.length - 1)] as ExecResult,
    calls: () => n,
  };
}

describe('Board retries', () => {
  it('retries a timed-out call and returns the later success', async () => {
    const { runner, calls } = scripted([timedOut, ok(taskJson)]);
    const board = new Board(runner, { retryDelaysMs: [0, 0] });
    const msg = await board.createTask('c', 't');
    expect(msg.id).toBe('msg_abc_1');
    expect(calls()).toBe(2);
  });

  it('gives up after the configured retries', async () => {
    const { runner, calls } = scripted([timedOut]);
    const board = new Board(runner, { retryDelaysMs: [0, 0] });
    await expect(board.createTask('c', 't')).rejects.toMatchObject({ reason: 'timeout' });
    expect(calls()).toBe(3);
  });

  it('does not retry task-state errors', async () => {
    const { runner, calls } = scripted([{ ...ok(finishedJson), code: 1 }]);
    const board = new Board(runner, { retryDelaysMs: [0, 0] });
    await expect(board.complete('msg_abc_1', 'done')).rejects.toMatchObject({ reason: 'task_finished' });
    expect(calls()).toBe(1);
  });
});

describe('isTransientBoardError', () => {
  it('treats timeouts and network failures as transient', () => {
    expect(isTransientBoardError(new BoardError('timeout', 'x'))).toBe(true);
    expect(isTransientBoardError(new BoardError('cli_error', 'exited: read ECONNRESET'))).toBe(true);
  });

  it('treats other errors as final', () => {
    expect(isTransientBoardError(new BoardError('cli_error', 'unknown flag --foo'))).toBe(false);
    expect(isTransientBoardError(new BoardError('task_claimed', 'x'))).toBe(false);
    expect(isTransientBoardError(new Error('x'))).toBe(false);
  });
});
