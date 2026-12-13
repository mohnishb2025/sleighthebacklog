import { describe, expect, it } from 'vitest';
import { accumulate, createFixedLoop, MAX_FRAME_MS, STEP_MS } from '../game/loop';

function fakeLoop() {
  let pending: ((t: number) => void) | null = null;
  let time = 0;
  let updates = 0;
  let renders = 0;
  const loop = createFixedLoop({
    update: () => void updates++,
    render: () => void renders++,
    now: () => time,
    requestFrame: (cb) => {
      pending = cb;
      return 1;
    },
    cancelFrame: () => {
      pending = null;
    },
  });
  const frame = (ms: number) => {
    time += ms;
    const cb = pending;
    cb?.(time);
  };
  return { loop, frame, counts: () => ({ updates, renders }) };
}

describe('fixed-timestep loop', () => {
  it('runs 60 updates per second regardless of frame rate', () => {
    let acc = 0;
    let steps = 0;
    for (let i = 0; i < 144; i++) {
      const r = accumulate(acc, 1000 / 144);
      acc = r.accumulatorMs;
      steps += r.steps;
    }
    expect(steps).toBeGreaterThanOrEqual(59);
    expect(steps).toBeLessThanOrEqual(60);
  });

  it('caps the time consumed after a long stall', () => {
    expect(accumulate(0, 10_000).steps).toBe(Math.floor(MAX_FRAME_MS / STEP_MS));
  });

  it('pause stops real-time updates but keeps rendering; advance steps exactly', () => {
    const { loop, frame, counts } = fakeLoop();
    loop.start();
    frame(100);
    expect(counts().updates).toBe(6);

    loop.pause();
    frame(100);
    frame(100);
    expect(counts().updates).toBe(6);
    expect(counts().renders).toBe(3);

    loop.advance(5);
    expect(counts().updates).toBe(11);

    loop.resume();
    frame(50);
    expect(counts().updates).toBe(14);
  });
});
