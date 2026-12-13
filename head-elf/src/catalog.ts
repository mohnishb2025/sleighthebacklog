import type { Wish } from './toy.ts';

/** The first three cards of the SPEC feature catalog, seeded for the demo. */
export const SEED_WISHES: Wish[] = [
  {
    title: 'Double boost',
    skill: 'gameplay',
    details: 'Let the sleigh boost a second time while in the air, so players can recover from a bad jump.',
    criteria: [
      'A second Space press in the air gives another upward impulse',
      'state().player.boostsLeft goes from 2 to 0 as the two boosts are used',
      'A third Space press in the air does nothing',
    ],
  },
  {
    title: 'Pause menu',
    skill: 'ui',
    details: 'Esc pauses the run and shows a small menu, so players can take a break.',
    criteria: [
      'Esc pauses within 1 frame and state().paused is true',
      'An overlay with Resume and Restart is visible while paused',
      'Pressing Esc again resumes the run',
    ],
  },
  {
    title: 'Snowfall',
    skill: 'fx',
    details: 'Gentle snow falls over the night sky behind the sleigh.',
    criteria: [
      'At least 150 snow particles are visible',
      'state().fx.snow.count is at least 150',
      'Frame rate stays at 55 fps or more for 5 s',
    ],
  },
];
