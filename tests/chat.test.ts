import { describe, expect, test } from 'bun:test';
import type { Reply } from '../src/core/api';
import { asksOf } from '../src/core/ask';
import { FRAME, OLDER_TURNS, SETTLE_AFTER, WATCH_EVERY, createChat, streamOver, type ChatEvidence, type ChatOutbox, type StreamOptions } from '../src/core/chat';
import type { ChatState, DashState, Link, LiveEvent, PastPage, PendingAsk, Phase, Ports, ScheduleJob, Server, Session, SnapshotEvent, Step, ToolStep, TranscriptPage, Turn } from '../src/core/contract';
import { createOutbox } from '../src/core/outbox';
import { backgroundText, rowsOf } from '../src/core/rows';

const START = 1_700_000_000_000;
const SETTLED = SETTLE_AFTER.reduce((sum, ms) => sum + ms, 0) + 1_000;

let chats = 0;

const say = (text: string): Step => ({ k: 'text', text });
const used = (id: string): ToolStep => ({ k: 'tool', id, name: 'Read', what: id, done: true, file: `/x/${id}.ts` });
const user = (id: string, text: string, ts: number): Turn => ({ id, role: 'user', text, ts, h: `${id}.${text.length}` });
const claude = (id: string, steps: Step[], ts: number, more: Partial<Turn> = {}): Turn => ({ id, role: 'assistant', steps, ts, h: `${id}.${JSON.stringify([steps, more]).length}`, ...more });
const ok = <T>(data: T): Reply<T> => ({ ok: true, status: 200, data });
const lost: Reply<never> = { ok: false, failure: 'lost', status: null, error: 'No answer' };
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function world({ saved = null as TranscriptPage | null, real = false, from = undefined as number | undefined } = {}) {
  const name = `claude-test-${++chats}`;
  let now = START;
  let phase: Phase = 'active';
  let link: Link = 'live';
  let timers: { at: number; fn: () => void }[] = [];
  let stream: StreamOptions | null = null;
  let streams = 0;
  let version = 0;
  let state: Partial<DashState> | null = { claude: { schedule: [] } } as unknown as DashState;
  const session = { name, claude: { state: 'idle', mode: 'chat' } } as Session;
  const phases = new Set<(phase: Phase) => void>();
  const connected = new Set<() => void>();
  const calls: { what: string; args: unknown[] }[] = [];
  const observed: ChatEvidence[] = [];
  const kv = new Map<string, string>();
  const server = {
    page: { sessionId: 's1', file: '/p/s1.jsonl', turns: [], total: 0 } as TranscriptPage,
    past: (_from: { sid: string; before: string }): Reply<PastPage> => ok({ turns: [], more: false }),
    down: false,
  };
  const ports = {
    now: () => now,
    after(ms: number, fn: () => void) {
      const timer = { at: now + ms, fn };
      timers.push(timer);
      return () => {
        timers = timers.filter(one => one !== timer);
      };
    },
    newId: () => 'viewer',
    phase: {
      current: () => phase,
      onChange(fn: (phase: Phase) => void) {
        phases.add(fn);
        return () => void phases.delete(fn);
      },
    },
  };
  const call = <T>(what: string, args: unknown[], reply: () => Reply<T>) => {
    calls.push({ what, args });
    return Promise.resolve().then(() => (server.down ? lost : reply()));
  };
  const fake: ChatOutbox = {
    items: () => [],
    msgIds: () => [],
    send: async (to, text, mode) => ({ id: 'o1', session: to, text, mode, state: 'sent', at: now, error: null }),
    stop: async () => ({ ok: true }),
    removeQueued: async () => ({ ok: false, error: 'Already sent' }),
    taskStops: () => new Map(),
    sendQueued: async () => ({ ok: true }),
    observe: (_, evidence) => void observed.push(evidence),
    subscribe: () => () => {},
  };
  const outbox = createOutbox({
    ports: { now: ports.now, newId: () => `id-${now}`, after: ports.after, kv: { get: key => kv.get(key) ?? null, set: (key, value) => void kv.set(key, value), remove: key => void kv.delete(key) } },
    write: async () => ({ kind: 'ok', reply: { ok: true } }),
    link: () => link,
  });
  const chat = createChat(name, {
    ports,
    api: {
      transcript: (_, options) => call('transcript', [options], () => ok(options?.ver && options.ver === server.page.ver ? { same: true } : server.page)),
      past: (_, from) => call('past', [from], () => server.past(from)),
      watching: (...args) => call('watching', args, () => ok({ ok: true })),
      claudeSeen: (...args) => call('seen', args, () => ok({ ok: true })),
    },
    connection: {
      link: () => link,
      sessions: () => [session],
      state: () => state as DashState | null,
      subscribe(fn) {
        connected.add(fn);
        return () => void connected.delete(fn);
      },
      retry: () => {},
    },
    stream(options) {
      stream = options;
      return { start: () => void streams++, stop: () => {}, retry: () => {} };
    },
    outbox: real ? outbox : fake,
    ask: {
      asks: (pending, secrets, problems) => asksOf(name, pending, secrets, problems),
      answer: async ({ rid }) => ({ ok: false, reason: 'gone', error: rid }),
    },
    cache: { read: () => (saved ? { at: 5, value: saved } : null), write: () => {} },
    from,
  });
  const frames: ChatState[] = [];
  const at: number[] = [];
  chat.subscribe(() => {
    frames.push(chat.state());
    at.push(now);
  });
  const advance = async (ms: number) => {
    const until = now + ms;
    await flush();
    for (;;) {
      const next = timers.filter(timer => timer.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter(timer => timer !== next);
      now = Math.max(now, next.at);
      next.fn();
      await flush();
    }
    now = until;
  };
  const send = (...events: LiveEvent[]) => {
    for (const { ev, ...body } of events) stream!.onEvent({ id: null, name: ev, data: JSON.stringify(body) } as Parameters<StreamOptions['onEvent']>[0]);
  };
  const write = (turns: Turn[], more: Partial<TranscriptPage> = {}) => {
    server.page = { ...server.page, turns, total: turns.length, ver: `v${++version}`, ...more };
  };
  return {
    name, chat, frames, at, calls, observed, outbox, server, session, advance, send, write,
    now: () => now,
    timers: () => timers.length,
    streams: () => streams,
    status: (status: Parameters<StreamOptions['onStatus']>[0]) => stream!.onStatus(status),
    clock: (ahead: number) => stream!.onClock?.(ahead),
    setLink: (next: Link) => {
      link = next;
      for (const fn of [...connected]) fn();
    },
    setState: (next: Partial<DashState> | null) => {
      state = next;
      for (const fn of [...connected]) fn();
    },
    setPhase: (next: Phase) => {
      phase = next;
      for (const fn of [...phases]) fn(next);
    },
  };
}

type World = ReturnType<typeof world>;

const snapshot = (more: Partial<SnapshotEvent> = {}): SnapshotEvent => ({ ev: 'snapshot', sessionId: 's1', state: 'idle', since: START - 60_000, turn: null, pending: [], inbox: [], ...more });
const delta = (text: string): LiveEvent => ({ ev: 'delta', text });
const tool = (id: string): LiveEvent => ({ ev: 'tool', id, name: 'Read', what: id });
const begin = (since: number): LiveEvent => ({ ev: 'state', state: 'working', since });
const end = (w: World, since: number): LiveEvent[] => [{ ev: 'result', ms: w.now() - since }, { ev: 'state', state: 'idle', since: w.now() }];

const stepsText = (steps: Step[] = []) => steps.flatMap(step => (step.k === 'text' ? [step.text] : [])).join('');
const answersIn = (state: ChatState) => [...state.turns.filter(turn => turn.role === 'assistant').map(turn => stepsText(turn.steps)), ...(state.live ? [stepsText(state.live.steps)] : [])];
const timesIn = (state: ChatState, text: string) => answersIn(state).join('|').split(text).length - 1;

async function opened(w = world(), turns: Turn[] = []) {
  w.write(turns);
  w.chat.open();
  w.send(snapshot());
  await w.advance(1_000);
  w.frames.length = 0;
  w.at.length = 0;
  return w;
}

describe('work in the background', () => {
  const claudeOf = (more: object) => ({ state: 'background', mode: 'chat', since: START, status: { key: 'command', since: START, agents: 0, commands: 2, queued: 0 }, waitingOn: { agents: [], shells: [{ id: 'b1', description: 'Run the tests' }, { id: 'b2' }] }, ...more }) as Session['claude'];

  test('shows in the chat after the turn and goes away with it', async () => {
    const w = await opened();
    expect(w.chat.state().background).toBe(null);
    w.session.claude = claudeOf({});
    w.setState(null);
    await w.advance(100);
    expect(w.chat.state()).toMatchObject({ working: false, background: { agents: 0, commands: 2, since: START, items: ['Run the tests'] } });
    expect(rowsOf(w.chat.state()).at(-1)!.data).toMatchObject({ background: { commands: 2 } });
    w.send(begin(w.now()));
    await w.advance(100);
    expect(w.chat.state()).toMatchObject({ working: true, background: null });
    w.send(...end(w, w.now()));
    w.session.claude = claudeOf({ state: 'needs-you', status: { key: 'done' }, waitingOn: null });
    w.setState(null);
    await w.advance(100);
    await w.advance(100);
    expect(w.chat.state()).toMatchObject({ working: false, background: null });
  });

  test('is not shown while the connection is not live', async () => {
    const w = await opened();
    w.session.claude = claudeOf({});
    w.setLink('offline');
    expect(w.chat.state().background).toBe(null);
  });

  test('is named like on the web', () => {
    const named = (agents: number, commands: number) => backgroundText({ agents, commands, since: null, items: [] });
    expect([named(0, 1), named(0, 2), named(1, 0), named(2, 1), named(0, 0)]).toEqual(['Command running', '2 commands running', '1 agent working', '2 agents working · Command running', 'Waiting']);
  });
});

describe('tasks beside a turn', () => {
  const task = { id: 'b1', kind: 'shell', description: 'Run the tests', startedAt: START };

  test('reach the working row and are gone while the connection is not', async () => {
    const w = await opened();
    w.send(snapshot({ state: 'working', since: START, tasks: [task, { id: 'o1', kind: 'agent', owed: true }], stopTask: true }), tool('t1'));
    await w.advance(100);
    expect(w.chat.state().toolRunning).toBe(true);
    expect(w.chat.state().tasks).toEqual([
      { id: 'b1', kind: 'shell', description: 'Run the tests', progress: null, startedAt: START, stoppable: true, stop: null },
      { id: 'o1', kind: 'agent', description: 'o1', progress: null, startedAt: null, stoppable: false, stop: null },
    ]);
    w.send({ ev: 'tool-done', id: 't1' }, { ev: 'tasks', tasks: [task] });
    await w.advance(100);
    expect(w.chat.state()).toMatchObject({ toolRunning: false, tasks: [{ id: 'b1' }] });
    w.setLink('offline');
    await w.advance(100);
    expect(w.chat.state()).toMatchObject({ toolRunning: false, tasks: [] });
  });

  test('cannot be stopped on a server that does not say it can', async () => {
    const w = await opened();
    w.send(snapshot({ state: 'working', since: START, tasks: [task] }));
    await w.advance(100);
    expect(w.chat.state().tasks).toMatchObject([{ id: 'b1', stoppable: false }]);
  });
});

describe('one turn', () => {
  test('no row key changes, repeats or vanishes from the first delta to the finished turn', async () => {
    const question = user('u1', 'Look', START + 1_000);
    const w = await opened(world(), [user('u0', 'Hi', START - 90_000), claude('a0', [say('Hello.')], START - 80_000, { dur: 10 })]);
    const since = w.now();
    const seen: string[][] = [rowsOf(w.chat.state()).map(row => row.key)];
    const hashes: Map<string, string>[] = [];
    w.chat.subscribe(() => {
      const rows = rowsOf(w.chat.state());
      seen.push(rows.map(row => row.key));
      hashes.push(new Map(rows.map(row => [row.key, row.hash])));
    });
    w.send(begin(since));
    w.write([...w.server.page.turns!, question]);
    await w.advance(100);
    for (const event of [delta('First'), delta(' look.\n\n- one\n'), delta('- two\n\n'), tool('t1'), { ev: 'tool-done', id: 't1' } as LiveEvent, tool('t2'), { ev: 'tool-done', id: 't2' } as LiveEvent, delta('Then the '), delta('end.')]) {
      w.send(event);
      await w.advance(60);
    }
    w.write([...w.server.page.turns!, claude('a1', [say('First look.\n\n- one\n- two')], since + 200)]);
    await w.advance(15_000);
    w.send(...end(w, since));
    await w.advance(100);
    const before = hashes.at(-1)!;
    const live = w.chat.state().live!;
    expect(live.id).toBe(`live-${since}`);
    expect(w.chat.state().working).toBe(false);
    w.write([...w.server.page.turns!.slice(0, -1), claude('a1', [say('First look.\n\n- one\n- two'), { ...used('t1'), file: null }, { ...used('t2'), file: null }, say('Then the end.')], since + 200, { dur: 900 })]);
    await w.advance(SETTLED);

    expect(w.chat.state().live).toBeNull();
    expect(w.chat.state().turns.at(-1)!.id).toBe('a1');
    for (const keys of seen) expect(new Set(keys).size).toBe(keys.length);
    seen.slice(1).forEach((keys, i) => expect(seen[i]!.filter(key => !keys.includes(key))).toEqual([]));
    for (const [key, hash] of hashes.at(-1)!) if (before.has(key) && /:t\d+:/.test(key))expect(before.get(key)).toBe(hash);
    expect(seen.at(-1)!.filter(key => key.startsWith(`l:live-${since}`)).length).toBeGreaterThan(3);
  });

  test('the answer is in one place in every frame, never twice and never missing', async () => {
    const w = await opened();
    const since = w.now();
    w.send(begin(since), delta('Whole answer.'));
    await w.advance(50);
    w.send(...end(w, since));
    await w.advance(40);
    w.write([user('u1', 'Look', since)]);
    await w.advance(400);
    w.write([user('u1', 'Look', since), claude('a1', [say('Whole answer.')], since + 40)]);
    await w.advance(SETTLED);
    const shown = w.frames.slice(w.frames.findIndex(frame => frame.live));
    expect(shown.map(frame => timesIn(frame, 'Whole answer.'))).toEqual(shown.map(() => 1));
    const last = shown.findIndex(frame => !frame.live);
    expect(shown[last]!.turns.at(-1)!.id).toBe('a1');
    expect(shown[last - 1]!.turns.some(turn => turn.role === 'assistant')).toBe(false);
  });

  test('two turns in a row keep the keys of both', async () => {
    const w = await opened();
    const first = w.now();
    const seen: string[][] = [];
    w.chat.subscribe(() => seen.push(rowsOf(w.chat.state()).map(row => row.key)));
    w.send(begin(first), delta('Quick.'));
    await w.advance(100);
    w.send(...end(w, first));
    const second = w.now() + 5;
    w.send(begin(second), delta('Second'));
    await w.advance(60);
    expect(answersIn(w.chat.state())).toEqual(['Quick.']);
    w.write([user('u1', 'A', first), claude('a1', [say('Quick.')], first + 50, { dur: 90 }), user('u2', 'B', second), claude('a2', [say('Sec')], second + 10)]);
    await w.advance(1_000);
    expect(answersIn(w.chat.state())).toEqual(['Quick.', 'Second']);
    w.send(delta(' one.'));
    await w.advance(50);
    w.send(...end(w, second));
    w.write([...w.server.page.turns!.slice(0, 3), claude('a2', [say('Second one.')], second + 10, { dur: 90 })]);
    await w.advance(SETTLED);
    expect(answersIn(w.chat.state())).toEqual(['Quick.', 'Second one.']);
    const quick = seen.filter(keys => keys.includes(`l:live-${first}:${first}:t0:0`));
    expect(quick.length).toBe(seen.length - seen.findIndex(keys => keys.length > 1));
    seen.slice(1).forEach((keys, i) => expect(seen[i]!.filter(key => !keys.includes(key))).toEqual([]));
    for (const keys of seen) expect(new Set(keys).size).toBe(keys.length);
  });

  test('a stopped answer goes when the transcript says it was stopped, without waiting', async () => {
    const w = await opened();
    const since = w.now();
    w.send(begin(since), delta('Half an'));
    await w.advance(50);
    w.send(...end(w, since));
    w.write([user('u1', 'Look', since), { id: 'e1', role: 'event', status: 'interrupted', text: 'interrupted', ts: w.now() }]);
    await w.advance(100);
    expect(w.chat.state().live).toBeNull();
  });

  test('an answer that never reaches the transcript does not hold the chat for ever', async () => {
    const w = await opened();
    const since = w.now();
    w.send(begin(since), delta('Lost'));
    await w.advance(50);
    w.send(...end(w, since));
    await w.advance(1_000);
    expect(answersIn(w.chat.state())).toEqual(['Lost']);
    await w.advance(SETTLED);
    expect(w.chat.state().live).toBeNull();
  });

  test('many events make at most one notification per frame', async () => {
    const w = await opened();
    w.send(begin(w.now()));
    for (let i = 0; i < 300; i++) {
      w.send(delta('x'));
      if (i % 5 === 4) await w.advance(1);
    }
    await w.advance(100);
    w.at.slice(1).forEach((time, i) => expect(time - w.at[i]!).toBeGreaterThanOrEqual(FRAME));
    expect(w.at.length).toBeLessThanOrEqual(6);
    expect(answersIn(w.chat.state())).toEqual(['x'.repeat(300)]);
  });

  test('nothing new makes no notification', async () => {
    const w = await opened();
    await w.advance(60_000);
    expect(w.frames).toEqual([]);
  });

  test('finished turns stay the same objects', async () => {
    const w = await opened(world(), [claude('a0', [say('Hello.')], START - 80_000)]);
    const [first] = w.chat.state().turns;
    w.write([claude('a0', [say('Hello.')], START - 80_000), user('u1', 'Look', START)]);
    await w.advance(20_000);
    expect(w.chat.state().turns).toHaveLength(2);
    expect(w.chat.state().turns[0]).toBe(first!);
  });
});

describe('a broken line', () => {
  test('a stream dropped in the middle of an answer goes on with no double text', async () => {
    const w = await opened();
    const since = w.now();
    w.send(begin(since), delta('One. '), tool('t1'), delta('Tw'));
    await w.advance(50);
    const { id } = w.chat.state().live!;
    w.status('connecting');
    await w.advance(50);
    expect(w.chat.state()).toMatchObject({ link: 'stale', working: false, live: { id } });
    expect(answersIn(w.chat.state())).toEqual(['One. Tw']);
    w.send(snapshot({ state: 'working', since, turn: { startedAt: since, text: 'One. Two. Three', tools: [{ id: 't1', name: 'Read', what: 't1', done: true }] } }), delta('.'));
    await w.advance(50);
    expect(w.chat.state()).toMatchObject({ link: 'live', working: true, live: { id } });
    expect(answersIn(w.chat.state())).toEqual(['One. Two. Three.']);
    expect(w.chat.state().live!.steps.map(step => step.k)).toEqual(['text', 'tool', 'text']);
  });

  test('gone and then a new snapshot with a finished turn hands the answer over', async () => {
    const w = await opened();
    const since = w.now();
    w.send(begin(since), delta('All of it'));
    await w.advance(50);
    w.send({ ev: 'gone' });
    await w.advance(50);
    expect(w.chat.state()).toMatchObject({ link: 'stale', working: false });
    expect(answersIn(w.chat.state())).toEqual(['All of it']);
    w.write([user('u1', 'Look', since), claude('a1', [say('All of it, and more.')], since + 20, { dur: 90 })]);
    w.send(snapshot({ since: w.now() }));
    await w.advance(200);
    expect(w.chat.state()).toMatchObject({ link: 'live', live: null });
    expect(answersIn(w.chat.state())).toEqual(['All of it, and more.']);
  });

  test('an answer that ended while the phone was away is shown once', async () => {
    const w = await opened();
    const since = w.now();
    w.send(begin(since), delta('Started'));
    await w.advance(50);
    w.setPhase('background');
    expect(w.calls.at(-1)).toEqual({ what: 'watching', args: ['viewer', null, false] });
    const calls = w.calls.length;
    w.status('connecting');
    await w.advance(60_000);
    expect(w.calls.length).toBe(calls);
    w.write([user('u1', 'Look', since), claude('a1', [say('Started and done.')], since + 20, { dur: 90 })]);
    w.setPhase('active');
    await w.advance(20);
    expect(w.chat.state().working).toBe(false);
    w.send(snapshot({ since: since + 30_000 }));
    await w.advance(200);
    expect(w.chat.state().live).toBeNull();
    expect(answersIn(w.chat.state())).toEqual(['Started and done.']);
    expect(w.frames.every(frame => timesIn(frame, 'Started') <= 1)).toBe(true);
  });

  test('a chat opened in the middle of an answer shows it once, in order', async () => {
    const w = world();
    const since = START - 5_000;
    w.write([user('u1', 'Look', since), claude('a1', [say('One.'), used('t1')], since + 10)]);
    w.chat.open();
    await w.advance(100);
    expect(answersIn(w.chat.state())).toEqual(['One.']);
    w.send(snapshot({ state: 'working', since, turn: { startedAt: since + 5, text: 'One.Two', tools: [{ id: 't1', name: 'Read', what: 't1' }] } }));
    await w.advance(100);
    expect(w.chat.state().turns.map(turn => turn.id)).toEqual(['u1']);
    expect(w.chat.state().live!.steps.map(step => (step.k === 'text' ? step.text : step.id))).toEqual(['One.', 't1', 'Two']);
  });

  test('a saved page is shown at once and is not called live', async () => {
    const saved: TranscriptPage = { sessionId: 's1', file: '/p/s1.jsonl', turns: [user('u1', 'Old', START - 5_000)], total: 1 };
    const w = world({ saved });
    w.server.down = true;
    expect(w.chat.state()).toMatchObject({ loaded: true, savedAt: 5 });
    w.chat.open();
    expect(w.chat.state()).toMatchObject({ link: 'connecting', loaded: true, savedAt: 5, caughtUp: false, working: false });
    expect(w.chat.state().turns).toHaveLength(1);
    await w.advance(100);
    expect(w.chat.state()).toMatchObject({ savedAt: 5, error: 'No answer' });
    w.server.down = false;
    w.write(saved.turns!);
    await w.advance(2_000);
    expect(w.chat.state()).toMatchObject({ savedAt: null, caughtUp: true, error: null });
    w.chat.close();
    w.chat.open();
    expect(w.chat.state()).toMatchObject({ loaded: true, savedAt: null, caughtUp: false });
  });
});

describe('a chat that was working', () => {
  const working = { state: 'working', mode: 'chat' } as Session['claude'];

  test('keeps its working line while its state is not fresh, without calling it work', async () => {
    const w = world();
    w.session.claude = working;
    w.setLink('stale');
    w.chat.open();
    expect(w.chat.state()).toMatchObject({ link: 'stale', working: false, remembered: true });
    expect(rowsOf(w.chat.state()).at(-1)!.data).toMatchObject({ working: true, tasks: [] });
    w.setLink('offline');
    await w.advance(50);
    expect(w.chat.state().remembered).toBe(false);
  });

  test('keeps it while only its own stream is down, and says when that takes long', async () => {
    const w = await opened();
    w.session.claude = working;
    w.send(begin(w.now()));
    await w.advance(50);
    expect(w.chat.state()).toMatchObject({ working: true, remembered: false });
    w.status('connecting');
    await w.advance(50);
    expect(w.chat.state()).toMatchObject({ connected: true, working: false, remembered: true, slow: false });
    w.status('offline');
    await w.advance(50);
    expect(w.chat.state().slow).toBe(true);
  });

  test('takes the time from its record while its own stream is down', async () => {
    const w = world();
    w.session.claude = { ...working, since: START - 5_000 } as Session['claude'];
    w.setLink('stale');
    w.chat.open();
    expect(w.chat.state()).toMatchObject({ remembered: true, since: START - 5_000 });
  });
});

describe('/clear', () => {
  const old = (since: number, steps: Step[]) => [user('u1', 'Look', since), claude('a1', steps, since + 20, { dur: 90 })];

  test('an answer that ends with a new conversation is not lost and not doubled', async () => {
    const w = await opened();
    const since = w.now();
    w.send(begin(since), delta('The last words.'));
    await w.advance(50);
    w.server.past = from => ok({ turns: from.sid === 's1' ? old(since, [say('The last words.')]) : [], more: false, file: '/p/s1.jsonl' });
    w.write([], { sessionId: 's2', file: '/p/s2.jsonl', past: true });
    w.send(snapshot({ sessionId: 's2', since: w.now(), turn: null }));
    await w.advance(SETTLED);
    const frames = w.frames.slice(w.frames.findIndex(frame => frame.live));
    expect(frames.map(frame => timesIn(frame, 'The last words.'))).toEqual(frames.map(() => 1));
    expect(w.chat.state()).toMatchObject({ sessionId: 's2', live: null });
    expect(w.chat.state().turns.map(turn => turn.id)).toEqual(['u1', 'a1', 'new-s2']);
    expect(w.chat.state().turns.at(-1)).toMatchObject({ role: 'event', status: 'cleared', newConversation: true });
  });

  test('a new transcript that comes before the snapshot waits for it', async () => {
    const w = await opened();
    const since = w.now();
    w.send(begin(since), delta('The last'));
    await w.advance(50);
    w.server.past = () => ok({ turns: old(since, [say('The last words.')]), more: false, file: '/p/s1.jsonl' });
    w.write([], { sessionId: 's2', file: '/p/s2.jsonl', past: true });
    await w.advance(20_000);
    expect(w.chat.state()).toMatchObject({ sessionId: 's1', working: true });
    w.send(delta(' words.'), snapshot({ sessionId: 's2', since: w.now() }));
    await w.advance(1_000);
    expect(answersIn(w.chat.state())).toEqual(['The last words.']);
    expect(w.chat.state().sessionId).toBe('s2');
  });

  test('a sent message of the old conversation is still found after it', async () => {
    const w = await opened(world({ real: true }));
    void w.chat.send('Look', 'now');
    await w.advance(50);
    const since = w.now();
    w.server.past = () => ok({ turns: old(since, [say('Done.')]), more: false, file: '/p/s1.jsonl' });
    w.write([], { sessionId: 's2', file: '/p/s2.jsonl', past: true });
    w.send(snapshot({ sessionId: 's2', since }));
    await w.advance(1_000);
    expect(w.chat.state().outbox).toEqual([]);
    expect(w.chat.state().turns.map(turn => turn.id)).toEqual(['u1', 'a1', 'new-s2']);
  });

  test('a sent message is found in a conversation that began and ended unseen', async () => {
    const w = await opened(world({ real: true }), [user('u1', 'Before', START - 60_000)]);
    void w.chat.send('Look', 'now');
    await w.advance(50);
    const files = [
      { sid: 's1', turns: [user('u1', 'Before', START - 60_000)] },
      { sid: 's2', turns: [user('u2', 'Look', w.now())] },
    ];
    w.server.past = ({ sid, before }) => {
      const at = files.findIndex(one => one.sid === sid);
      const found = files[at < 0 ? 1 : before ? at - 1 : at];
      return ok(found ? { turns: found.turns, more: found.sid === 's2', file: `/p/${found.sid}.jsonl` } : { turns: [], more: false });
    };
    w.write([], { sessionId: 's3', file: '/p/s3.jsonl', past: true });
    w.send(snapshot({ sessionId: 's3', since: w.now() }));
    await w.advance(1_000);
    expect(w.chat.state().outbox).toEqual([]);
    expect(w.chat.state().turns.map(turn => turn.id)).toEqual(['u1', 'new-s2', 'u2', 'new-s3']);
  });

  test('an empty conversation that ends does not bring the one before it a second time', async () => {
    const w = await opened(world(), [user('u1', 'Look', START - 60_000)]);
    w.server.past = () => ok({ turns: [user('u1', 'Look', START - 60_000)], more: false, file: '/p/s1.jsonl' });
    for (const sid of ['s2', 's3']) {
      w.write([], { sessionId: sid, file: `/p/${sid}.jsonl`, past: true });
      w.send(snapshot({ sessionId: sid, since: w.now() }));
      await w.advance(20_000);
    }
    expect(w.chat.state().sessionId).toBe('s3');
    expect(w.chat.state().turns.filter(turn => turn.id === 'u1')).toHaveLength(1);
  });

  test('a conversation that grew and ended unseen can be read to its start', async () => {
    const all = Array.from({ length: 30 }, (_, i) => user(`u${i}`, `Question ${i}`, START - 60_000 + i));
    const w = world({ saved: { sessionId: 's1', file: '/p/s1.jsonl', turns: all.slice(0, 3), total: 3 } });
    w.server.past = from => {
      const end = from.before ? all.findIndex(turn => turn.id === from.before) : all.length;
      const start = Math.max(0, end - OLDER_TURNS);
      return ok({ turns: all.slice(start, end), more: start > 0, file: '/p/s1.jsonl' });
    };
    w.write([user('n1', 'New', START - 1_000)], { sessionId: 's2', file: '/p/s2.jsonl', past: true });
    w.chat.open();
    w.send(snapshot({ sessionId: 's2' }));
    await w.advance(1_000);
    expect(w.chat.state().older).toBe('more');
    await w.chat.older();
    await w.chat.older();
    await w.advance(FRAME);
    expect(w.chat.state().turns.map(turn => turn.id)).toEqual([...all.map(turn => turn.id), 'new-s2', 'n1']);
    expect(w.chat.state().older).toBe('none');
  });

  test('a chat opened after /clear starts with the divider and keeps it when it is used', async () => {
    const w = world();
    w.write([], { sessionId: 's2', file: null, past: true });
    w.chat.open();
    w.send(snapshot({ sessionId: 's2' }));
    await w.advance(1_000);
    expect(w.chat.state()).toMatchObject({ older: 'more', turns: [{ id: 'new-s2', newConversation: true }] });
    w.write([user('u9', 'New', START)], { file: '/p/s2.jsonl' });
    await w.advance(20_000);
    expect(w.chat.state().turns.map(turn => turn.id)).toEqual(['new-s2', 'u9']);
    w.server.past = () => ok({ turns: old(START - 9_000, [say('Before.')]), more: false, file: '/p/s1.jsonl' });
    await w.chat.older();
    await w.advance(50);
    expect(w.chat.state()).toMatchObject({ older: 'none' });
    expect(w.chat.state().turns.map(turn => turn.id)).toEqual(['u1', 'a1', 'new-s2', 'u9']);
  });
});

describe('older turns', () => {
  const all = Array.from({ length: 100 }, (_, i) => user(`u${i}`, `Message ${i}`, START - 200_000 + i * 1_000));
  const windowed = async () => {
    const w = await opened(world(), all.slice(60));
    w.write(all.slice(60), { total: 100 });
    w.server.past = ({ before }) => {
      const at = all.findIndex(turn => turn.id === before);
      const start = Math.max(0, at - 12);
      return ok({ turns: all.slice(start, at), more: start > 0, file: '/p/s1.jsonl' });
    };
    await w.advance(20_000);
    return w;
  };

  test('come in order, without duplicates, also when the window moves', async () => {
    const w = await windowed();
    while (w.chat.state().older === 'more') {
      await w.chat.older();
      all.push(user(`u${all.length}`, 'More', START + all.length));
      w.write(all.slice(-40), { total: all.length });
      await w.advance(20_000);
    }
    expect(w.chat.state().older).toBe('none');
    expect(w.chat.state().turns.map(turn => turn.id)).toEqual(all.map(turn => turn.id));
  });

  test('two calls at once load one page and a failed one can be tried again', async () => {
    const w = await windowed();
    w.server.down = true;
    await w.chat.older();
    await w.advance(50);
    expect(w.chat.state().older).toBe('failed');
    w.server.down = false;
    const before = w.calls.filter(call => call.what === 'past').length;
    await Promise.all([w.chat.older(), w.chat.older()]);
    await w.advance(50);
    expect(w.calls.filter(call => call.what === 'past').length).toBe(before + 1);
    expect(w.chat.state()).toMatchObject({ older: 'more' });
    expect(new Set(w.chat.state().turns.map(turn => turn.id)).size).toBe(w.chat.state().turns.length);
  });

  test('a side chat never shows the turns of its parent', async () => {
    const at = START - 100_000;
    const parents = Array.from({ length: 30 }, (_, i) => user(`p${i}`, `Parent ${i}`, at - 50_000 + i));
    const own = Array.from({ length: 50 }, (_, i) => user(`s${i}`, `Side ${i}`, at + i));
    const file = [...parents, ...own];
    const w = await opened(world({ from: at }), [...parents, ...own.slice(0, 2)]);
    expect(w.chat.state()).toMatchObject({ older: 'none', turns: [{ id: 's0' }, { id: 's1' }] });

    const long = world({ from: at });
    long.server.past = ({ before }) => {
      const end = file.findIndex(turn => turn.id === before);
      return ok({ turns: file.slice(Math.max(0, end - 12), end), more: end > 12, file: '/p/s1.jsonl' });
    };
    long.write(file.slice(-40), { total: file.length, more: true });
    long.chat.open();
    long.send(snapshot());
    await long.advance(1_000);
    expect(long.chat.state().older).toBe('more');
    await long.chat.older();
    await long.advance(50);
    expect(long.chat.state().older).toBe('none');
    expect(long.chat.state().turns.map(turn => turn.id)).toEqual(own.map(turn => turn.id));
  });
});

test('a side chat ignores a saved page of an earlier chat with the same name', () => {
  const at = START - 100_000;
  const stale = world({ from: at, saved: { ...world().server.page, turns: [user('old', 'Discarded', at - 1)] } });
  stale.chat.open();
  expect(stale.chat.state().turns).toEqual([]);

  const own = world({ from: at, saved: { ...world().server.page, turns: [user('new', 'Kept', at + 1)] } });
  own.chat.open();
  expect(own.chat.state().turns.map(turn => turn.id)).toEqual(['new']);
});

describe('the rest of the state', () => {
  test('watching goes out every 10 s and claude-seen once', async () => {
    const w = await opened();
    w.calls.length = 0;
    await w.advance(WATCH_EVERY * 3);
    expect(w.calls.filter(call => call.what === 'watching').map(call => call.args)).toEqual(Array(3).fill(['viewer', w.name, true]));
    expect(w.calls.some(call => call.what === 'seen')).toBe(false);
    w.chat.close();
    await w.advance(WATCH_EVERY * 3);
    expect(w.calls.at(-1)).toEqual({ what: 'watching', args: ['viewer', null, false] });
    expect(w.timers()).toBe(0);
  });

  test('a queued message is shown until the transcript has it, also when the server has cut it', async () => {
    const w = await opened();
    const text = 'long '.repeat(1_500).trim();
    w.send({ ev: 'inbox', inbox: [{ id: 'm1', text, at: w.now() }] });
    await w.advance(50);
    w.send({ ev: 'inbox', inbox: [] }, begin(w.now()));
    await w.advance(50);
    expect(w.chat.state().queued).toMatchObject([{ id: 'm1', from: 'inbox' }]);
    w.write([user('u1', `${text.slice(0, 4_000)}…`, w.now())]);
    await w.advance(1_000);
    expect(w.chat.state().queued).toEqual([]);
    expect(w.chat.state().turns).toHaveLength(1);
  });

  test('jobs are unknown, not empty, before the first real state', async () => {
    const w = world();
    w.setState(null);
    await opened(w);
    expect(w.observed.length).toBeGreaterThan(0);
    for (const evidence of w.observed) expect(evidence).not.toHaveProperty('jobs');
    const job = { id: 'j1', session: w.name, at: 0, prompts: ['Later'], idx: 0, createdAt: START, state: 'waiting', whenFree: true } as ScheduleJob;
    w.setState({ claude: { schedule: [job] } } as unknown as DashState);
    await w.advance(50);
    expect(w.observed.at(-1)!.jobs).toEqual([job]);
    expect(w.chat.state().queued).toMatchObject([{ id: 'j1', text: 'Later', from: 'schedule' }]);
  });

  test('jobs are unknown while the connection is not live', async () => {
    const w = world();
    w.setLink('connecting');
    await opened(w);
    expect(w.observed.length).toBeGreaterThan(0);
    for (const evidence of w.observed) expect(evidence).not.toHaveProperty('jobs');
    w.setLink('live');
    await w.advance(50);
    expect(w.observed.at(-1)!.jobs).toEqual([]);
  });

  test('the clock of the server goes to the outbox with each measurement', async () => {
    const w = await opened();
    w.clock(-600_000);
    await w.advance(50);
    expect(w.observed.at(-1)!.ahead).toBe(-600_000);
    w.write([user('u1', 'Look', w.now())]);
    await w.advance(20_000);
    expect(w.observed.at(-1)!.turns).toHaveLength(1);
    expect(w.observed.at(-1)).not.toHaveProperty('ahead');
  });

  test('the live stream tells the time of the server', async () => {
    const told: number[] = [];
    const ports = {
      now: () => START + 600_000,
      after: () => () => {},
      phase: { current: () => 'active', onChange: () => () => {} },
      http: async () => ({ status: 200, headers: { date: new Date(START).toUTCString() }, text: async () => '', stream: async function* () {} }),
    } as unknown as Ports;
    const stream = streamOver(ports, { url: 'https://dash.example', token: 'token' } as Server)({
      session: 'claude-demo', onEvent: () => 'ok', onStatus: () => {}, onClock: ahead => void told.push(ahead),
    });
    stream.start();
    await flush();
    stream.stop();
    expect(told).toEqual([-600_000]);
  });

  test('requests come from the live stream, secrets and problems from the state', async () => {
    const w = world();
    w.setState({ claude: { schedule: [] }, problems: [{ id: 'p1', kind: 'problem', session: w.name, text: 'Broken', at: START }] } as unknown as DashState);
    await opened(w);
    w.send({ ev: 'pending', req: { rid: 'r1', kind: 'permission', tool: 'Bash', input: { command: 'ls' }, at: START + 1 } });
    await w.advance(50);
    expect(w.chat.state().asks.map((ask: PendingAsk) => ask.rid)).toEqual(['p:p1', 'r1']);
    w.send({ ev: 'resolved', rid: 'r1' });
    await w.advance(50);
    expect(w.chat.state().asks).toHaveLength(1);
  });

  test('a large input that the state leaves out comes with the live stream', async () => {
    const w = world();
    const command = 'echo '.repeat(20_000);
    const req = { rid: 'r1', kind: 'permission' as const, tool: 'Bash', what: 'Print a lot', at: START };
    w.session.claude!.ask = req;
    w.write([]);
    w.chat.open();
    await w.advance(50);
    expect(w.chat.state()).toMatchObject({ link: 'connecting', connected: true, asks: [{ rid: 'r1', what: 'Print a lot', waits: expect.stringContaining('still loading') }] });
    w.send(snapshot({ pending: [{ ...req, input: { command } }] }));
    await w.advance(50);
    expect(w.chat.state()).toMatchObject({ link: 'live', asks: [{ rid: 'r1', what: command, waits: null }] });
  });

  test('nothing is called working while the connection is not live', async () => {
    const w = await opened();
    w.send(begin(w.now()), delta('a'));
    await w.advance(50);
    expect(w.chat.state().working).toBe(true);
    w.setLink('offline');
    await w.advance(50);
    expect(w.chat.state()).toMatchObject({ link: 'offline', working: false });
    expect(answersIn(w.chat.state())).toEqual(['a']);
  });

  test('a refused action says why', async () => {
    const w = await opened();
    expect(w.chat.dequeue('j1')).rejects.toThrow('Already sent');
    expect(await w.chat.answer('r9', 'allow')).toEqual({ ok: false, reason: 'gone', error: 'r9' });
  });

  test('the real outbox shows a sent message once', async () => {
    const w = await opened(world({ real: true }));
    void w.chat.send('Look', 'now');
    await w.advance(50);
    expect(w.chat.state().outbox).toHaveLength(1);
    w.write([user('u1', 'Look', w.now())]);
    await w.advance(20_000);
    expect(w.chat.state()).toMatchObject({ outbox: [], turns: [{ id: 'u1' }] });
  });

  test('a message Claude never took in is one row, not queued and not sent', async () => {
    const w = await opened(world({ real: true }));
    const dropped = [{ id: 'm-1', msgId: 'far', text: 'Look', at: w.now(), why: 'stopped' }];
    w.send({ ev: 'inbox', inbox: [{ id: 'm-1', text: 'Look', at: w.now() }] });
    await w.advance(50);
    w.send({ ev: 'inbox', inbox: [], dropped });
    await w.advance(50);
    expect(w.chat.state()).toMatchObject({ queued: [], outbox: [{ id: 'far', text: 'Look', state: 'dropped' }] });
    w.send({ ev: 'inbox', inbox: [] });
    await w.advance(50);
    expect(w.chat.state().outbox).toEqual([]);
  });

  test('the message this phone is sending again has one row', async () => {
    const w = await opened(world({ real: true }));
    w.send({ ev: 'inbox', inbox: [], dropped: [{ id: 'm-1', msgId: 'far', text: 'Look', at: w.now(), why: 'stopped' }] });
    await w.advance(50);
    void w.outbox.resend(w.name, 'far', 'Look');
    w.send({ ev: 'delta', text: 'a' });
    await w.advance(50);
    expect(w.chat.state().outbox).toMatchObject([{ id: 'far', state: 'sent' }]);
  });
});
