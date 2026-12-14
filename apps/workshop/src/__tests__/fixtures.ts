import type { TaskBundle } from '../lib/derive';
import { toBoardMsg } from '../lib/derive';
import { formatBuildTaskText } from '../lib/wish';

const USER = 'vercel:user:JlfazFxMlXxKK6LkKm4qmJ6e';

let seq = 0;
function msg(fields: { id?: string; text: string; labels?: Record<string, string>; profile?: string | null; at: string; task?: Record<string, unknown>; attachments?: unknown[] }) {
  const id = fields.id ?? `msg_fixture_${++seq}`;
  const raw = {
    id,
    channel: 'workshop/nice-list',
    text: fields.text,
    re: null,
    thread: `thr_${id}`,
    labels: fields.labels ?? {},
    by: { actor: fields.profile ? `${USER}+${fields.profile}` : USER, principal: USER, profile: fields.profile ?? null },
    createdAt: fields.at,
    attachments: fields.attachments ?? [],
    ...(fields.task ? { task: fields.task } : {}),
  };
  const m = toBoardMsg(raw);
  if (!m) throw new Error('bad fixture');
  return m;
}

function task(state: string, extra: Record<string, unknown> = {}) {
  return { state, owner: USER, by: USER, for: null, needs: [], epoch: 1, claim: null, blocked: null, result: null, reason: null, ...extra };
}

const reply = (kind: string, toy: string, text: string, at: string, profile = 'elf-tinsel', attachments: unknown[] = []) =>
  msg({ text, labels: { kind, toy }, profile, at, attachments });

const json = (v: unknown) => `\n\n\`\`\`json\n${JSON.stringify(v, null, 2)}\n\`\`\``;

export const SPIKE: TaskBundle = {
  root: msg({ text: 'SPIKE build: test task', labels: { 'board.task': 'completed' }, at: '2026-12-13T21:28:11.996Z', task: task('completed') }),
  replies: [],
};

const boost = { title: 'Double boost', details: '', criteria: ['A second Space press in the air gives another upward impulse'], skill: 'gameplay' as const };
const pause = { title: 'Pause menu', details: 'Esc pauses', criteria: ['Esc pauses within 1 frame', 'Esc resumes'], skill: 'ui' as const };
const snow = { title: 'Snowfall', details: '', criteria: ['At least 150 snow particles visible'], skill: 'fx' as const };

// Toy A: open, nobody bid yet
export const A = 'msg_a_1';
export const openToy: TaskBundle[] = [
  { root: msg({ id: A, text: formatBuildTaskText(boost), labels: { attempt: '1', kind: 'build', skill: 'gameplay', 'board.task': 'ready' }, at: '2026-12-13T22:00:00.000Z', task: task('ready') }), replies: [] },
  { root: msg({ id: 'msg_a_p', text: 'Playtest: Double boost', labels: { attempt: '1', kind: 'playtest', toy: A, 'board.task': 'waiting' }, at: '2026-12-13T22:00:01.000Z', task: task('waiting') }), replies: [] },
];

// Toy B: BROKEN on attempt 1, retried, attempt 2 PASS and shipped
export const B = 'msg_b_1';
const B2 = 'msg_b2_1';
export const shippedToy: TaskBundle[] = [
  {
    root: msg({ id: B, text: formatBuildTaskText(pause), labels: { attempt: '1', kind: 'build', skill: 'ui', 'board.task': 'completed' }, at: '2026-12-13T23:00:00.000Z', task: task('completed') }),
    replies: [
      reply('bid', B, `Tinsel bids 12 gold${json({ elf: 'Tinsel', gold: 12, confidence: 0.7, plan: 'Esc toggles state.paused', risk: 'overlay' })}`, '2026-12-13T23:00:10.000Z'),
      reply('bid', B, `Holly bids 40 gold${json({ elf: 'Holly', gold: 40, confidence: 0.9, plan: 'pause system', risk: 'none' })}`, '2026-12-13T23:00:11.000Z', 'elf-holly'),
      reply('progress', B, `Tinsel picked up the order${json({ elf: 'Tinsel', attempt: 1 })}`, '2026-12-13T23:01:00.000Z'),
      reply('preview', B, `Tinsel's build is up: https://sleigh-a.vercel.app${json({ prUrl: 'https://github.com/o/night-workshop/pull/3', previewUrl: 'https://sleigh-a.vercel.app', testsPassed: true, diffStat: '3 files' })}`, '2026-12-13T23:05:00.000Z'),
      reply('retry', B, `Retry 1: new pair${json({ build: B2 })}`, '2026-12-13T23:08:00.000Z', 'head-elf'),
      reply('shipped', B, `Shipped to https://sleigh-run.vercel.app${json({ url: 'https://sleigh-run.vercel.app' })}`, '2026-12-13T23:30:00.000Z', 'head-elf'),
    ],
  },
  {
    root: msg({ id: 'msg_b_p', text: 'Playtest: Pause menu', labels: { attempt: '1', kind: 'playtest', toy: B, 'board.task': 'failed' }, at: '2026-12-13T23:00:01.000Z', task: task('failed', { reason: 'BROKEN' }) }),
    replies: [
      reply(
        'verdict',
        B,
        `BROKEN: the overlay never shows${json({ verdict: 'BROKEN', assertions: [{ name: 'paused', pass: true }, { name: 'overlay', pass: false }], consoleErrors: [], vision: { visible: false, bug: 'no overlay', confidence: 0.9 }, gifAttachmentId: 'att_gif_1', durationMs: 6000 })}`,
        '2026-12-13T23:07:00.000Z',
        'krampus',
        [{ id: 'att_gif_1', name: 'replay.gif', type: 'image/gif', size: 1000 }],
      ),
    ],
  },
  {
    root: msg({ id: B2, text: formatBuildTaskText(pause), labels: { attempt: '2', kind: 'build', skill: 'ui', toy: B, 'board.task': 'completed' }, at: '2026-12-13T23:08:01.000Z', task: task('completed') }),
    replies: [reply('progress', B, 'Tinsel: fixed the overlay', '2026-12-13T23:12:00.000Z')],
  },
  {
    root: msg({ id: 'msg_b2_p', text: 'Playtest: Pause menu', labels: { attempt: '1', kind: 'playtest', toy: B2, 'board.task': 'completed' }, at: '2026-12-13T23:08:02.000Z', task: task('completed') }),
    replies: [
      reply('verdict', B, `PASS: pause works${json({ verdict: 'PASS', assertions: [{ name: 'overlay', pass: true }], consoleErrors: [], vision: { visible: true, confidence: 0.86 }, gifAttachmentId: 'att_gif_2', durationMs: 6000 })}`, '2026-12-13T23:20:00.000Z', 'krampus'),
    ],
  },
];

// Toy C: claimed by elf-sprocket, building
export const C = 'msg_c_1';
export const buildingToy: TaskBundle[] = [
  {
    root: msg({ id: C, text: formatBuildTaskText(snow), labels: { attempt: '1', kind: 'build', skill: 'fx', 'board.task': 'claimed' }, at: '2026-12-13T23:40:00.000Z', task: task('claimed', { claim: { by: `${USER}+elf-sprocket`, until: '2026-12-13T23:50:00.000Z' } }) }),
    replies: [
      reply('bid', C, `Sprocket bids 20 gold${json({ elf: 'Sprocket', gold: 20, confidence: 0.8, plan: 'particles', risk: 'fps' })}`, '2026-12-13T23:40:10.000Z', 'elf-sprocket'),
      reply('progress', C, `Sprocket picked up the order${json({ elf: 'Sprocket' })}`, '2026-12-13T23:41:00.000Z', 'elf-sprocket'),
      reply('progress', C, 'Sprocket: added 160 flakes', '2026-12-13T23:45:00.000Z', 'elf-sprocket'),
    ],
  },
];

// Toy D: blocked for a human after retries
export const D = 'msg_d_1';
export const blockedToy: TaskBundle[] = [
  { root: msg({ id: D, text: 'Toy: Storm clouds\n\nno json here', labels: { attempt: '3', kind: 'build', skill: 'gameplay', 'board.task': 'blocked' }, at: '2026-12-13T21:00:00.000Z', task: task('blocked', { reason: 'needs a human' }) }), replies: [] },
];

export const ALL: TaskBundle[] = [SPIKE, ...openToy, ...shippedToy, ...buildingToy, ...blockedToy];
