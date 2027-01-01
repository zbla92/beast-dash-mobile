import { createApi, type Api, type Reply } from './api';
import { LINGER, LIVE_SILENCE, RETRIES, follow, type FollowStatus, type Follower, type Verdict } from './client';
import type {
  AnswerResult,
  AnswerScope,
  Answers,
  BackgroundWork,
  Chat,
  ChatState,
  ClaudeInfo,
  Connection,
  Decision,
  Dropped,
  InboxMessage,
  Link,
  LiveAnswer,
  LiveEvent,
  LiveTask,
  OlderState,
  OutboxItem,
  PastPage,
  PendingAsk,
  PendingRequest,
  Phase,
  Ports,
  ProblemCard,
  QueuedMessage,
  ScheduleJob,
  SecretCard,
  SendMode,
  Server,
  Session,
  TaskKind,
  TaskStop,
  TranscriptPage,
  Turn,
  WorkTask,
} from './contract';
import { NOT_LIVE, arrange, covers, dropLive, endTurn, heldOf, isAnswerOf, liveEventOf, reduceLive, toolsOf, wasCut } from './live';
import type { EndedTurn, Live, RunningTurn } from './live';
import { queuedMessages } from './outbox';
import SHARED_CHAT from './shared-chat.cjs';
import type { SseEvent } from './sse';

export const FRAME = 16;
export const WATCH_EVERY = 10_000;
export const READ_EVERY = 15_000;
export const SETTLE_AFTER = [150, 300, 600, 1_200, 2_400, 4_000];
export const TURNS = 40;
export const OLDER_TURNS = 12;
const SKIPPED_PAGES = 5;

const CLOCK_SLACK = 5_000;
const HIDDEN_BEFORE_LIVE = 3_000;

const backgroundOf = (claude: ClaudeInfo | null | undefined): BackgroundWork | null => {
  const status = claude?.status;
  if (!claude || !['agents', 'command', 'waiting'].includes(status?.key ?? (claude.state === 'background' ? 'waiting' : ''))) return null;
  const { agents = [], shells = [] } = claude.waitingOn ?? {};
  return {
    agents: status?.agents ?? agents.length,
    commands: status?.commands ?? shells.length,
    since: status?.since ?? claude.since ?? null,
    items: [...agents, ...shells].map(one => one.description).filter(text => !!text) as string[],
  };
};

const TASK_KINDS: TaskKind[] = ['agent', 'shell', 'monitor', 'task'];
const NO_TASKS: WorkTask[] = [];

const workTasks = (tasks: LiveTask[], stopTask: boolean, stops: ReadonlyMap<string, TaskStop>): WorkTask[] =>
  tasks.map(task => ({
    id: task.id,
    kind: TASK_KINDS.find(kind => kind === task.kind) ?? 'task',
    description: task.description || task.id,
    progress: task.progress || null,
    startedAt: task.startedAt || null,
    stoppable: stopTask && !!task.id && !task.owed,
    stop: stops.get(task.id) ?? null,
  }));

export interface StreamOptions {
  session: string;
  onEvent(event: SseEvent): Verdict;
  onStatus(status: FollowStatus): void;
  onClock?(ahead: number): void;
}

export type OpenStream = (options: StreamOptions) => Follower;

export type ChatApi = Pick<Api, 'transcript' | 'past' | 'watching' | 'claudeSeen'>;

export type ChatConnection = Pick<Connection, 'link' | 'sessions' | 'state' | 'subscribe' | 'retry'>;

export type ActionResult = { ok: true } | { ok: false; error: string };

export interface ChatEvidence {
  turns: Turn[];
  inbox: InboxMessage[];
  dropped: Dropped[];
  jobs?: ScheduleJob[];
  ahead?: number;
}

export interface ChatOutbox {
  items(session: string): OutboxItem[];
  msgIds(session: string): string[];
  send(session: string, text: string, mode: SendMode): Promise<OutboxItem>;
  stop(session: string): Promise<ActionResult>;
  taskStops(session: string): ReadonlyMap<string, TaskStop>;
  removeQueued(session: string, id: string): Promise<ActionResult>;
  sendQueued(session: string, id: string): Promise<ActionResult>;
  observe(session: string, evidence: ChatEvidence): void;
  subscribe(fn: (session: string) => void): () => void;
}

export interface AskAnswer {
  session: string;
  rid: string;
  decision: Decision;
  answers?: Answers;
  message?: string;
  scope?: AnswerScope;
  use?: string;
}

export interface ChatAsk {
  asks(pending: PendingRequest[], secrets?: SecretCard[], problems?: ProblemCard[]): PendingAsk[];
  answer(answer: AskAnswer): Promise<AnswerResult>;
}

export interface SavedPage {
  at: number;
  value: TranscriptPage;
}

export interface ChatCache {
  read(session: string): SavedPage | null;
  write(session: string, page: TranscriptPage, at: number): void;
}

export interface ChatParts {
  ports: Pick<Ports, 'now' | 'after' | 'newId' | 'phase'>;
  api: ChatApi;
  connection: ChatConnection;
  stream: OpenStream;
  outbox: ChatOutbox;
  ask: ChatAsk;
  cache: ChatCache;
  from?: number;
}

export function streamOver(ports: Ports, server: Server): OpenStream {
  const api = createApi(ports, server);
  return ({ session, onEvent, onStatus, onClock }) =>
    follow(ports, {
      silence: LIVE_SILENCE,
      open: async signal => {
        const response = await api.live(session, signal);
        const at = response.status === 200 ? Date.parse(response.headers.date ?? '') : NaN;
        if (at) onClock?.(at - ports.now());
        return response;
      },
      onEvent,
      onStatus,
    });
}

interface Cursor {
  sid: string;
  before: string;
  ts: number;
}

interface Part {
  sid: string;
  turns: Turn[];
}

interface History {
  sid: string | null;
  past: Part[];
  own: Turn[];
  win: Turn[];
  cover: string | null;
  cursor: Cursor | null;
  cleared: Turn[];
  more: boolean;
  paged: boolean;
}

const NO_HISTORY: History = { sid: null, past: [], own: [], win: [], cover: null, cursor: null, cleared: [], more: false, paged: false };

export function createChat(name: string, parts: ChatParts): Chat {
  const { ports, connection, outbox, ask, cache } = parts;
  const api = parts.from === undefined ? parts.api : sinceFork(parts.api, parts.from);
  const viewer = ports.newId();
  const listeners = new Set<() => void>();
  const shown = new Map<string, Turn>();
  const starts = new Map<string, number>();

  let live: Live = NOT_LIVE;
  let history: History = NO_HISTORY;
  let page: TranscriptPage | null = null;
  let savedAt: number | null = null;
  let caughtUp = false;
  let lost = false;
  let readError: string | null = null;
  let older: 'loading' | 'failed' | null = null;

  let opened = false;
  let seen = false;
  let streaming = false;
  let reading = false;
  let readAgain = false;
  let early = false;
  let between = false;
  let settles = 0;
  let failures = 0;
  let awaySince: number | null = null;
  let ahead: number | undefined;
  let cancelRead = () => {};
  let cancelWatch = () => {};
  let cancelFrame: (() => void) | null = null;
  let stops: (() => void)[] = [];

  const turnsOf = memo((from: History, _ended: EndedTurn[], _running: string | undefined): Turn[] => [
    ...(from.past.length ? from.past.flatMap(part => part.turns) : from.cleared),
    ...visible([...from.own, ...from.win]),
  ]);
  const answerOf = memo((turn: RunningTurn, startedAt: number): LiveAnswer => ({ id: turn.id, startedAt, steps: turn.steps }));
  const asksOf = memo((pending: PendingRequest[], secrets?: SecretCard[], problems?: ProblemCard[]) => ask.asks(pending, secrets, problems));
  const waitingOf = memo((inbox: InboxMessage[], taken: InboxMessage[], turns: Turn[]) =>
    [...taken, ...inbox].filter(message => !isTold(turns, message)),
  );
  const queuedOf = memo((waiting: InboxMessage[], jobs?: ScheduleJob[]): QueuedMessage[] => [
    ...waiting.map(({ id, text, at }): QueuedMessage => ({ id, text, at, from: 'inbox' })),
    ...queuedMessages(jobs ?? [], name),
  ]);
  const observe = memo((turns: Turn[], inbox: InboxMessage[], dropped: Dropped[], jobs?: ScheduleJob[], clock?: number) =>
    outbox.observe(name, { turns, inbox, dropped, ...(jobs && { jobs }), ...(clock !== undefined && { ahead: clock }) }),
  );

  const tasksOf = memo(workTasks);

  restore();
  let state = compose();

  const stream = parts.stream({ session: name, onEvent, onStatus, onClock });

  function restore(): void {
    const saved = cache.read(name);
    if (!saved || saved.value.turns?.some(turn => (turn.ts ?? 0) < (parts.from ?? 0))) return;
    page = saved.value;
    savedAt = saved.at;
    history = withPage(NO_HISTORY, saved.value);
  }

  function session(): Session | undefined {
    return connection.sessions().find(one => one.name === name);
  }

  function isBlocked(): boolean {
    return ['unpaired', 'app-too-old', 'server-too-old'].includes(connection.link());
  }

  function streams(): boolean {
    const mode = session()?.claude?.mode;
    return !session()?.claude || mode === 'chat';
  }

  function linkNow(): Link {
    const link = connection.link();
    if (link !== 'live' || live.up || !streams()) return link;
    if (session()?.claude?.state === 'ended') return link;
    return live.heard ? 'stale' : 'connecting';
  }

  function compose(): ChatState {
    const claude = session()?.claude;
    const link = linkNow();
    const turns = turnsOf(history, live.ended, live.turn?.id);
    const dash = connection.state();
    const jobs = dash?.claude?.schedule;
    const waiting = waitingOf(live.inbox, live.taken, turns);
    if (page && savedAt === null) {
      observe(turns, waiting, live.dropped, connection.link() === 'live' ? jobs : undefined, ahead);
      ahead = undefined;
    }
    const working = live.up ? live.state === 'working' || !!live.turn : claude?.state === 'working' && !streams();
    const known = ['live', 'stale'].includes(connection.link());
    const remembered = known && link !== 'live' && claude?.state === 'working';
    return {
      name,
      link,
      connected: connection.link() === 'live',
      loaded: page !== null,
      savedAt,
      caughtUp,
      slow: lost && connection.link() === 'live',
      error: live.error ?? readError,
      sessionId: page?.sessionId ?? null,
      cwd: page?.cwd ?? null,
      turns,
      older: olderState(),
      live: liveAnswer(turns),
      working: link === 'live' && working,
      remembered,
      since: (live.state === 'working' ? live.since : null) ?? live.turn?.startedAt ?? (streams() ? null : (claude?.since ?? null)),
      background: known && !(link === 'live' && working) && !remembered ? backgroundOf(claude) : null,
      tasks: link === 'live' && live.up ? tasksOf(live.tasks, live.stopTask, outbox.taskStops(name)) : NO_TASKS,
      toolRunning: link === 'live' && live.up && !!live.turn && toolsOf(live.turn.steps).some(tool => !tool.done),
      asks: asksOf(live.heard ? live.pending : pendingOf(claude?.ask), dash?.secrets, dash?.problems),
      queued: queuedOf(waiting, jobs),
      outbox: [
        ...SHARED_CHAT.undelivered(live, outbox.msgIds(name)).map(
          ({ msgId, text, at }): OutboxItem => ({ id: msgId, session: name, text, mode: 'now', state: 'dropped', at, error: null }),
        ),
        ...outbox.items(name),
      ],
    };
  }

  function olderState(): OlderState {
    if (!history.more) return 'none';
    return older ?? 'more';
  }

  function visible(turns: Turn[]): Turn[] {
    const held = heldOf(live);
    return turns.flatMap(turn => {
      if (turn.role !== 'assistant') return turn;
      if (held.some(one => isAnswerOf(one, turn))) return [];
      const before = shown.get(turn.id);
      if (held.length && before && hasGrown(before, turn)) return before;
      shown.set(turn.id, turn);
      return turn;
    });
  }

  function liveAnswer(turns: Turn[]): LiveAnswer | null {
    const front = live.ended[0] ?? live.turn;
    if (!front || between) return null;
    const startedAt = starts.get(front.id) ?? startAfter(turns, front.startedAt);
    starts.set(front.id, startedAt);
    return answerOf(front, startedAt);
  }

  function publish(): void {
    cancelFrame = null;
    const next = compose();
    if (between) {
      between = false;
      change();
    }
    if (sameState(state, next)) return;
    state = next;
    for (const fn of [...listeners]) fn();
  }

  function change(): void {
    if (opened) cancelFrame ??= ports.after(FRAME, publish);
  }

  function onEvent({ name: event, data }: SseEvent): Verdict {
    const parsed = liveEventOf(event, data);
    if (!parsed) return 'ok';
    const before = live;
    live = reduceLive(live, parsed, ports.now());
    if (live === before) return 'ok';
    joinTranscript();
    if (isTurning(parsed, before)) settleSoon();
    change();
    return parsed.ev === 'snapshot' && live.up ? 'live' : 'ok';
  }

  function onClock(next: number): void {
    ahead = next;
    change();
  }

  function isTurning(event: LiveEvent, before: Live): boolean {
    return event.ev === 'snapshot' || event.ev === 'result' || live.ended !== before.ended || live.taken !== before.taken;
  }

  function onStatus(status: FollowStatus): void {
    lost = status === 'offline';
    if (status === 'live') return;
    live = dropLive(live);
    if (status === 'unpaired') connection.retry();
    change();
  }

  function joinTranscript(): void {
    const { turn } = live;
    const held = heldOf(live).at(-1);
    if (!turn || !held) return;
    const parts = [...history.own, ...history.win].filter(one => isAnswerOf(held, one));
    if (!parts.some(one => turn.joined || shown.has(one.id))) return;
    for (const part of parts) shown.delete(part.id);
    const steps = arrange(parts.flatMap(one => one.steps ?? []), turn.text, toolsOf(turn.steps));
    live = { ...live, turn: { ...turn, steps, joined: false } };
  }

  function handOver(isFinal: (end: EndedTurn) => boolean): void {
    const turns = [...history.own, ...history.win];
    const grown = turns.filter(one => {
      const before = shown.get(one.id);
      return before && hasGrown(before, one);
    });
    const held = heldOf(live);
    const last = live.ended.findLastIndex((end, i) => {
      const answers = turns.filter(one => isAnswerOf(held[i]!, one));
      return isFinal(end) || wasCut(turns, held[i]!) || covers(answers.length ? answers : grown, end);
    });
    if (last < 0) return;
    for (const one of grown) shown.set(one.id, one);
    between ||= state.live !== null;
    live = { ...live, ended: live.ended.slice(last + 1) };
  }

  function dropTaken(isFinal: boolean): void {
    const taken = isFinal ? [] : live.taken.filter(message => !isTold(history.win, message));
    if (taken.length !== live.taken.length) live = { ...live, taken };
  }

  function isUnsettled(): boolean {
    const behind = !!live.sessionId && !!page?.sessionId && page.sessionId !== live.sessionId;
    return early || behind || live.ended.length > 0 || live.taken.length > 0;
  }

  function settleSoon(): void {
    settles = 0;
    void read();
  }

  function readIn(ms: number): void {
    cancelRead();
    cancelRead = ports.after(ms, () => void read());
  }

  async function read(): Promise<void> {
    if (!opened || awaySince !== null || isBlocked()) return;
    if (reading) {
      readAgain = true;
      return;
    }
    cancelRead();
    reading = true;
    readAgain = false;
    const reply = await readPage();
    reading = false;
    if (!opened) return;
    if (reply.ok) {
      failures = 0;
      readError = null;
    } else if (reply.failure === 'unpaired') connection.retry();
    else readError = reply.error;
    change();
    if (readAgain) return read();
    if (!reply.ok) return readIn(RETRIES[Math.min(failures++, RETRIES.length - 1)]!);
    const wait = isUnsettled() ? SETTLE_AFTER[settles] : undefined;
    if (wait !== undefined) settles++;
    readIn(wait ?? READ_EVERY);
  }

  async function readPage(): Promise<Reply<unknown>> {
    const reply = await api.transcript(name, { n: TURNS, ver: page?.ver ?? null });
    if (!reply.ok) return reply;
    const next = reply.data;
    const isNews = !next.same && !(next.noHooks && page);
    const { sid } = history;
    early = false;
    if (isNews && sid !== null && sidOf(next) !== sid) {
      early = live.up && live.turn?.sessionId === sid;
      if (early) return reply;
      const last = await api.past(name, { sid, before: '', ts: 0, n: OLDER_TURNS });
      if (!last.ok) return last;
      const ending = sidOf({ file: last.data.file, sessionId: sid }) === sid ? last.data.turns : [];
      const skipped = await readSkipped(sid, next, ending);
      if (!skipped.ok) return skipped;
      if (ending.length) history = withPage(history, { sessionId: sid, turns: ending, more: history.more || last.data.more });
      for (const part of skipped.data) history = withPage(history, { sessionId: part.sid, turns: part.turns, more: history.more });
      const over = [sid, ...skipped.data.map(part => part.sid)];
      if (live.turn && over.includes(live.turn.sessionId ?? '')) live = endTurn(live, Infinity);
      handOver(end => end.sessionId === null || over.includes(end.sessionId));
      dropTaken(true);
    }
    if (isNews) {
      history = withPage(history, next);
      page = next;
      cache.write(name, next, ports.now());
    }
    savedAt = null;
    caughtUp = true;
    const isLastTry = settles >= SETTLE_AFTER.length;
    joinTranscript();
    handOver(() => isLastTry);
    dropTaken(isLastTry);
    return reply;
  }

  async function readSkipped(sid: string, next: TranscriptPage, last: Turn[]): Promise<Reply<Part[]>> {
    const parts: Part[] = [];
    const seenTo = Math.max(0, ...[...history.past.flatMap(part => part.turns), ...history.own, ...history.win, ...last].map(turn => turn.ts ?? 0));
    let from: Cursor = { sid: sidOf(next), before: next.turns?.[0]?.id ?? '', ts: next.turns?.[0]?.ts ?? 0 };
    for (let i = 0; i < SKIPPED_PAGES && outbox.items(name).length; i++) {
      const reply = await api.past(name, { ...from, n: TURNS });
      if (!reply.ok) return reply;
      const turns = reply.data.turns.filter(turn => (turn.ts ?? 0) > seenTo);
      const first = turns[0];
      const part = sidOf({ file: reply.data.file, sessionId: from.sid });
      if (!first || part === sid) break;
      if (part !== sidOf(next)) {
        if (parts[0]?.sid === part) parts[0] = { sid: part, turns: [...turns, ...parts[0].turns] };
        else parts.unshift({ sid: part, turns });
      }
      from = { sid: part, before: first.id, ts: first.ts ?? 0 };
    }
    return { ok: true, status: 200, data: parts };
  }

  async function loadOlder(): Promise<void> {
    const from = oldestOf(history);
    if (!opened || older === 'loading' || !history.more || !from || isBlocked()) return;
    older = 'loading';
    change();
    const reply = await api.past(name, { ...from, n: OLDER_TURNS });
    older = reply.ok ? null : 'failed';
    const now = oldestOf(history);
    if (reply.ok && now?.sid === from.sid && now.before === from.before) history = withOlder(history, from, reply.data);
    change();
  }

  function watch(): void {
    cancelWatch();
    if (!opened || awaySince !== null) return;
    cancelWatch = ports.after(WATCH_EVERY, watch);
    if (isBlocked()) return;
    void api.watching(viewer, name, true);
    if (seen) return;
    seen = true;
    void api.claudeSeen(name).then(reply => {
      if (!reply.ok) seen = false;
    });
  }

  function leave(): void {
    cancelWatch();
    cancelRead();
    if (!isBlocked()) void api.watching(viewer, null, false);
  }

  function syncStream(): void {
    const wanted = opened && streams() && !isBlocked();
    if (wanted === streaming) return;
    streaming = wanted;
    if (wanted) stream.start();
    else {
      stream.stop();
      live = dropLive(endTurn(live, Infinity));
    }
  }

  let lastLink = connection.link();
  function onConnection(): void {
    const link = connection.link();
    const returned = link === 'live' && lastLink !== 'live';
    lastLink = link;
    syncStream();
    if (returned) {
      if (streaming && !live.up) stream.retry();
      if (page === null || savedAt !== null || readError !== null) void read();
      watch();
    }
    change();
  }

  function onPhase(phase: Phase): void {
    if (phase === 'background') {
      if (awaySince !== null) return;
      awaySince = ports.now();
      leave();
    } else if (awaySince !== null) {
      const away = ports.now() - awaySince;
      awaySince = null;
      if (away < 0 || away >= LINGER) live = dropLive(live);
      watch();
      settleSoon();
      change();
    }
  }

  return {
    state: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    open() {
      if (opened) return;
      opened = true;
      seen = false;
      awaySince = ports.phase.current() === 'background' ? ports.now() : null;
      stops = [
        connection.subscribe(onConnection),
        ports.phase.onChange(onPhase),
        outbox.subscribe(changed => {
          if (changed === name) change();
        }),
      ];
      lastLink = connection.link();
      state = compose();
      change();
      syncStream();
      watch();
      settleSoon();
    },
    close() {
      if (!opened) return;
      if (awaySince === null) leave();
      opened = false;
      caughtUp = false;
      for (const stop of stops) stop();
      stops = [];
      if (streaming) stream.stop();
      streaming = false;
      live = dropLive(live);
      cancelFrame?.();
      cancelFrame = null;
      state = compose();
    },
    older: loadOlder,
    send: (text, mode) => outbox.send(name, text, mode),
    stop: async () => done(await outbox.stop(name)),
    answer: (rid, decision, answers, message, scope, use) => ask.answer({ session: name, rid, decision, answers, message, scope, use }),
    dequeue: async id => done(await outbox.removeQueued(name, id)),
    sendQueued: async id => done(await outbox.sendQueued(name, id)),
  };
}

function sinceFork(api: ChatApi, from: number): ChatApi {
  const own = (turns: Turn[]) => turns.filter(turn => (turn.ts ?? 0) >= from);
  return {
    ...api,
    async transcript(session, options) {
      const reply = await api.transcript(session, options);
      if (!reply.ok || !reply.data.turns) return reply;
      const turns = own(reply.data.turns);
      if (turns.length === reply.data.turns.length) return reply;
      return { ...reply, data: { ...reply.data, turns, total: turns.length, more: false, past: false } };
    },
    async past(session, cursor) {
      const reply = await api.past(session, cursor);
      if (!reply.ok) return reply;
      const turns = own(reply.data.turns);
      return { ...reply, data: { ...reply.data, turns, more: reply.data.more && turns.length === reply.data.turns.length } };
    },
  };
}

function withPage(history: History, page: TranscriptPage): History {
  const sid = sidOf(page);
  const known = new Map([...history.own, ...history.win].map(turn => [turn.id, turn]));
  const turns = (page.turns ?? []).map(turn => {
    const held = known.get(turn.id);
    return held?.h !== undefined && held.h === turn.h ? held : turn;
  });
  const cleared = page.past && !turns.length ? [divider(sid, undefined)] : [];
  const fresh = { ...NO_HISTORY, sid, win: turns, cleared, more: (page.total ?? 0) > turns.length || !!page.more || !!page.past };
  if (history.sid === null) return fresh;
  if (history.sid !== sid) {
    if (history.past.some(part => part.sid === sid) || turns.some(turn => known.has(turn.id))) return fresh;
    const was = [...history.own, ...history.win];
    const past = was.length ? [...history.past, { sid: history.sid, turns: [...was, divider(sid, turns[0])] }] : history.past;
    return { ...history, sid, past, own: [], win: turns, cover: null, cleared, more: history.paged || past.length ? history.more : fresh.more };
  }
  const win = history.cover !== null && turns[0]?.id === history.cover ? turns.slice(1) : turns;
  const all = [...history.own, ...history.win];
  const at = win[0] ? all.findIndex(turn => turn.id === win[0]!.id) : -1;
  if (at < 0 && all.length) return fresh;
  return { ...history, own: all.slice(0, Math.max(0, at)), win, more: history.paged || history.past.length ? history.more : fresh.more };
}

function oldestOf(history: History): Cursor | null {
  if (history.cursor) return history.cursor;
  const part = history.past[0];
  const first = part ? part.turns[0] : (history.own[0] ?? history.win[0]);
  const sid = part?.sid ?? history.sid;
  return sid ? { sid, before: first?.id ?? '', ts: first?.ts ?? 0 } : null;
}

function withOlder(history: History, from: Cursor, page: PastPage): History {
  const first = page.turns[0];
  if (!first) return { ...history, more: false, paged: true };
  const sid = sidOf({ file: page.file, sessionId: from.sid });
  const known = new Set([...history.past.flatMap(part => part.turns), ...history.own, ...history.win].map(turn => turn.id));
  const replaces = !!page.cover && !history.past.length && history.win.length > 1 && history.win[0]?.id === from.before;
  const turns = (page.cover && !replaces ? page.turns.slice(0, -1) : page.turns).filter(turn => !known.has(turn.id));
  const next: History = { ...history, more: page.more, paged: true, cursor: { sid, before: first.id, ts: first.ts ?? 0 } };
  if (replaces) Object.assign(next, { win: history.win.slice(1), cover: from.before });
  const part = history.past[0];
  if (!part && sid === history.sid) return { ...next, own: [...turns, ...history.own] };
  if (part?.sid === sid) return { ...next, past: [{ sid, turns: [...turns, ...part.turns] }, ...history.past.slice(1)] };
  if (!turns.length) return next;
  const after = part ?? { sid: history.sid ?? '', turns: [...history.own, ...next.win] };
  return { ...next, past: [{ sid, turns: [...turns, divider(after.sid, after.turns[0])] }, ...history.past] };
}

function divider(sid: string, first: Turn | undefined): Turn {
  return { id: `new-${sid}`, role: 'event', status: 'cleared', newConversation: true, text: 'New conversation', ts: first?.ts ?? null };
}

function startAfter(turns: Turn[], startedAt: number): number {
  const last = turns.findLast(turn => turn.role === 'assistant' && (turn.ts ?? 0) < startedAt);
  return Math.max(startedAt, (last?.ts ?? 0) + HIDDEN_BEFORE_LIVE + 1);
}

function sidOf({ file, sessionId }: Pick<TranscriptPage, 'file' | 'sessionId'>): string {
  return file ? file.split('/').at(-1)!.replace(/\.jsonl$/, '') : (sessionId ?? '');
}

function hasGrown(before: Turn, after: Turn): boolean {
  const steps = after.steps ?? [];
  const had = before.steps ?? [];
  const last = steps.at(-1);
  const hadLast = had.at(-1);
  return steps.length > had.length || (last?.k === 'text' && hadLast?.k === 'text' && last.text.length > hadLast.text.length);
}

function isTold(turns: Turn[], message: InboxMessage): boolean {
  const text = message.text.trim();
  return turns.some(turn => {
    if (turn.role !== 'user' || !turn.text || (turn.ts ?? 0) < message.at - CLOCK_SLACK) return false;
    const told = turn.text.trim();
    return told === text || (told.endsWith('…') && told.length > 4_000 && text.startsWith(told.slice(0, -1)));
  });
}

function pendingOf(request: PendingRequest | null | undefined): PendingRequest[] {
  return request ? [request] : [];
}

function done(result: ActionResult): void {
  if (!result.ok) throw new Error(result.error);
}

function memo<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  let last: { args: A; value: R } | null = null;
  return (...args) => {
    if (!last?.args.every((arg, i) => arg === args[i])) last = { args, value: fn(...args) };
    return last!.value;
  };
}

const COMPARED: (keyof ChatState)[] = ['outbox', 'asks', 'queued', 'tasks'];

function sameState(a: ChatState, b: ChatState): boolean {
  return (Object.keys(b) as (keyof ChatState)[]).every(
    key => a[key] === b[key] || (COMPARED.includes(key) && JSON.stringify(a[key]) === JSON.stringify(b[key])),
  );
}
