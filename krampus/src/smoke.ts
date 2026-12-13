import type { Page } from 'playwright';
import type { Game } from './game.ts';
import type { Assertion } from './verdict.ts';

/** Built-in two-assertion playtest: the game becomes ready, and Space starts the run. */
export async function smokePlaytest(page: Page, game: Game): Promise<Assertion[]> {
  const out: Assertion[] = [];
  await game.ready();
  await game.pause();
  await game.seed(7);
  const title = await game.state();
  out.push({ name: 'game is ready on the title screen', pass: title.status === 'title', detail: `status=${title.status}` });

  await game.press('Space');
  await game.step(1);
  const after = await game.state();
  out.push({
    name: 'pressing Space starts the run',
    pass: after.status === 'playing' && after.player.vy < 0,
    detail: `status=${after.status}, vy=${after.player.vy}`,
  });

  // A few seconds of real play so the replay shows something.
  await game.resume();
  for (let i = 0; i < 12; i++) {
    await game.press('Space');
    await page.waitForTimeout(260);
  }
  return out;
}
