import { board } from '@vercel/board';
import {
  computeMetrics,
  computeRoster,
  deriveAll,
  toBoardMsg,
  toView,
  type BoardMsg,
  type Metrics,
  type RosterEntry,
  type TaskBundle,
  type ToyDetail,
  type ToyView,
} from './derive';
import { isRecord } from './parse';
import { CHANNEL, createWishTasks, type Wish, type WishBoard } from './wish';

type Team = ReturnType<typeof board>;

interface Store {
  client: Team | null;
  cache: { at: number; data: Promise<ToyDetail[]> } | null;
  lastGood: ToyDetail[] | null;
  threads: Map<string, { key: string; replies: BoardMsg[] }>;
}

// Next.js loads this module separately for route handlers and pages; one store on globalThis keeps one cache.
const g = globalThis as typeof globalThis & { __workshopBoard?: Store };
const store: Store = (g.__workshopBoard ??= { client: null, cache: null, lastGood: null, threads: new Map() });

export function team(): Team {
  store.client ??= board();
  return store.client;
}

const CACHE_MS = 3_000;
const READ_TIMEOUT_MS = 20_000;
/** Board slows down sharply under parallel reads, so threads are read a few at a time. */
const THREAD_CONCURRENCY = 2;

/** Thread replies per task are reused while the task's list summary (reply count, last reply, state) is unchanged. */
const threads = store.threads;

function withTimeout<T>(p: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Board read timed out: ${what}`)), READ_TIMEOUT_MS);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

interface Summary {
  root: BoardMsg;
  key: string;
}

async function listTasks(): Promise<Summary[]> {
  const t = team();
  const out: Summary[] = [];
  let after: string | null = null;
  for (let page = 0; page < 5; page++) {
    const query = { channel: CHANNEL, state: 'all', limit: 100, ...(after ? { after } : {}) } as Parameters<Team['tasks']['list']>[0];
    const res: unknown = await withTimeout(t.tasks.list(query), 'tasks.list');
    const items = isRecord(res) && Array.isArray(res.tasks) ? res.tasks : [];
    for (const item of items) {
      const root = toBoardMsg(isRecord(item) && isRecord(item.message) ? item.message : item);
      if (!root) continue;
      const last = isRecord(item) && isRecord(item.last) && typeof item.last.id === 'string' ? item.last.id : '';
      const count = isRecord(item) && typeof item.replies === 'number' ? item.replies : -1;
      out.push({ root, key: `${count}|${last}|${root.task?.state ?? ''}` });
    }
    const cursor = isRecord(res) && typeof res.cursor === 'string' ? res.cursor : null;
    if (!cursor || items.length < 100 || cursor === after) break;
    after = cursor;
  }
  return out;
}

async function readReplies(id: string): Promise<BoardMsg[]> {
  const thread: unknown = await withTimeout(team().thread(id), `thread ${id}`);
  const replies = isRecord(thread) && Array.isArray(thread.replies) ? thread.replies : [];
  return replies.map(toBoardMsg).filter((m): m is BoardMsg => m !== null);
}

async function load(): Promise<ToyDetail[]> {
  const summaries = (await listTasks()).filter((s) => !/^SPIKE/i.test(s.root.text.trimStart()));
  const stale = summaries.filter((s) => threads.get(s.root.id)?.key !== s.key);
  for (let i = 0; i < stale.length; i += THREAD_CONCURRENCY) {
    await Promise.all(
      stale.slice(i, i + THREAD_CONCURRENCY).map(async (s) => {
        threads.set(s.root.id, { key: s.key, replies: await readReplies(s.root.id) });
      }),
    );
  }
  const bundles: TaskBundle[] = summaries.map((s) => ({ root: s.root, replies: threads.get(s.root.id)?.replies ?? [] }));
  const toys = deriveAll(bundles);
  store.lastGood = toys;
  return toys;
}

/** All toys with timelines, read from Board at most once every 3 seconds; the last good read covers slow or failed ones. */
export function getToys(): Promise<ToyDetail[]> {
  const now = Date.now();
  if (store.cache) {
    const loading = store.cache.at === Number.POSITIVE_INFINITY;
    // While a read is running, answer with the last good state instead of piling up requests.
    if (loading && store.lastGood) return Promise.resolve(store.lastGood);
    if (loading || now - store.cache.at < CACHE_MS) return store.cache.data;
  }
  const data = load().finally(() => {
    if (store.cache?.data === data) store.cache = { at: Date.now(), data };
  });
  store.cache = { at: Number.POSITIVE_INFINITY, data };
  data.catch(() => {
    if (store.cache?.data === data) store.cache = null;
  });
  data.catch(() => {});
  // Stale-while-revalidate: a slow Board read never holds up a poll once there is a good state to show.
  return store.lastGood ? Promise.resolve(store.lastGood) : data;
}

export async function getState(): Promise<{ toys: ToyView[]; metrics: Metrics; roster: RosterEntry[] }> {
  const toys = (await getToys()).map(toView);
  return { toys, metrics: computeMetrics(toys), roster: computeRoster(toys) };
}

export async function getToy(id: string): Promise<ToyDetail | null> {
  const toys = await getToys();
  return toys.find((t) => t.id === id || t.taskIds.includes(id)) ?? null;
}

/** True when the attachment is on a toy's thread, so the proxy never serves arbitrary board files. */
export async function isKnownAttachment(id: string): Promise<boolean> {
  const toys = await getToys();
  return toys.some((t) => t.timeline.some((e) => e.attachments.some((a) => a.id === id) || e.gifUrl?.endsWith(`/${encodeURIComponent(id)}`)));
}

export function fileWish(wish: Wish) {
  store.cache = null;
  return createWishTasks(team() as unknown as WishBoard, wish);
}
