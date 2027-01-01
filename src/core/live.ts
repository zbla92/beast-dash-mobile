import { SERVER_LIMITS } from './contract';
import type { Dropped, InboxMessage, LiveEvent, LiveTask, LiveTool, LiveTurn, PendingRequest, SnapshotEvent, Step, ToolStep, Turn } from './contract';

const SLACK = 3_000;
const TAIL = 200;
const BREAK = '\n\n';

export interface RunningTurn {
  id: string;
  sessionId: string | null;
  startedAt: number;
  text: string;
  steps: Step[];
  joined: boolean;
}

export interface EndedTurn extends RunningTurn {
  endedAt: number;
}

export interface Held {
  from: number;
  to: number;
}

export interface Live {
  up: boolean;
  heard: boolean;
  sessionId: string | null;
  state: string | null;
  since: number | null;
  error: string | null;
  turn: RunningTurn | null;
  ended: EndedTurn[];
  pending: PendingRequest[];
  inbox: InboxMessage[];
  taken: InboxMessage[];
  dropped: Dropped[];
  tasks: LiveTask[];
  stopTask: boolean;
}

export const NOT_LIVE: Live = {
  up: false,
  heard: false,
  sessionId: null,
  state: null,
  since: null,
  error: null,
  turn: null,
  ended: [],
  pending: [],
  inbox: [],
  taken: [],
  dropped: [],
  tasks: [],
  stopTask: false,
};

const KNOWN = new Set<string>(['snapshot', 'delta', 'block', 'tool', 'tool-done', 'state', 'result', 'gone', 'inbox', 'pending', 'resolved', 'tasks']);

export function liveEventOf(name: string, data: string): LiveEvent | null {
  if (!KNOWN.has(name)) return null;
  const body: unknown = JSON.parse(data);
  return typeof body === 'object' && body !== null ? ({ ...body, ev: name } as LiveEvent) : null;
}

export function reduceLive(live: Live, event: LiveEvent, now: number): Live {
  switch (event.ev) {
    case 'snapshot':
      return takeSnapshot(live, event);
    case 'delta': {
      if (typeof event.text !== 'string' || !event.text) return live;
      const turn = live.turn ?? begin(live, now);
      return turn.text.length < SERVER_LIMITS.liveText ? { ...live, turn: write(turn, event.text) } : live;
    }
    case 'block':
      return live.turn?.text ? { ...live, turn: write(live.turn, BREAK) } : live;
    case 'tool': {
      if (typeof event.id !== 'string') return live;
      const turn = live.turn ?? begin(live, now);
      if (turn.steps.some(step => step.k === 'tool' && step.id === event.id)) return live;
      return { ...live, turn: { ...turn, steps: [...turn.steps, toolStep(event)] } };
    }
    case 'tool-done': {
      const { turn } = live;
      if (!turn?.steps.some(step => step.k === 'tool' && step.id === event.id)) return live;
      const steps = turn.steps.map(step => (step.k === 'tool' && step.id === event.id ? { ...step, done: true, error: !!event.error } : step));
      return { ...live, turn: { ...turn, steps } };
    }
    case 'state': {
      const since = event.since ?? null;
      const next = event.state === 'working' ? live : endTurn(live, since ?? Infinity);
      return { ...next, state: event.state, since };
    }
    case 'result':
      return endTurn(live, live.turn && typeof event.ms === 'number' ? live.turn.startedAt + event.ms : Infinity);
    case 'gone':
      return { ...dropLive(live), tasks: [], stopTask: false };
    case 'tasks':
      return Array.isArray(event.tasks) ? { ...live, tasks: event.tasks } : live;
    case 'inbox':
      return withInbox(live, event.inbox ?? [], event.dropped ?? []);
    case 'pending':
      return event.req ? { ...live, pending: [...live.pending.filter(req => req.rid !== event.req.rid), event.req] } : live;
    case 'resolved':
      return { ...live, pending: live.pending.filter(req => req.rid !== event.rid) };
    default:
      return live;
  }
}

export function dropLive(live: Live): Live {
  return live.up ? { ...live, up: false } : live;
}

export function endTurn(live: Live, endedAt: number): Live {
  const { turn } = live;
  if (!turn) return live;
  if (!turn.steps.length) return { ...live, turn: null };
  const steps = turn.steps.map(step => (step.k === 'tool' && !step.done ? { ...step, stale: true } : step));
  return { ...live, turn: null, ended: [...live.ended, { ...turn, steps, endedAt }] };
}

export function heldOf({ ended, turn }: Pick<Live, 'ended' | 'turn'>): Held[] {
  const all: (RunningTurn & { endedAt?: number })[] = turn ? [...ended, turn] : ended;
  return all.map(({ startedAt, endedAt = Infinity }, i) => ({
    from: startedAt,
    to: Math.min(endedAt + SLACK, (all[i + 1]?.startedAt ?? Infinity) - 1),
  }));
}

export function isAnswerOf(held: Held, turn: Turn): boolean {
  return turn.role === 'assistant' && isWithin(held, turn);
}

export function wasCut(turns: Turn[], held: Held): boolean {
  return turns.some(turn => isWithin(held, turn) && (typeof turn.stopped === 'number' || turn.status === 'interrupted'));
}

export function covers(answers: Turn[], turn: RunningTurn): boolean {
  const steps = answers.flatMap(answer => answer.steps ?? []);
  const tools = new Set(steps.map(step => (step.k === 'tool' ? step.id : null)));
  if (turn.steps.some(step => step.k === 'tool' && !tools.has(step.id))) return false;
  const last = turn.steps.findLast(step => step.k === 'text' && step.text.trim() !== '');
  if (last?.k !== 'text') return true;
  const texts = steps.flatMap(step => (step.k === 'text' ? step.text : []));
  const whole = squeezed(last.text);
  return (
    squeezed(texts.join('')).includes(whole.slice(-TAIL)) ||
    texts.some(text => text.length > SERVER_LIMITS.textStep && whole.includes(squeezed(text.slice(0, SERVER_LIMITS.textStep))))
  );
}

export function arrange(order: Step[], text: string, tools: ToolStep[]): Step[] {
  const left = new Map(tools.map(tool => [tool.id, tool]));
  const steps: Step[] = [];
  let rest = text;
  for (const step of order) {
    if (step.k === 'tool') {
      steps.push(left.get(step.id) ?? step);
      left.delete(step.id);
    } else if (step.k === 'text') {
      const from = steps.length ? rest.replace(/^\n+/, '') : rest;
      if (!from.startsWith(step.text)) break;
      steps.push(step);
      rest = from.slice(step.text.length);
    }
  }
  steps.push(...left.values());
  const last = steps.at(-1);
  if (last?.k === 'text') return rest ? [...steps.slice(0, -1), { ...last, text: last.text + rest }] : steps;
  const tail = rest.replace(/^\n+/, '');
  return tail ? [...steps, { k: 'text', text: tail }] : steps;
}

export function toolsOf(steps: Step[]): ToolStep[] {
  return steps.filter(step => step.k === 'tool');
}

function squeezed(text: string): string {
  return text.replace(/\s+/g, '');
}

function isWithin(held: Held, turn: Turn): boolean {
  const ts = turn.ts ?? 0;
  return ts >= held.from && ts <= held.to;
}

function takeSnapshot(live: Live, event: SnapshotEvent): Live {
  const sessionId = event.sessionId ?? null;
  const since = event.since ?? null;
  const working = event.state === 'working';
  const turn = event.turn ? joinTurn(event.turn, sessionId, working ? since : null) : null;
  const moved = !!live.turn && live.turn.sessionId !== null && sessionId !== null && live.turn.sessionId !== sessionId;
  const same = !!live.turn && (turn ? continues(live.turn, turn) : working && since === live.turn.startedAt);
  const kept = same && !moved && live.turn ? (turn ? grown(live.turn, turn) : live.turn) : null;
  const next = turn ? turn.startedAt - 1 : since;
  const before = kept ? live : endTurn(live, (same ? null : next) ?? Infinity);
  return {
    ...withInbox(before, event.inbox ?? [], event.dropped ?? []),
    up: !event.stale,
    heard: true,
    sessionId,
    state: event.state,
    since,
    error: event.error ?? null,
    turn: kept ?? (same && moved ? null : turn),
    pending: event.pending ?? [],
    tasks: event.tasks ?? [],
    stopTask: event.stopTask === true,
  };
}

function joinTurn(turn: LiveTurn, sessionId: string | null, since: number | null): RunningTurn {
  const startedAt = since === null ? turn.startedAt : Math.min(since, turn.startedAt);
  const text = turn.text ?? '';
  return { id: `live-${startedAt}`, sessionId, startedAt, text, steps: arrange([], text, (turn.tools ?? []).map(toolStep)), joined: true };
}

function continues(turn: RunningTurn, next: RunningTurn): boolean {
  const tools = new Set(toolsOf(turn.steps).map(tool => tool.id));
  if (toolsOf(next.steps).some(tool => tools.has(tool.id))) return true;
  const apart = Math.abs(next.startedAt - turn.startedAt);
  return apart === 0 || (apart < SLACK && next.text.startsWith(turn.text));
}

function grown(turn: RunningTurn, next: RunningTurn): RunningTurn {
  return { ...turn, text: next.text, steps: arrange(turn.steps, next.text, toolsOf(next.steps)) };
}

function begin(live: Live, now: number): RunningTurn {
  const startedAt = (live.state === 'working' ? live.since : null) ?? now;
  return { id: `live-${startedAt}`, sessionId: live.sessionId, startedAt, text: '', steps: [], joined: false };
}

function write(turn: RunningTurn, text: string): RunningTurn {
  const last = turn.steps.at(-1);
  const whole = turn.text + text;
  if (last?.k === 'text') return { ...turn, text: whole, steps: [...turn.steps.slice(0, -1), { ...last, text: last.text + text }] };
  const start = text.replace(/^\n+/, '');
  return { ...turn, text: whole, steps: start ? [...turn.steps, { k: 'text', text: start }] : turn.steps };
}

function toolStep(tool: LiveTool): ToolStep {
  return { k: 'tool', id: tool.id, name: tool.name, what: tool.what, done: !!tool.done, error: !!tool.error };
}

function withInbox(live: Live, inbox: InboxMessage[], dropped: Dropped[]): Live {
  const ids = new Set([...inbox, ...dropped, ...live.taken].map(message => message.id));
  const gone = live.inbox.filter(message => !ids.has(message.id) && !message.text.startsWith('/'));
  const kept = live.taken.filter(message => !dropped.some(one => one.id === message.id));
  return { ...live, inbox, dropped, taken: gone.length || kept.length < live.taken.length ? [...kept, ...gone] : live.taken };
}
