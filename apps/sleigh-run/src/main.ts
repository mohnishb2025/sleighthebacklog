import { createFixedLoop, STEP_SECONDS } from './game/loop';
import { createInitialState, type GameState } from './game/state';
import { render } from './game/systems/render';
import { update } from './game/update';
import { attachKeyboard, createInputController } from './input';
import { installTestApi, isTestMode } from './testing';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('Sleigh Run: missing <canvas id="game">');
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('Sleigh Run: Canvas 2D is not available');

const testMode = isTestMode(location.search);
// Test runs start from a fixed seed so they are reproducible even before seed() is called.
let state: GameState = createInitialState(testMode ? 1 : Date.now() % 2147483647);

const input = createInputController();
attachKeyboard(window, input);

let markReady: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  markReady = resolve;
});

const loop = createFixedLoop({
  update: () => {
    state = update(state, input.next(), STEP_SECONDS);
  },
  render: () => {
    render(ctx, state);
    markReady();
  },
});

if (testMode) {
  installTestApi({
    ready,
    getState: () => state,
    reset: (seed) => {
      state = createInitialState(seed);
      render(ctx, state);
    },
    loop,
    input,
  });
}

render(ctx, state);
loop.start();
