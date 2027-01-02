import { API } from './contract';
import type {
  ChatTarget,
  HttpRequest,
  HttpResponse,
  InboxMessage,
  LiveEvent,
  LiveTask,
  PendingRequest,
  Ports,
  Runtime,
  PlanAuto,
  ScheduleJob,
  Server,
  Session,
  SnapshotEvent,
  Step,
  ToolDetail,
  ToolStep,
  Turn,
} from './contract';
import { DEV_ROOT, HOME, MODEL, REPLIES, demoProjects, foldedSteps, historyOf, seedChats } from './demo/data';
import type { Beat, Call, SeedAsk, SeedChat } from './demo/data';
import { detailOf, planId, seedPlans, summaryOf, type SeedPlan } from './demo/plans';
import { STATS_MS, historyAt, statsAt } from './demo/stats';
import { usageAt } from './demo/usage';
import SHARED_CHAT from './shared-chat.cjs';

export const DEMO_SERVER: Server = { url: 'https://demo.invalid', token: 'demo', deviceId: 'demo', name: 'Demo' };

export const DELTA_MS = 40;
export const TOOL_MS = 700;

const DELTA_CHARS = 9;
const EVENTS_PING = 20_000;
const LIVE_PING = 15_000;
const NEXT_MS = 300;
const VERSION = 'demo';
const CLAUDE_VERSION = '9.9.9';
const DICTATED = 'Add a test for the empty list.';
const NOT_STARTED = () => {};

export interface Demo {
  ports: Ports;
  close(): void;
}

export type DemoBase = Pick<Ports, 'now' | 'after' | 'newId' | 'phase'>;

type Body = Record<string, unknown>;
type Reply = [status: number, body: object];

interface Stream {
  send(name: string, data: unknown): void;
  close(): void;
  response: HttpResponse;
}

interface Run {
  id: string;
  startedAt: number;
  steps: Step[];
  ops: [wait: number, act: () => void][];
  tasks: LiveTask[];
  cancel: () => void;
}

interface Room {
  name: string;
  sessionId: string;
  turns: Turn[];
  run: Run | null;
  pending: PendingRequest[];
  ask: SeedAsk | null;
  inbox: InboxMessage[];
  streams: Set<Stream>;
  revision: number;
}

export function createDemo(base: DemoBase): Demo {
  const timers = new Set<() => void>();
  const streams = new Set<Stream>();
  const watchers = new Set<Stream>();
  const rooms = new Map<string, Room>();
  const extras = new Map<string, Pick<Call, 'out' | 'hunk'>>();
  const kv = new Map<string, string>();
  const startedAt = base.now();
  let server: Server | null = DEMO_SERVER;
  let closed = false;
  let seq = 1;
  let count = 0;
  let replies = 0;

  const later = (ms: number, fn: () => void) => {
    const stop = base.after(ms, () => {
      timers.delete(cancel);
      fn();
    });
    const cancel = () => {
      timers.delete(cancel);
      stop();
    };
    timers.add(cancel);
    return cancel;
  };
  const nextId = (prefix: string) => `demo-${prefix}-${++count}`;

  const stepOf = ({ out, hunk, ...call }: Call, id: string, done: boolean): ToolStep => {
    extras.set(id, { out, hunk });
    return { k: 'tool', id, done, ...call };
  };
  const stepsOf = (beats: Beat[], id: string): Step[] =>
    beats.map((beat, i) => (typeof beat === 'string' ? { k: 'text', text: beat } : stepOf(beat, `${id}-tool-${i}`, true)));

  const sessions: Session[] = [];
  const asides: Session[] = [];
  const sides: NonNullable<Runtime['sides']> = {};
  const plans = seedPlans(startedAt);
  const archive = new Map<string, { plan: SeedPlan; at: number }>();
  const jobs: ScheduleJob[] = [];
  const runs: Record<string, PlanAuto> = {};
  const dash = {
    host: { version: VERSION, hostname: 'demo', home: HOME, devRoot: DEV_ROOT, startedAt, accounts: ['personal'] },
    settings: { serverName: 'Demo', accountLabels: { personal: 'Personal' } },
    projects: demoProjects(),
    runtime: { ts: startedAt, sessions, sides },
    claude: { ...usageAt(startedAt), schedule: jobs, planAuto: runs },
  };

  const publish = (path: (string | number)[], value: unknown) => {
    seq++;
    for (const stream of watchers) stream.send('patch', { from: seq - 1, to: seq, ops: [[path, value]] });
  };
  const sessionOf = (name: string) => [...sessions, ...asides].find(one => one.name === name);
  const update = (room: Room, change: Partial<NonNullable<Session['claude']>>) => {
    const index = sessions.findIndex(one => one.name === room.name);
    const claude = sessionOf(room.name)?.claude;
    if (!claude) return;
    Object.assign(claude, { lastEventAt: base.now() }, change);
    if (index >= 0) publish(['runtime', 'sessions', index, 'claude'], claude);
  };
  const publishJobs = () => publish(['claude', 'schedule'], jobs);

  const emit = (room: Room, event: LiveEvent) => {
    for (const stream of room.streams) stream.send(event.ev, event);
  };
  const emitInbox = (room: Room) => {
    emit(room, { ev: 'inbox', inbox: [...room.inbox] });
    update(room, { inbox: room.inbox.length });
  };

  const textOf = (steps: Step[]) => steps.flatMap(step => (step.k === 'text' ? [step.text] : [])).join('\n\n');
  const toolsOf = (steps: Step[]) => steps.filter(step => step.k === 'tool');

  const addRoom = (name: string, project: string | null, cwd: string, label: string, turns: Turn[], list = sessions): Room => {
    const sessionId = `demo-${name}`;
    const room: Room = { name, sessionId, turns, run: null, pending: [], ask: null, inbox: [], streams: new Set(), revision: 1 };
    const prompts = turns.filter(turn => turn.role === 'user').map(turn => turn.text ?? '');
    const since = turns.at(-1)?.ts ?? base.now();
    rooms.set(name, room);
    list.push({
      name,
      project,
      label: '',
      current: 'claude',
      managed: false,
      running: true,
      attached: false,
      cwd,
      created: since,
      activity: since,
      startedAt: since,
      exitCode: null,
      ports: [],
      cpu: 0,
      mem: 0,
      claude: {
        state: 'idle',
        since,
        needsYou: false,
        unseen: false,
        doneAt: 0,
        seenAt: 0,
        lastEventAt: since,
        label,
        firstPrompt: prompts[0] ?? '',
        lastPrompt: prompts.at(-1) ?? '',
        model: MODEL,
        effort: 'medium',
        version: CLAUDE_VERSION,
        account: 'personal',
        mode: 'chat',
        sessionId,
        cwd,
        projects: project ? [project] : [],
        ask: null,
        inbox: 0,
        ctx: { used: 24_000, window: 200_000 },
      },
    });
    return room;
  };

  const startRun = (room: Room): Run => {
    const since = base.now();
    const run: Run = { id: nextId('answer'), startedAt: since, steps: [], ops: [], tasks: [], cancel: NOT_STARTED };
    room.run = run;
    room.revision++;
    update(room, { state: 'working', since, needsYou: false, unseen: false, ask: null, interrupted: false, status: undefined, limitText: null });
    emit(room, { ev: 'state', state: 'working', since });
    return run;
  };

  const addText = (room: Room, run: Run, text: string) => {
    const last = run.steps.at(-1);
    if (last?.k === 'text') run.steps = [...run.steps.slice(0, -1), { ...last, text: last.text + text }];
    else run.steps = [...run.steps, { k: 'text', text }];
    room.revision++;
  };

  const finishTool = (room: Room, run: Run, id: string, change: Partial<ToolStep> = {}) => {
    run.steps = run.steps.map(step => (step.k === 'tool' && step.id === id ? { ...step, done: true, ...change } : step));
    room.revision++;
    emit(room, { ev: 'tool-done', id, error: !!change.error });
  };

  const queueBeats = (room: Room, run: Run, beats: Beat[]) => {
    for (const beat of beats) {
      if (typeof beat === 'string') {
        const chars = Array.from(beat);
        for (let at = 0; at < chars.length; at += DELTA_CHARS) {
          const text = chars.slice(at, at + DELTA_CHARS).join('');
          run.ops.push([
            DELTA_MS,
            () => {
              const newBlock = at === 0 && textOf(run.steps) !== '';
              if (newBlock) emit(room, { ev: 'block' });
              if (newBlock && run.steps.at(-1)?.k === 'text') run.steps = [...run.steps, { k: 'text', text: '' }];
              addText(room, run, text);
              emit(room, { ev: 'delta', text });
            },
          ]);
        }
      } else {
        const id = nextId('tool');
        run.ops.push([
          TOOL_MS,
          () => {
            const step = stepOf(beat, id, false);
            run.steps = [...run.steps, step];
            room.revision++;
            emit(room, { ev: 'tool', id, name: step.name, what: step.what, at: base.now() });
          },
        ]);
        run.ops.push([TOOL_MS, () => finishTool(room, run, id)]);
      }
    }
  };

  const play = (room: Room, run: Run) => {
    const next = run.ops.shift();
    if (!next) return finish(room, run, false);
    const [wait, act] = next;
    run.cancel = later(wait, () => {
      act();
      play(room, run);
    });
  };

  const answerPlan = (plan: SeedPlan | undefined, qid: string) => {
    if (!plan?.waiting.some(question => question.id === qid)) return false;
    plan.waiting = plan.waiting.filter(question => question.id !== qid);
    for (const task of plan.phases.flatMap(phase => phase.tasks)) {
      if (task.status === 'blocked' && !plan.waiting.some(question => question.blocks.includes(task.id))) task.status = 'todo';
    }
    plan.mtime = base.now();
    for (const stream of watchers) stream.send('plan', { id: planId(plan), mtime: plan.mtime, removed: false });
    return true;
  };

  const finish = (room: Room, run: Run, interrupted: boolean) => {
    run.cancel();
    for (const [, topic, qid] of interrupted ? [] : (room.turns.at(-1)?.text ?? '').matchAll(/^> Plan (\S+), (q\d+): /gm)) answerPlan(plans.find(plan => plan.topic === topic), qid!);
    const now = base.now();
    const ms = now - run.startedAt;
    const steps = run.steps.map(step => (step.k === 'tool' && !step.done ? { ...step, stale: true } : step));
    if (steps.length) {
      const end = interrupted ? { steps, stopped: ms } : { steps: foldedSteps(steps), dur: ms, answered: true };
      room.turns.push({ id: run.id, role: 'assistant', ts: run.startedAt, model: MODEL, ...end });
    }
    if (interrupted) room.turns.push({ id: nextId('event'), role: 'event', ts: now, text: 'Interrupted by you', status: 'interrupted' });
    for (const request of room.pending) emit(room, { ev: 'resolved', rid: request.rid });
    if (run.tasks.length) emit(room, { ev: 'tasks', tasks: [] });
    Object.assign(room, { run: null, pending: [], ask: null });
    room.revision++;
    emit(room, {
      ev: 'result',
      subtype: interrupted ? 'error_during_execution' : 'success',
      reason: interrupted ? 'aborted_streaming' : 'completed',
      ms,
      tools: toolsOf(steps).length,
      text: textOf(steps),
      truncated: false,
      isError: false,
      end: 'turn',
      interrupted,
    });
    emit(room, { ev: 'state', state: 'idle', since: now });
    const unseen = !interrupted;
    update(room, { state: 'needs-you', since: now, needsYou: unseen, unseen, doneAt: now, ask: null, interrupted, status: undefined });
    later(NEXT_MS, () => takeNext(room));
  };

  const take = (room: Room) => {
    const message = room.inbox.shift();
    if (!message) return;
    room.turns.push({ id: nextId('user'), role: 'user', ts: base.now(), text: message.text });
    room.revision++;
    emitInbox(room);
    update(room, { lastPrompt: message.text });
    const run = startRun(room);
    queueBeats(room, run, REPLIES[replies++ % REPLIES.length]!);
    play(room, run);
  };

  const say = (room: Room, text: string): string => {
    const id = nextId('message');
    room.inbox.push({ id, text, at: base.now() });
    emitInbox(room);
    if (!room.run) take(room);
    return id;
  };

  const takeNext = (room: Room) => {
    if (room.run) return;
    if (room.inbox.length) return take(room);
    const job = jobs.find(one => one.session === room.name && one.state === 'waiting');
    if (!job) return;
    Object.assign(job, { state: 'sent', sentAt: base.now(), idx: job.prompts.length });
    publishJobs();
    say(room, job.prompts.filter((prompt, i) => i > 0 || prompt !== '/clear' || job.prompts.length === 1).join('\n\n'));
  };

  const seedRoom = (seed: SeedChat) => {
    const room = addRoom(seed.name, seed.project, `${DEV_ROOT}/${seed.project}`, seed.label, historyOf(seed, startedAt, stepsOf));
    const since = startedAt - seed.minutesAgo * 60_000;
    sessionOf(seed.name)!.load = seed.load;
    if (!seed.run) {
      update(room, { state: seed.unseen ? 'needs-you' : 'idle', since, lastEventAt: since, needsYou: !!seed.unseen, unseen: !!seed.unseen, ...seed.claude });
      return;
    }
    const tasks = (seed.run.tasks ?? []).map(task => ({ ...task, startedAt: since }));
    const run: Run = { id: `${seed.name}-run`, startedAt: since, steps: stepsOf(seed.run.before, `${seed.name}-run`), ops: [], tasks, cancel: NOT_STARTED };
    room.run = run;
    const { ask } = seed.run;
    if (ask) {
      run.steps.push(stepOf(ask.call, `${seed.name}-run-ask`, false));
      const request: PendingRequest = { ...ask.request, rid: `${seed.name}-request`, at: since };
      Object.assign(room, { ask, pending: [request] });
      update(room, { state: 'permission', since, lastEventAt: since, needsYou: true, ask: request });
    } else if (seed.quiet) {
      update(room, { state: 'working', since, lastEventAt: since, status: { key: 'working', since, agents: 0, commands: 0, quietSince: since } });
    } else {
      queueBeats(room, run, seed.run.then);
      update(room, { state: 'working', since, lastEventAt: since });
    }
  };

  const snapshotOf = (room: Room): SnapshotEvent => {
    const { run } = room;
    return {
      ev: 'snapshot',
      v: 4,
      sessionId: room.sessionId,
      state: run ? 'working' : 'idle',
      since: run?.startedAt ?? sessionOf(room.name)?.claude?.since ?? null,
      turn: run && {
        startedAt: run.startedAt,
        text: textOf(run.steps),
        tools: toolsOf(run.steps).map(({ id, name, what, done, error }) => ({ id, name, what, done, error, at: run.startedAt })),
      },
      pending: [...room.pending],
      inbox: [...room.inbox],
      rate: null,
      ctx: sessionOf(room.name)?.claude?.ctx ?? null,
      model: MODEL,
      effort: 'medium',
      error: null,
      stale: false,
      tasks: run?.tasks ?? [],
      stopTask: true,
      lastResult: null,
    };
  };

  const openStream = (signal: AbortSignal | undefined, pingMs: number, onClose: (stream: Stream) => void): Stream => {
    const encoder = new TextEncoder();
    const queue: Uint8Array[] = [];
    let wake = () => {};
    let done = false;
    let cancelPing = () => {};
    const write = (name: string, data: string) => {
      if (done) return;
      queue.push(encoder.encode(`event: ${name}\ndata: ${data}\n\n`));
      wake();
    };
    const ping = () => {
      cancelPing = later(pingMs, () => {
        write('ping', '1');
        ping();
      });
    };
    const close = () => {
      if (done) return;
      done = true;
      cancelPing();
      streams.delete(stream);
      onClose(stream);
      wake();
    };
    async function* chunks() {
      try {
        while (!done || queue.length) {
          const chunk = queue.shift();
          if (chunk) yield chunk;
          else await new Promise<void>(resolve => (wake = resolve));
        }
        throw new Error('The stream was closed');
      } finally {
        close();
      }
    }
    const stream: Stream = {
      send: (name, data) => write(name, JSON.stringify(data)),
      close,
      response: { status: 200, headers: { 'content-type': 'text/event-stream' }, text: async () => '', stream: chunks },
    };
    streams.add(stream);
    signal?.addEventListener('abort', close);
    ping();
    return stream;
  };

  const events = (signal?: AbortSignal): HttpResponse => {
    let cancelStats = () => {};
    const stream = openStream(signal, EVENTS_PING, one => {
      cancelStats();
      watchers.delete(one);
    });
    const measure = () => {
      cancelStats = later(STATS_MS, () => {
        stream.send('stats', statsAt(base.now(), startedAt));
        measure();
      });
    };
    stream.send('state', { ...dash, seq });
    stream.send('history', historyAt(base.now(), startedAt));
    stream.send('stats', statsAt(base.now(), startedAt));
    measure();
    watchers.add(stream);
    return stream.response;
  };

  const live = (room: Room, signal?: AbortSignal): HttpResponse => {
    const stream = openStream(signal, LIVE_PING, one => room.streams.delete(one));
    stream.send('snapshot', snapshotOf(room));
    room.streams.add(stream);
    const { run } = room;
    if (run && !room.ask && run.cancel === NOT_STARTED) play(room, run);
    return stream.response;
  };

  const hashOf = (turn: Turn) => {
    const text = JSON.stringify(turn);
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
    return (hash >>> 0).toString(36);
  };
  const hashed = (turns: Turn[]) => turns.map(turn => ({ ...turn, h: hashOf(turn) }));
  const allTurns = ({ turns, run }: Room): Turn[] =>
    run?.steps.length ? [...turns, { id: run.id, role: 'assistant', ts: run.startedAt, steps: run.steps, model: MODEL }] : turns;
  const fileOf = (room: Room) => `${HOME}/.claude/projects/demo/${room.sessionId}.jsonl`;
  const limit = (query: URLSearchParams) => Math.min(200, Math.max(1, Number(query.get('n')) || 40));

  const transcript = (name: string, query: URLSearchParams): Reply => {
    const room = rooms.get(name);
    const turns = room ? allTurns(room) : [];
    const nothing = { total: 0, turns: [], size: 0, mtime: 0, pending: null, empty: true, sig: 'empty' };
    if (!room) return [200, { ...nothing, touched: [], cwd: null, sessionId: null, noHooks: true }];
    const n = limit(query);
    const ver = `${room.revision}:${n}`;
    if (query.get('v') === ver) return [200, { same: true }];
    const waiting = room.run && toolsOf(room.run.steps).findLast(step => !step.done);
    const page = turns.length
      ? {
          total: turns.length,
          turns: hashed(turns.slice(-n)),
          size: room.revision,
          mtime: base.now(),
          pending: waiting?.what ?? null,
          since: room.run?.startedAt ?? null,
          more: false,
          sig: ver,
        }
      : nothing;
    return [200, { ...page, touched: [], cwd: sessionOf(name)?.cwd ?? null, sessionId: room.sessionId, file: fileOf(room), past: false, ver }];
  };

  const past = (name: string, query: URLSearchParams): Reply => {
    const room = rooms.get(name);
    if (!room) return [200, { turns: [], more: false }];
    const turns = allTurns(room);
    const before = query.get('before');
    const found = before ? turns.findIndex(turn => turn.id === before) : turns.length;
    const end = Math.max(0, found);
    const start = Math.max(0, end - limit(query));
    return [200, { turns: hashed(turns.slice(start, end)), more: start > 0, cover: false, cut: false, file: fileOf(room) }];
  };

  const toolDetail = (query: URLSearchParams): Reply => {
    const id = query.get('id') ?? '';
    const step = [...rooms.values()]
      .flatMap(room => allTurns(room).flatMap(turn => turn.steps ?? []))
      .find(one => one.k === 'tool' && one.id === id);
    if (step?.k !== 'tool') return [404, { error: 'tool call not found' }];
    const { out, hunk } = extras.get(id) ?? {};
    const head: ToolDetail = { id, name: step.name, done: !!step.done, error: !!step.error };
    if (step.name === 'Bash') return [200, { ...head, cmd: step.cmd, desc: step.desc, out: step.done && !step.error ? out : '' }];
    if (hunk) return [200, { ...head, file: step.file, hunks: [{ o: 1, n: 1, lines: hunk }], more: false }];
    if (step.qs) {
      const room = [...rooms.values()].find(one => one.ask && one.run?.steps.some(other => other.k === 'tool' && other.id === id));
      const questions = room?.ask?.request.questions ?? [];
      const qa = step.qs.map((q, i) => ({ q, a: step.answers?.[i] ?? '', opts: questions[i]?.options.map(option => option.label) ?? [] }));
      return [200, { ...head, qa }];
    }
    return [200, { ...head, input: JSON.stringify({ file_path: step.file, pattern: step.pattern }, null, 2), out: '' }];
  };

  const settle = (room: Room, request: PendingRequest, decision: 'allow' | 'deny', answers?: Record<string, string>) => {
    const { ask, run } = room;
    if (!ask || !run) return;
    Object.assign(room, { ask: null, pending: [] });
    emit(room, { ev: 'resolved', rid: request.rid });
    update(room, { state: 'working', needsYou: false, ask: null });
    const step = toolsOf(run.steps).at(-1)!;
    const given = step.qs && answers ? { answers: step.qs.map(q => answers[q] ?? '') } : {};
    run.ops.push([TOOL_MS, () => finishTool(room, run, step.id, { error: decision === 'deny', ...given })]);
    queueBeats(room, run, decision === 'allow' ? ask.allowed : ask.denied);
    play(room, run);
  };

  const interrupt = (room: Room) => {
    if (room.run) finish(room, room.run, true);
  };

  const createChat = (body: Body): Reply => {
    const target = body.target as ChatTarget | undefined;
    const project = dash.projects.find(one => (target?.kind === 'project' ? one.id === target.id : one.path === body.cwd));
    const cwd = typeof body.cwd === 'string' ? body.cwd : (project?.path ?? DEV_ROOT);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const room = addRoom(nextId('chat').replace('demo', 'claude'), project?.id ?? null, cwd, text.slice(0, 60) || 'New chat', []);
    publish(['runtime', 'sessions'], sessions);
    if (text) say(room, text);
    const made = { ok: true, name: room.name, sessionId: room.sessionId, cwd, account: 'personal' };
    return [200, text ? { ...made, sent: true } : { ...made, empty: true }];
  };

  const openSide = (body: Body): Reply => {
    const parent = rooms.get(String(body.session));
    const from = sessions.find(one => one.name === parent?.name);
    if (!parent || !from) return [404, { ok: false, error: 'unknown session' }];
    const open = asides.find(one => one.claude?.side === parent.name);
    if (open) return [200, { ok: true, name: open.name, existed: true }];
    const name = nextId('side').replace('demo', 'claude');
    const cwd = from.cwd ?? DEV_ROOT;
    const at = base.now();
    const room = addRoom(name, from.project ?? null, cwd, 'Side chat', [...allTurns(parent)], asides);
    update(room, { side: parent.name });
    later(NEXT_MS, () => {
      if (!rooms.has(name)) return;
      sides[parent.name] = { name, at };
      publish(['runtime', 'sides'], sides);
    });
    return [200, { ok: true, name, sessionId: room.sessionId, cwd, account: 'personal' }];
  };

  const endChat = (name: string) => {
    const room = rooms.get(name);
    if (!room) return;
    room.run?.cancel();
    Object.assign(room, { run: null, inbox: [] });
    emit(room, { ev: 'gone', forgotten: true });
    for (const stream of [...room.streams]) stream.close();
    rooms.delete(name);
    const parent = sessionOf(name)?.claude?.side;
    for (const list of [sessions, asides]) list.splice(0, list.length, ...list.filter(one => one.name !== name));
    jobs.splice(0, jobs.length, ...jobs.filter(job => job.session !== name));
    if (parent) delete sides[parent];
    else publish(['runtime', 'sessions'], sessions);
    publish(['runtime', 'sides'], sides);
    const side = asides.find(one => one.claude?.side === name);
    if (side) endChat(side.name);
  };

  const inChat = (body: Body, act: (room: Room) => Reply): Reply => {
    const room = rooms.get(String(body.session));
    return room ? act(room) : [404, { ok: false, error: 'not a chat session' }];
  };

  const waitingJob = (id: unknown) => jobs.findIndex(job => job.id === id && job.state === 'waiting');

  const reads: Record<string, (arg: string, query: URLSearchParams) => Reply> = {
    version: () => [200, { v: VERSION, deviceCache: false, api: API, apiMin: 1 }],
    transcript: (name, query) => transcript(name, query),
    'transcript-past': (name, query) => past(name, query),
    'transcript-tool': (_, query) => toolDetail(query),
    plans: () => {
      const archived = [...archive].map(([id, { plan, at }]) => ({ ...summaryOf(plan), id, archived: new Date(at).toISOString(), status: 'done', now: null }));
      return [200, { plans: [...plans.map(summaryOf).sort((a, b) => b.mtime - a.mtime), ...archived], requests: [] }];
    },
    plan: id => {
      const plan = plans.find(one => planId(one) === id);
      return plan ? [200, detailOf(plan)] : [404, { error: 'no such plan' }];
    },
    tree: () => [200, { path: '', entries: [] }],
    'locate-file': () => [404, { error: 'The demo has no files to show' }],
    glance: name => {
      if (!rooms.has(name)) return [404, { error: 'no such chat' }];
      const run = rooms.get(name)!.run;
      const done = run ? toolsOf(run.steps).map(step => step.what ?? step.name) : [];
      return [200, { now: done.at(-1) ?? null, nowAt: run?.startedAt ?? null, steps: done.slice(-4, -1), turnAt: run?.startedAt ?? null, agents: [], commands: run?.tasks.map(task => ({ what: task.description, at: task.startedAt })) ?? [], servers: [] }];
    },
  };

  const writes: Record<string, (body: Body, query: URLSearchParams, size: number) => Reply> = {
    pair: () => [200, { ok: true, id: DEMO_SERVER.deviceId, token: DEMO_SERVER.token }],
    send: body =>
      inChat(body, room => {
        const text = String(body.text ?? '');
        return text.trim() ? [200, { ok: true, id: say(room, text) }] : [400, { ok: false, error: 'empty message' }];
      }),
    schedule: body =>
      inChat(body, room => {
        const prompts = Array.isArray(body.prompts) ? body.prompts.filter(one => typeof one === 'string' && one.trim() !== '') : [];
        if (!prompts.length) return [400, { ok: false, error: 'empty message' }];
        const now = base.now();
        const job: ScheduleJob = { id: nextId('job'), session: room.name, at: now, prompts, idx: 0, createdAt: now, state: 'waiting', sentAt: 0, whenFree: true };
        jobs.push(job);
        publishJobs();
        later(NEXT_MS, () => takeNext(room));
        return [200, { ok: true, job: { ...job } }];
      }),
    'schedule-now': body => {
      const job = jobs[waitingJob(body.id)];
      const room = job && rooms.get(job.session);
      if (!job || !room) return [409, { ok: false, error: 'that message is not in the queue' }];
      jobs.splice(jobs.indexOf(job), 1);
      publishJobs();
      return [200, { ok: true, id: say(room, job.prompts.join('\n\n')) }];
    },
    'schedule-remove': body => {
      const index = waitingJob(body.id);
      if (index < 0) return [409, { ok: false, error: 'that message is not in the queue' }];
      jobs.splice(index, 1);
      publishJobs();
      return [200, { ok: true }];
    },
    key: body =>
      inChat(body, room => {
        if (body.key !== 'esc') return [400, { error: 'chat sessions only take esc (stop)' }];
        interrupt(room);
        return [200, { ok: true }];
      }),
    'hl-task-stop': body =>
      inChat(body, room => {
        const { run } = room;
        if (!run?.tasks.some(task => task.id === body.id)) return [409, { ok: false, error: 'that task is not running' }];
        run.tasks = run.tasks.filter(task => task.id !== body.id);
        emit(room, { ev: 'tasks', tasks: run.tasks });
        return [200, { ok: true }];
      }),
    'hl-answer': body =>
      inChat(body, room => {
        const request = room.pending.find(one => one.rid === body.rid);
        const { decision } = body;
        if (!request || (decision !== 'allow' && decision !== 'deny')) return [409, { ok: false, error: 'no such request' }];
        settle(room, request, decision, body.answers as Record<string, string> | undefined);
        return [200, { ok: true }];
      }),
    'chat-new': createChat,
    'side-open': openSide,
    'claude-long-dismiss': body =>
      inChat(body, room => {
        update(room, { long: undefined });
        return [200, { ok: true }];
      }),
    stop: body => {
      endChat(String(body.session));
      return [200, { ok: true }];
    },
    'plan-answer': body => {
      const plan = plans.find(one => planId(one) === body.id);
      if (!plan) return [404, { ok: false, error: 'no such plan' }];
      if (!String(body.text ?? '').trim()) return [400, { ok: false, error: 'answer must be 1-2000 characters' }];
      return answerPlan(plan, String(body.q)) ? [200, { ok: true, id: planId(plan) }] : [409, { ok: false, error: `no open question ${body.q}` }];
    },
    'plan-auto': body =>
      inChat(body, room => {
        const waiting = jobs.findIndex(one => one.session === room.name && one.state === 'waiting' && one.prompts[0] === '/clear');
        if (waiting >= 0) jobs.splice(waiting, 1);
        if (body.on === true) {
          const plan = plans.find(one => one.topic === body.topic && one.sessions.includes(room.name));
          if (!plan) return [404, { error: 'this chat has no such plan' }];
          runs[room.name] = { topic: plan.topic, tries: 0 };
          writes.schedule!({ session: room.name, prompts: ['/clear', SHARED_CHAT.planContinue(plan.topic)] }, new URLSearchParams(), 0);
        } else {
          delete runs[room.name];
          publishJobs();
        }
        publish(['claude', 'planAuto'], runs);
        return [200, { ok: true }];
      }),
    'plan-archive': body => {
      const plan = plans.find(one => planId(one) === body.id);
      if (!plan) return [404, { ok: false, error: 'no such plan' }];
      const id = `${plan.project}/_archive/${new Date(base.now()).toISOString().slice(0, 10)}-${plan.topic}`;
      plans.splice(plans.indexOf(plan), 1);
      archive.set(id, { plan, at: base.now() });
      for (const stream of watchers) stream.send('plan', { id: planId(plan), mtime: base.now(), removed: true });
      return [200, { ok: true, id }];
    },
    'plan-restore': body => {
      const plan = archive.get(String(body.id))?.plan;
      if (!plan) return [404, { ok: false, error: 'no such plan' }];
      archive.delete(String(body.id));
      plan.mtime = base.now();
      plans.push(plan);
      for (const stream of watchers) stream.send('plan', { id: planId(plan), mtime: plan.mtime, removed: false });
      return [200, { ok: true, id: planId(plan) }];
    },
    watching: body => {
      const room = body.active === true ? rooms.get(String(body.session)) : undefined;
      if (room && sessionOf(room.name)?.claude?.unseen) update(room, { unseen: false, needsYou: room.pending.length > 0, seenAt: base.now() });
      return [200, { ok: true }];
    },
    'claude-seen': body => {
      const room = rooms.get(String(body.session));
      const seenAt = base.now();
      if (room) update(room, { unseen: false, seenAt });
      return [200, { ok: true, seenAt: room ? seenAt : 0 }];
    },
    'claude-handled': body => {
      const room = rooms.get(String(body.session));
      if (room) update(room, { state: 'idle', needsYou: false, unseen: false, status: undefined });
      return [200, { ok: true, handledAt: base.now() }];
    },
    'claude-unread': body =>
      inChat(body, room => {
        update(room, { state: 'needs-you', needsYou: true, unseen: true });
        return [200, { ok: true }];
      }),
    'claude-label': body =>
      inChat(body, room => {
        const label = String(body.label ?? '').trim();
        update(room, { label });
        return [200, { ok: true, label }];
      }),
    'claude-model': body =>
      inChat(body, room => {
        const { model, effort } = body;
        if (typeof model === 'string') update(room, { model: model === 'default' ? MODEL : `claude-${model}-5` });
        if (typeof effort === 'string') update(room, { effort });
        return [200, { ok: true }];
      }),
    'paste-image': (_, query, size) => {
      const name = (query.get('name') || `paste.${query.get('ext') || 'png'}`).replace(/[^A-Za-z0-9._-]+/g, '-');
      return [200, { ok: true, path: `${HOME}/Downloads/${name}`, size }];
    },
    'transcribe/warm': () => [200, { ok: true, installed: true, loaded: true }],
    transcribe: () => [200, { text: DICTATED, lang: 'en', prob: 0.99, secs: 2, took: 0.2, hint: null }],
  };

  const answer = (status: number, body: object): HttpResponse => {
    const text = JSON.stringify(body);
    return {
      status,
      headers: { 'content-type': 'application/json' },
      text: async () => text,
      async *stream() {
        yield new TextEncoder().encode(text);
      },
    };
  };

  const http = async (request: HttpRequest): Promise<HttpResponse> => {
    if (closed || request.signal?.aborted) throw new Error('The request was aborted');
    const url = new URL(request.url);
    const [, first = '', ...rest] = url.pathname.split('/').filter(Boolean);
    const arg = decodeURIComponent(rest.join('/'));
    if (request.method === 'GET' && first === 'events') return events(request.signal);
    if (request.method === 'GET' && first === 'hl-live') {
      const room = rooms.get(arg);
      return room ? live(room, request.signal) : answer(404, { error: 'not a chat session' });
    }
    const route = arg === 'warm' ? `${first}/${arg}` : first;
    if (request.method === 'GET') {
      return Object.hasOwn(reads, route) ? answer(...reads[route]!(arg, url.searchParams)) : answer(404, { error: 'not found' });
    }
    if (!Object.hasOwn(writes, route)) return answer(404, { error: 'not found' });
    const { body } = request;
    const json = typeof body === 'string' ? (JSON.parse(body) as Body) : {};
    const size = typeof body === 'string' ? body.length : (body?.byteLength ?? 0);
    return answer(...writes[route]!(json, url.searchParams, size));
  };

  for (const seed of seedChats()) seedRoom(seed);

  return {
    ports: {
      http,
      now: () => base.now(),
      after: (ms, fn) => base.after(ms, fn),
      newId: () => base.newId(),
      kv: {
        get: key => kv.get(key) ?? null,
        set: (key, value) => void kv.set(key, value),
        remove: key => void kv.delete(key),
      },
      secrets: {
        read: async () => server,
        write: async next => void (server = next),
      },
      phase: base.phase,
    },
    close() {
      closed = true;
      for (const stream of [...streams]) stream.close();
      for (const cancel of [...timers]) cancel();
    },
  };
}
