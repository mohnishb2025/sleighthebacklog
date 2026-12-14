import { firstUrl, isRecord, num, parseReply, parseWishText, str } from './parse';
import type { Wish } from './wish';

export type ToyState = 'open' | 'bidding' | 'building' | 'playtest' | 'broken' | 'shipped' | 'blocked' | 'failed';
export type ReplyKind = 'bid' | 'award' | 'progress' | 'preview' | 'verdict' | 'shipped' | 'payout' | 'retry' | 'closed';

/** Every elf starts with this much gold. */
export const STARTING_GOLD = 100;
/** The elves on the roster, shown even before they have won anything. */
export const ROSTER_ELVES = ['Tinsel', 'Sprocket', 'Holly'] as const;

/** One gold change: the elf that won a build attempt's auction, settled by Krampus's verdict on that attempt. */
export interface LedgerEntry {
  elf: string;
  bid: number;
  delta: number;
  verdict: 'PASS' | 'BROKEN';
  attempt: number;
  at: string;
}

export interface RosterEntry {
  elf: string;
  gold: number;
  won: number;
  passed: number;
  broken: number;
  /** Factory credits spent on this elf's builds, and how many builds reported them. */
  buildCredits: number;
  builds: number;
}

/** Real cost of a toy in Factory credits, as reported by droid on Board replies. */
export interface ToyCost {
  quotes: number;
  builds: number;
  playtests: number;
  total: number;
}

/** 1234 -> "1.2k", 2_500_000 -> "2.5M". */
export function formatCredits(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return String(Math.round(n));
}

export interface BoardAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
}

export interface BoardTaskInfo {
  state: string;
  claim: unknown;
  result: string | null;
  reason: string | null;
}

export interface BoardMsg {
  id: string;
  text: string;
  labels: Record<string, string>;
  actor: string | null;
  profile: string | null;
  createdAt: string;
  attachments: BoardAttachment[];
  task: BoardTaskInfo | null;
}

/** A task root plus its thread replies. */
export interface TaskBundle {
  root: BoardMsg;
  replies: BoardMsg[];
}

export interface Bid {
  elf: string;
  gold: number | null;
  confidence: number | null;
  plan: string;
  risk: string;
  at: string;
}

export interface VerdictView {
  verdict: 'PASS' | 'BROKEN';
  headline: string;
  assertions: { name: string; pass: boolean; detail?: string }[];
  consoleErrors: string[];
  vision: { visible: boolean; bug?: string; confidence: number } | null;
  gifAttachmentId: string | null;
  gifUrl: string | null;
  attempt: number;
  at: string;
}

export interface TimelineEvent {
  id: string;
  taskId: string;
  kind: ReplyKind | 'build-task' | 'playtest-task' | 'note';
  who: string;
  headline: string;
  payload: Record<string, unknown> | null;
  attachments: BoardAttachment[];
  gifUrl: string | null;
  at: string;
}

export interface ToyView {
  id: string;
  buildTaskId: string;
  playtestTaskId: string | null;
  title: string;
  wish: Wish;
  skill: Wish['skill'];
  criteria: string[];
  state: ToyState;
  taskState: string;
  winner: string | null;
  bids: Bid[];
  /** Auctions won on this toy, one per build attempt that went to market. */
  awards: { elf: string; gold: number | null; attempt: number }[];
  ledger: LedgerEntry[];
  cost: ToyCost;
  /** Factory credits per build, by the elf that built it. */
  buildCosts: { elf: string; credits: number }[];
  latestProgress: string | null;
  progress: string[];
  prUrl: string | null;
  previewUrl: string | null;
  verdicts: VerdictView[];
  latestVerdict: VerdictView | null;
  shippedUrl: string | null;
  attempts: number;
  blockedReason: string | null;
  createdAt: string;
  updatedAt: string;
  shippedAt: string | null;
  taskIds: string[];
}

export interface ToyDetail extends ToyView {
  timeline: TimelineEvent[];
}

export interface Metrics {
  shipped: number;
  inProgress: number;
  krampusCatches: number;
  avgMinutesToShip: number | null;
  /** Factory credits reported across all toys (quotes, builds, playtests). */
  creditsUsed: number;
}

export interface ToyGroup {
  id: string;
  builds: TaskBundle[];
  playtests: TaskBundle[];
}

// ---------- normalizing raw SDK messages ----------

export function toBoardMsg(raw: unknown): BoardMsg | null {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null;
  const labels: Record<string, string> = {};
  if (isRecord(raw.labels)) for (const [k, v] of Object.entries(raw.labels)) if (v != null) labels[k] = String(v);
  const by = isRecord(raw.by) ? raw.by : {};
  const attachments: BoardAttachment[] = Array.isArray(raw.attachments)
    ? raw.attachments.flatMap((a) =>
        isRecord(a) && typeof a.id === 'string'
          ? [{ id: a.id, name: str(a.name) ?? 'file', type: str(a.type) ?? '', size: num(a.size) ?? 0 }]
          : [],
      )
    : [];
  let task: BoardTaskInfo | null = null;
  if (isRecord(raw.task)) {
    task = {
      state: str(raw.task.state) ?? labels['board.task'] ?? 'unknown',
      claim: raw.task.claim ?? null,
      result: str(raw.task.result),
      reason: str(raw.task.reason) ?? (isRecord(raw.task.blocked) ? str(raw.task.blocked.reason) : null),
    };
  } else if (labels['board.task']) {
    task = { state: labels['board.task'], claim: null, result: null, reason: null };
  }
  return {
    id: raw.id,
    text: typeof raw.text === 'string' ? raw.text : '',
    labels,
    actor: str(by.actor),
    profile: str(by.profile),
    createdAt: str(raw.createdAt) ?? new Date(0).toISOString(),
    attachments,
    task,
  };
}

// ---------- grouping ----------

function kindOf(m: BoardMsg): 'build' | 'playtest' | null {
  const k = m.labels.kind;
  if (k === 'build' || k === 'playtest') return k;
  if (/^Toy:/.test(m.text)) return 'build';
  if (/^Playtest:/.test(m.text)) return 'playtest';
  return null;
}

function attemptOf(m: BoardMsg): number {
  const n = Number(m.labels.attempt);
  return Number.isInteger(n) && n > 0 ? n : 1;
}

const byTime = (a: { createdAt: string }, b: { createdAt: string }) => a.createdAt.localeCompare(b.createdAt);

/**
 * A build task without a `toy` label starts a toy; builds with `toy=<id>` join it. A playtest's `toy`
 * label names a build task (for retries, the retry's build), which resolves to that build's toy.
 */
export function groupToys(tasks: TaskBundle[]): ToyGroup[] {
  const live = tasks.filter((t) => !/^SPIKE/i.test(t.root.text.trimStart()));
  const groups = new Map<string, ToyGroup>();
  const buildToToy = new Map<string, string>();
  for (const t of live) {
    if (kindOf(t.root) !== 'build' || t.root.labels.toy) continue;
    groups.set(t.root.id, { id: t.root.id, builds: [t], playtests: [] });
    buildToToy.set(t.root.id, t.root.id);
  }
  for (const t of live) {
    const toy = t.root.labels.toy;
    if (kindOf(t.root) !== 'build' || !toy) continue;
    const g = groups.get(buildToToy.get(toy) ?? toy);
    if (!g) continue;
    g.builds.push(t);
    buildToToy.set(t.root.id, g.id);
  }
  for (const t of live) {
    const toy = t.root.labels.toy;
    if (kindOf(t.root) !== 'playtest' || !toy) continue;
    const g = groups.get(buildToToy.get(toy) ?? toy);
    if (g) g.playtests.push(t);
  }
  for (const g of groups.values()) {
    g.builds.sort((a, b) => attemptOf(a.root) - attemptOf(b.root) || byTime(a.root, b.root));
    g.playtests.sort((a, b) => attemptOf(a.root) - attemptOf(b.root) || byTime(a.root, b.root));
  }
  return [...groups.values()];
}

// ---------- derivation ----------

const ELF_ACTOR = /\+(elf-[a-z0-9-]+)/i;

export function elfName(profile: string): string {
  const base = profile.replace(/^elf-/i, '');
  return base.charAt(0).toUpperCase() + base.slice(1);
}

function claimElf(task: BoardTaskInfo | null): string | null {
  if (!task?.claim) return null;
  const m = ELF_ACTOR.exec(JSON.stringify(task.claim));
  return m?.[1] ? elfName(m[1]) : null;
}

function who(m: BoardMsg): string {
  if (m.profile) return m.profile.startsWith('elf-') ? elfName(m.profile) : m.profile;
  const p = m.actor ? ELF_ACTOR.exec(m.actor)?.[1] : null;
  return p ? elfName(p) : 'owner';
}

export function attachmentUrl(id: string): string {
  return `/api/attachments/${encodeURIComponent(id)}`;
}

function gifOf(m: BoardMsg, payload: Record<string, unknown> | null): string | null {
  const fromPayload = payload ? str(payload.gifAttachmentId) : null;
  if (fromPayload) return fromPayload;
  const gif = m.attachments.find((a) => a.type === 'image/gif' || /\.gif$/i.test(a.name)) ?? m.attachments.find((a) => a.type.startsWith('image/'));
  return gif?.id ?? null;
}

export function parseVerdict(m: BoardMsg, attempt: number): VerdictView {
  const { headline, payload } = parseReply(m.text);
  const raw = payload ? str(payload.verdict) : null;
  const verdict: 'PASS' | 'BROKEN' =
    raw?.toUpperCase() === 'PASS' ? 'PASS' : raw?.toUpperCase() === 'BROKEN' ? 'BROKEN' : /\bPASS\b/i.test(headline) && !/BROKEN/i.test(headline) ? 'PASS' : 'BROKEN';
  const assertions = Array.isArray(payload?.assertions)
    ? payload.assertions.flatMap((a) =>
        isRecord(a) && typeof a.name === 'string'
          ? [{ name: a.name, pass: a.pass === true, ...(typeof a.detail === 'string' ? { detail: a.detail } : {}) }]
          : [],
      )
    : [];
  const consoleErrors = Array.isArray(payload?.consoleErrors) ? payload.consoleErrors.filter((e): e is string => typeof e === 'string') : [];
  const v = isRecord(payload?.vision) ? payload.vision : null;
  const vision = v
    ? { visible: v.visible === true, confidence: num(v.confidence) ?? 0, ...(typeof v.bug === 'string' ? { bug: v.bug } : {}) }
    : null;
  const gifAttachmentId = gifOf(m, payload);
  return {
    verdict,
    headline,
    assertions,
    consoleErrors,
    vision,
    gifAttachmentId,
    gifUrl: gifAttachmentId ? attachmentUrl(gifAttachmentId) : null,
    attempt,
    at: m.createdAt,
  };
}

interface Tagged {
  msg: BoardMsg;
  taskId: string;
  attempt: number;
}

function repliesOf(bundles: TaskBundle[]): Tagged[] {
  return bundles.flatMap((b) => b.replies.map((msg) => ({ msg, taskId: b.root.id, attempt: attemptOf(b.root) })));
}

export function deriveToy(group: ToyGroup): ToyDetail {
  const first = group.builds[0];
  if (!first) throw new Error(`Toy ${group.id} has no build task`);
  const latestBuild = group.builds.at(-1) ?? first;
  const attempt = attemptOf(latestBuild.root);
  const latestPlaytest =
    group.playtests.find((p) => p.root.labels.toy === latestBuild.root.id) ??
    group.playtests.filter((p) => attemptOf(p.root) === attempt).at(-1) ??
    null;
  const wish = parseWishText(first.root.text, first.root.labels.skill);

  const replies = repliesOf([...group.builds, ...group.playtests]).sort((a, b) => byTime(a.msg, b.msg));
  // A BLOCKED verdict means Krampus could not play the build at all (no preview, page did not load). It is neither a
  // pass nor a catch, so it is left out of verdicts, the Booth and the gold ledger (it stays in the timeline).
  const isBlocked = (m: BoardMsg) => {
    const { headline, payload } = parseReply(m.text);
    return (payload && str(payload.verdict)?.toUpperCase() === 'BLOCKED') || /^Krampus:\s*BLOCKED\b/i.test(headline);
  };
  const ofKind = (k: ReplyKind) => replies.filter((r) => r.msg.labels.kind === k && !(k === 'verdict' && isBlocked(r.msg)));

  const bids: Bid[] = ofKind('bid').map(({ msg }) => {
    const { headline, payload } = parseReply(msg.text);
    return {
      elf: (payload && str(payload.elf)) ?? who(msg),
      gold: payload ? num(payload.gold) : null,
      confidence: payload ? num(payload.confidence) : null,
      plan: (payload && str(payload.plan)) ?? headline,
      risk: (payload && str(payload.risk)) ?? '',
      at: msg.createdAt,
    };
  });
  // The latest award on each build task: who won that attempt and for how much gold.
  const awardByTask = new Map<string, { elf: string; gold: number | null; attempt: number }>();
  for (const r of ofKind('award')) {
    const { payload } = parseReply(r.msg.text);
    const profile = payload ? str(payload.profile) : null;
    const elf = (payload && str(payload.winner)) ?? (profile ? elfName(profile) : null);
    if (!elf) continue;
    const bid = payload && isRecord(payload.bid) ? num(payload.bid.gold) : null;
    awardByTask.set(r.taskId, { elf, gold: bid, attempt: r.attempt });
  }
  const awards = [...awardByTask.values()];

  // Krampus settles each attempt's bid: +bid on PASS, -ceil(bid/2) on BROKEN. A send-back for a merge conflict with
  // main is not the elf's fault and costs nothing.
  // Verdicts normally sit on the build thread; one on a playtest thread belongs to the build that playtest needs.
  const playtestToBuild = new Map(group.playtests.map((p) => [p.root.id, p.root.labels.toy ?? '']));
  const ledger: LedgerEntry[] = ofKind('verdict').flatMap((r) => {
    const award = awardByTask.get(playtestToBuild.get(r.taskId) || r.taskId);
    if (!award || award.gold === null || award.gold <= 0) return [];
    const v = parseVerdict(r.msg, r.attempt);
    if (/conflicts with main/i.test(v.headline)) return [];
    const delta = v.verdict === 'PASS' ? award.gold : -Math.ceil(award.gold / 2);
    return [{ elf: award.elf, bid: award.gold, delta, verdict: v.verdict, attempt: r.attempt, at: r.msg.createdAt }];
  });

  // Real cost: the Factory credits droid reported for each quote, build and playtest.
  const creditsOf = (payload: Record<string, unknown> | null): number => {
    if (!payload) return 0;
    const direct = num(payload.factoryCredits);
    if (direct !== null) return direct;
    const usage = isRecord(payload.droidUsage) ? num(payload.droidUsage.factory_credits) : null;
    return usage ?? 0;
  };
  const buildCosts = ofKind('preview').flatMap((r) => {
    const { payload } = parseReply(r.msg.text);
    const credits = creditsOf(payload);
    const elf = (payload && str(payload.elf)) ?? who(r.msg);
    return credits > 0 ? [{ elf, credits }] : [];
  });
  const quoteCredits = ofKind('bid').reduce((n, r) => n + creditsOf(parseReply(r.msg.text).payload), 0);
  const buildCredits = buildCosts.reduce((n, b) => n + b.credits, 0);
  const playtestCredits = ofKind('verdict').reduce((n, r) => n + creditsOf(parseReply(r.msg.text).payload), 0);
  const cost: ToyCost = { quotes: quoteCredits, builds: buildCredits, playtests: playtestCredits, total: quoteCredits + buildCredits + playtestCredits };

  const progress = ofKind('progress').map((r) => parseReply(r.msg.text).headline);
  const progressMsgs = ofKind('progress');

  const previews = ofKind('preview').map((r) => parseReply(r.msg.text));
  const latestPreview = previews.at(-1) ?? null;
  const prUrl = latestPreview?.payload ? str(latestPreview.payload.prUrl) : null;
  const previewUrl = latestPreview ? ((latestPreview.payload && str(latestPreview.payload.previewUrl)) ?? null) : null;

  const verdicts = ofKind('verdict').map((r) => parseVerdict(r.msg, r.attempt));
  const latestVerdict = verdicts.at(-1) ?? null;

  const shipped = ofKind('shipped').at(-1) ?? null;
  let shippedUrl: string | null = null;
  if (shipped) {
    const { headline, payload } = parseReply(shipped.msg.text);
    shippedUrl = (payload && (str(payload.url) ?? str(payload.productionUrl) ?? str(payload.prodUrl))) ?? firstUrl(headline);
  }

  const winner =
    claimElf(latestBuild.root.task) ??
    (() => {
      const elfMsg = [...progressMsgs].reverse().find((r) => r.msg.profile?.startsWith('elf-') || (r.msg.actor && ELF_ACTOR.test(r.msg.actor)));
      return elfMsg ? who(elfMsg.msg) : null;
    })() ??
    (latestPreview?.payload ? str(latestPreview.payload.elf) : null);

  const buildState = latestBuild.root.task?.state ?? 'unknown';
  const playtestState = latestPlaytest?.root.task?.state ?? null;
  const verdictForLatest = latestVerdict && latestVerdict.at >= latestBuild.root.createdAt ? latestVerdict : null;
  const bidsOnLatest = ofKind('bid').some((r) => r.taskId === latestBuild.root.id);

  // A person (or the keeper) closed the toy by hand, e.g. a duplicate whose PR was closed: it rests as failed.
  const closed = ofKind('closed').at(-1) ?? null;

  let state: ToyState;
  if (shipped) state = 'shipped';
  else if (closed) state = 'failed';
  else if (buildState === 'blocked' || playtestState === 'blocked') state = 'blocked';
  else if (verdictForLatest?.verdict === 'BROKEN' || playtestState === 'failed') state = 'broken';
  else if (buildState === 'completed' || verdictForLatest?.verdict === 'PASS') state = 'playtest';
  else if (buildState === 'claimed') state = 'building';
  else if (buildState === 'failed' || buildState === 'canceled' || buildState === 'cancelled') state = 'failed';
  else if (bidsOnLatest) state = 'bidding';
  else state = 'open';

  const blockedReason = state === 'blocked' ? (latestBuild.root.task?.reason ?? latestPlaytest?.root.task?.reason ?? 'needs a human') : state === 'failed' ? ((closed ? parseReply(closed.msg.text).headline : null) ?? latestBuild.root.task?.reason ?? null) : null;

  const roots = [...group.builds, ...group.playtests].map((b) => b.root);
  const timeline: TimelineEvent[] = [
    ...roots.map((r): TimelineEvent => {
      const isBuild = kindOf(r) === 'build';
      const line = r.text.split(/\r?\n/, 1)[0] ?? '';
      const stateNote = r.task ? ` · ${r.task.state}${r.task.reason ? `: ${r.task.reason}` : r.task.result ? `: ${r.task.result}` : ''}` : '';
      return {
        id: r.id,
        taskId: r.id,
        kind: isBuild ? 'build-task' : 'playtest-task',
        who: who(r),
        headline: `${line} (attempt ${attemptOf(r)})${stateNote}`,
        payload: null,
        attachments: r.attachments,
        gifUrl: null,
        at: r.createdAt,
      };
    }),
    ...replies.map(({ msg, taskId }) => {
      const { headline, payload } = parseReply(msg.text);
      const k = msg.labels.kind as ReplyKind | undefined;
      const gifId = k === 'verdict' ? gifOf(msg, payload) : (msg.attachments.find((a) => a.type.startsWith('image/'))?.id ?? null);
      return {
        id: msg.id,
        taskId,
        kind: k && ['bid', 'award', 'progress', 'preview', 'verdict', 'shipped', 'payout', 'retry'].includes(k) ? k : 'note',
        who: who(msg),
        headline,
        payload,
        attachments: msg.attachments,
        gifUrl: gifId ? attachmentUrl(gifId) : null,
        at: msg.createdAt,
      } satisfies TimelineEvent;
    }),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const updatedAt = timeline.at(-1)?.at ?? first.root.createdAt;
  return {
    id: group.id,
    buildTaskId: latestBuild.root.id,
    playtestTaskId: latestPlaytest?.root.id ?? null,
    title: wish.title,
    wish,
    skill: wish.skill,
    criteria: wish.criteria,
    state,
    taskState: buildState,
    winner,
    bids,
    awards,
    ledger,
    cost,
    buildCosts,
    latestProgress: progress.at(-1) ?? null,
    progress: progress.slice(-5),
    prUrl,
    previewUrl,
    verdicts,
    latestVerdict,
    shippedUrl,
    attempts: Math.max(...group.builds.map((b) => attemptOf(b.root))),
    blockedReason,
    createdAt: first.root.createdAt,
    updatedAt,
    shippedAt: shipped?.msg.createdAt ?? null,
    taskIds: roots.map((r) => r.id),
    timeline,
  };
}

export function toView(detail: ToyDetail): ToyView {
  const { timeline: _timeline, ...view } = detail;
  return view;
}

const IN_PROGRESS: ToyState[] = ['bidding', 'building', 'playtest', 'broken'];

export function computeMetrics(toys: ToyView[]): Metrics {
  const shipped = toys.filter((t) => t.state === 'shipped');
  const durations = shipped
    .map((t) => (t.shippedAt ? (Date.parse(t.shippedAt) - Date.parse(t.createdAt)) / 60_000 : NaN))
    .filter((m) => Number.isFinite(m) && m >= 0);
  return {
    shipped: shipped.length,
    inProgress: toys.filter((t) => IN_PROGRESS.includes(t.state)).length,
    krampusCatches: toys.reduce((n, t) => n + t.verdicts.filter((v) => v.verdict === 'BROKEN').length, 0),
    avgMinutesToShip: durations.length ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 10) / 10 : null,
    creditsUsed: toys.reduce((n, t) => n + (t.cost?.total ?? 0), 0),
  };
}

/** Each elf's gold (starting at 100) and record, from every toy's awards and ledger. Richest first. */
export function computeRoster(toys: (Pick<ToyView, 'awards' | 'ledger'> & Partial<Pick<ToyView, 'buildCosts'>>)[]): RosterEntry[] {
  const fresh = (elf: string): RosterEntry => ({ elf, gold: STARTING_GOLD, won: 0, passed: 0, broken: 0, buildCredits: 0, builds: 0 });
  const roster = new Map<string, RosterEntry>(ROSTER_ELVES.map((elf) => [elf, fresh(elf)]));
  const entry = (elf: string) => {
    let e = roster.get(elf);
    if (!e) roster.set(elf, (e = fresh(elf)));
    return e;
  };
  for (const toy of toys) {
    for (const b of toy.buildCosts ?? []) {
      const e = entry(b.elf);
      e.buildCredits += b.credits;
      e.builds += 1;
    }
  }
  for (const toy of toys) {
    // Tolerate toys derived by an older build (a warm server cache) that have no ledger yet.
    for (const a of toy.awards ?? []) entry(a.elf).won += 1;
    for (const l of toy.ledger ?? []) {
      const e = entry(l.elf);
      e.gold += l.delta;
      if (l.verdict === 'PASS') e.passed += 1;
      else e.broken += 1;
    }
  }
  return [...roster.values()].sort((a, b) => b.gold - a.gold || a.elf.localeCompare(b.elf));
}

/** Newest activity first, so the Nice List shows what is moving. */
export function deriveAll(tasks: TaskBundle[]): ToyDetail[] {
  return groupToys(tasks)
    .map(deriveToy)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
