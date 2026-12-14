import { errorMessage, isRecord, oneLine } from './util.ts';

/**
 * A one-way mirror of the workshop into Linear: one issue per toy that moves through the team's workflow and collects
 * comments. Board stays the source of truth; every call here is best effort and never stops a build or a playtest.
 * The issue is found again through its link to the toy's dashboard timeline, so nothing extra is stored anywhere.
 */

export type Step = 'todo' | 'progress' | 'review' | 'done' | 'canceled';

export interface WorkflowState {
  id: string;
  name: string;
  type: string;
}

export interface LinearTeam {
  id: string;
  key: string;
  name: string;
  states: WorkflowState[];
}

export interface LinearIssue {
  id: string;
  identifier: string;
  url: string;
}

export interface ToyInfo {
  toyId: string;
  title: string;
  description: string;
}

type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

const ENDPOINT = 'https://api.linear.app/graphql';

/** The team's state for a step: preferred names first ("In Review"), then the state type Linear uses for it. */
export function stateFor(states: WorkflowState[], step: Step): WorkflowState | null {
  const byName = (names: string[]) => states.find((s) => names.some((n) => s.name.toLowerCase() === n.toLowerCase()));
  const byType = (type: string) => states.find((s) => s.type === type);
  switch (step) {
    case 'todo':
      return byName(['Todo', 'To Do']) ?? byType('unstarted') ?? byType('backlog') ?? null;
    case 'progress':
      return byName(['In Progress']) ?? byType('started') ?? null;
    case 'review':
      return byName(['In Review', 'Review']) ?? byName(['In Progress']) ?? byType('started') ?? null;
    case 'done':
      return byName(['Done']) ?? byType('completed') ?? null;
    case 'canceled':
      return byName(['Canceled', 'Cancelled']) ?? byType('canceled') ?? null;
  }
}

/** The team named by `wanted` (name or key, any case), or the only team when nothing is named. */
export function pickTeam(teams: LinearTeam[], wanted?: string): LinearTeam | null {
  const w = wanted?.trim().toLowerCase();
  if (w) return teams.find((t) => t.name.toLowerCase() === w || t.key.toLowerCase() === w) ?? null;
  return teams.length === 1 ? (teams[0] ?? null) : null;
}

export class Linear {
  private readonly apiKey: string;
  private readonly teamName: string | undefined;
  private readonly workshopUrl: string;
  private readonly fetchFn: FetchFn;
  private teamCache: Promise<LinearTeam> | null = null;

  constructor(opts: { apiKey: string; team?: string; workshopUrl: string; fetchFn?: FetchFn }) {
    this.apiKey = opts.apiKey;
    this.teamName = opts.team;
    this.workshopUrl = opts.workshopUrl.replace(/\/+$/, '');
    this.fetchFn = opts.fetchFn ?? (fetch as unknown as FetchFn);
  }

  /** The toy's dashboard timeline, which is also the link that ties a Linear issue to the toy. */
  toyUrl(toyId: string): string {
    return `${this.workshopUrl}/toys/${encodeURIComponent(toyId)}`;
  }

  async gql<T = Record<string, unknown>>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const res = await this.fetchFn(ENDPOINT, {
      method: 'POST',
      // Personal API keys go in the Authorization header as they are, without "Bearer".
      headers: { 'content-type': 'application/json', authorization: this.apiKey },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15_000),
    });
    const body: unknown = await res.json().catch(() => null);
    const errors = isRecord(body) && Array.isArray(body.errors) ? body.errors : [];
    if (!res.ok || errors.length > 0) {
      const first = errors[0];
      const msg = isRecord(first) && typeof first.message === 'string' ? first.message : `HTTP ${res.status}`;
      throw new Error(`Linear: ${oneLine(msg, 200)}`);
    }
    if (!isRecord(body) || !isRecord(body.data)) throw new Error('Linear: empty response');
    return body.data as T;
  }

  /** The team to mirror into, with its workflow states. Cached after the first success. */
  team(): Promise<LinearTeam> {
    this.teamCache ??= (async () => {
      const data = await this.gql<{ teams: { nodes: unknown[] } }>(
        'query { teams(first: 50) { nodes { id key name states { nodes { id name type } } } } }',
      );
      const teams: LinearTeam[] = data.teams.nodes.filter(isRecord).map((t) => ({
        id: String(t.id),
        key: String(t.key),
        name: String(t.name),
        states: (isRecord(t.states) && Array.isArray(t.states.nodes) ? t.states.nodes : [])
          .filter(isRecord)
          .map((s) => ({ id: String(s.id), name: String(s.name), type: String(s.type) })),
      }));
      const team = pickTeam(teams, this.teamName);
      if (!team) {
        const names = teams.map((t) => `${t.name} (${t.key})`).join(', ');
        throw new Error(this.teamName ? `Linear: no team named "${this.teamName}" (teams: ${names})` : `Linear: set LINEAR_TEAM; there are several teams: ${names}`);
      }
      return team;
    })();
    this.teamCache.catch(() => {
      this.teamCache = null;
    });
    return this.teamCache;
  }

  async findIssue(toyId: string): Promise<LinearIssue | null> {
    const data = await this.gql<{ attachmentsForURL: { nodes: unknown[] } }>(
      'query($url: String!) { attachmentsForURL(url: $url) { nodes { issue { id identifier url } } } }',
      { url: this.toyUrl(toyId) },
    );
    for (const a of data.attachmentsForURL.nodes) {
      if (isRecord(a) && isRecord(a.issue) && typeof a.issue.id === 'string') {
        return { id: a.issue.id, identifier: String(a.issue.identifier), url: String(a.issue.url) };
      }
    }
    return null;
  }

  /** The toy's issue, created (in `step`) and linked to the toy's timeline when there is none yet. */
  async ensureIssue(toy: ToyInfo, step: Step = 'todo'): Promise<LinearIssue> {
    const found = await this.findIssue(toy.toyId);
    if (found) return found;
    const team = await this.team();
    const state = stateFor(team.states, step);
    const created = await this.gql<{ issueCreate: { issue: unknown } }>(
      'mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url } } }',
      { input: { teamId: team.id, title: oneLine(`Toy: ${toy.title}`, 250), description: toy.description, ...(state ? { stateId: state.id } : {}) } },
    );
    const issue = created.issueCreate.issue;
    if (!isRecord(issue) || typeof issue.id !== 'string') throw new Error('Linear: issueCreate returned no issue');
    await this.gql(
      'mutation($issueId: String!, $url: String!, $title: String) { attachmentLinkURL(issueId: $issueId, url: $url, title: $title) { success } }',
      { issueId: issue.id, url: this.toyUrl(toy.toyId), title: 'Night Workshop timeline' },
    );
    return { id: issue.id, identifier: String(issue.identifier), url: String(issue.url) };
  }

  async moveTo(issueId: string, step: Step): Promise<void> {
    const state = stateFor((await this.team()).states, step);
    if (!state) return;
    await this.gql('mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }', {
      id: issueId,
      input: { stateId: state.id },
    });
  }

  async comment(issueId: string, body: string): Promise<void> {
    await this.gql('mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success } }', {
      input: { issueId, body: body.slice(0, 10_000) },
    });
  }

  /** Ensure the toy's issue, then optionally move it and add a comment. Never throws; returns the issue or null. */
  async update(toy: ToyInfo, opts: { step?: Step; comment?: string; log?: (msg: string) => void }): Promise<LinearIssue | null> {
    try {
      const issue = await this.ensureIssue(toy, opts.step ?? 'todo');
      if (opts.step) await this.moveTo(issue.id, opts.step);
      if (opts.comment) await this.comment(issue.id, opts.comment);
      return issue;
    } catch (err) {
      opts.log?.(`Linear update skipped: ${errorMessage(err)}`);
      return null;
    }
  }
}

/** A Linear mirror when LINEAR_API_KEY is set, else null. LINEAR_TEAM picks the team (name or key). */
export function linearFromEnv(env: NodeJS.ProcessEnv = process.env): Linear | null {
  const apiKey = env.LINEAR_API_KEY?.trim();
  if (!apiKey) return null;
  return new Linear({
    apiKey,
    team: env.LINEAR_TEAM?.trim() || undefined,
    workshopUrl: env.WORKSHOP_URL?.trim() || 'https://night-workshop-rosy.vercel.app',
  });
}

/** The issue description for a wish: details, criteria, and where to watch it. */
export function issueDescription(w: { details: string; criteria: string[]; skill: string }, timelineUrl: string): string {
  return [
    w.details || '',
    '',
    '**Acceptance criteria**',
    ...w.criteria.map((c) => `- ${c}`),
    '',
    `Skill: ${w.skill} · Built by the Night Workshop elves, playtested by Krampus.`,
    `Timeline: ${timelineUrl}`,
  ]
    .join('\n')
    .trim();
}
