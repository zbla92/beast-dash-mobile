import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { createApi } from '../src/core/api';
import { asksOf, createAsks } from '../src/core/ask';
import { createChat, streamOver } from '../src/core/chat';
import { pair } from '../src/core/client';
import { createConnection } from '../src/core/connection';
import type { DashState, HttpResponse, Phase, Ports } from '../src/core/contract';
import { DEMO_SERVER, DELTA_MS, TOOL_MS, createDemo, type Demo } from '../src/core/demo';
import { createOutbox, createWrite, type WriteOutcome } from '../src/core/outbox';
import { applyOps } from '../src/core/patch';
import { answersMessage } from '../src/core/plans';
import { rowsOf } from '../src/core/rows';
import SHARED_CHAT from '../src/core/shared-chat.cjs';
import { accountCards, signInCard } from '../src/core/signin';
import { SseParser } from '../src/core/sse';

const PERMISSION = 'claude-todo-api';
const QUESTION = 'claude-photo-sorter';
const WORKING = 'claude-weather-cli';
const LONG = 'claude-recipe-box';
const IDLE = 'claude-blog-theme';
const OTHERS = ['claude-blog-build', 'claude-photo-export', 'claude-recipe-import', 'claude-todo-search', 'claude-weather-docs'];

const network = spyOn(globalThis, 'fetch').mockImplementation((() => {
  throw new Error('The demo used the network');
}) as unknown as typeof fetch);
afterAll(() => network.mockRestore());

const KEYS: Record<string, string> = { working: 'working', permission: 'permission', 'needs-you': 'done', error: 'error', limit: 'limit', idle: 'idle' };

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise<void>(resolve => setImmediate(resolve));
};

function world() {
  const timers = new Set<{ at: number; fn: () => void }>();
  const listeners = new Set<(phase: Phase) => void>();
  let now = Date.parse('2026-03-02T10:00:00Z');
  let ids = 0;
  const forbidden = () => {
    throw new Error('The demo used a real port');
  };
  const base: Ports = {
    http: forbidden,
    kv: { get: forbidden, set: forbidden, remove: forbidden },
    secrets: { read: forbidden, write: forbidden },
    now: () => now,
    after(ms, fn) {
      const timer = { at: now + ms, fn };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
    newId: () => `id-${++ids}`,
    phase: {
      current: () => 'active',
      onChange(fn) {
        listeners.add(fn);
        return () => void listeners.delete(fn);
      },
    },
  };
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      await flush();
      const next = [...timers].sort((a, b) => a.at - b.at)[0];
      if (!next || next.at > end) break;
      timers.delete(next);
      now = next.at;
      next.fn();
    }
    now = end;
    await flush();
  };
  const demo = createDemo(base);
  return { demo, timers, advance, now: () => now, api: createApi(demo.ports, DEMO_SERVER) };
}

interface Seen {
  name: string;
  body: any;
}

function listen(response: HttpResponse) {
  const events: Seen[] = [];
  const parser = new SseParser();
  let ended = false;
  void (async () => {
    try {
      for await (const chunk of response.stream()) {
        for (const { name, data } of parser.push(chunk)) events.push({ name, body: JSON.parse(data) });
      }
    } catch {
      ended = true;
    }
  })();
  return { events, ended: () => ended, names: () => events.map(event => event.name).filter(name => name !== 'ping') };
}

const open = async (demo: Demo, path: string, signal = new AbortController().signal) =>
  listen(await demo.ports.http({ method: 'GET', url: `${DEMO_SERVER.url}${path}`, signal }));

const squeeze = (names: string[]) => names.filter((name, i) => name !== names[i - 1]);

function dataOf<T>(reply: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!reply.ok) throw new Error(reply.error);
  return reply.data;
}

const claudeOf = (state: DashState, name: string) => state.runtime.sessions.find(session => session.name === name)!.claude!;
const stateOf = async (demo: Demo): Promise<DashState> => {
  const abort = new AbortController();
  const events = await open(demo, '/api/events', abort.signal);
  await flush();
  abort.abort();
  return events.events[0]!.body;
};
const post = (demo: Demo, path: string, body: Record<string, unknown>) => createWrite(demo.ports, DEMO_SERVER)(path, body);
const jobOf = (outcome: WriteOutcome) => {
  if (outcome.kind !== 'ok') throw new Error(outcome.error);
  return outcome.reply.job!;
};
const turnsOf = async (api: ReturnType<typeof world>['api'], name: string) => dataOf(await api.transcript(name, { n: 200 })).turns!;

describe('signals', () => {
  test('one chat for every signal, and a glance for the working one', async () => {
    const { api, demo } = world();
    const state = await stateOf(demo);
    const shown = state.runtime.sessions.map(session => SHARED_CHAT.signalOf({ ...session.claude!, status: { ...session.claude!.status, key: session.claude!.status?.key ?? KEYS[session.claude!.state] } }).id);
    expect([...new Set(shown)].sort()).toEqual([...SHARED_CHAT.SIGNALS].sort());
    const glance = dataOf(await api.glance(WORKING));
    expect(glance.commands.map(command => command.what)).toEqual(['Run the tests in watch mode']);
    await api.claudeHandled('claude-todo-search');
    expect(claudeOf(await stateOf(demo), 'claude-todo-search')).toMatchObject({ state: 'idle', needsYou: false });
  });
});

describe('every route', () => {
  test('answers in the server shape', async () => {
    const { api, demo } = world();
    const state = await stateOf(demo);
    expect(state.seq).toBeNumber();
    expect(state.runtime.sessions.map(session => session.name).sort()).toEqual([IDLE, QUESTION, LONG, PERMISSION, WORKING, ...OTHERS].sort());
    expect(state.runtime.sessions.every(session => session.claude?.mode === 'chat' && session.claude.label)).toBe(true);
    expect(claudeOf(state, PERMISSION).state).toBe('permission');
    expect(claudeOf(state, QUESTION).ask?.kind).toBe('question');
    expect(claudeOf(state, WORKING).state).toBe('working');

    expect(dataOf(await api.version())).toMatchObject({ api: 1, apiMin: 1 });
    expect(dataOf(await api.pair('000000', 'phone')).token).toBe(DEMO_SERVER.token);

    for (const { name } of state.runtime.sessions) {
      const page = dataOf(await api.transcript(name));
      expect(page.turns!.length).toBeGreaterThan(0);
      expect(page.turns!.every(turn => turn.id && turn.role && turn.h && typeof turn.ts === 'number')).toBe(true);
      expect(page.sessionId).toBe(claudeOf(state, name).sessionId!);
      expect(dataOf(await api.transcript(name, { ver: page.ver })).same).toBe(true);
    }

    const long = dataOf(await api.transcript(LONG));
    expect(long.turns).toHaveLength(40);
    expect(long.total).toBeGreaterThan(100);
    let turns = long.turns!;
    for (let more = true; more; ) {
      const page = dataOf(await api.past(LONG, { sid: long.sessionId!, before: turns[0]!.id, ts: turns[0]!.ts }));
      turns = [...page.turns, ...turns];
      more = page.more;
    }
    expect(turns).toHaveLength(long.total!);
    expect(new Set(turns.map(turn => turn.id)).size).toBe(long.total!);
    expect(turns.map(turn => turn.ts!)).toEqual(turns.map(turn => turn.ts!).sort((a, b) => a - b));

    for (const turn of turns.slice(-6)) {
      for (const step of turn.steps ?? []) {
        if (step.k !== 'tool') continue;
        const detail = dataOf(await api.tool(step.id, { session: LONG }));
        expect(detail).toMatchObject({ id: step.id, name: step.name, done: true });
        if (step.name === 'Edit') expect(detail.hunks![0]!.lines.length).toBeGreaterThan(0);
        if (step.name === 'Bash') expect(detail.out).toBeTruthy();
      }
    }

    expect(dataOf(await api.watching('phone', LONG, true)).ok).toBe(true);
    expect(dataOf(await api.claudeSeen(LONG)).seenAt).toBeNumber();
    expect(claudeOf(await stateOf(demo), LONG).unseen).toBe(false);
    const upload = async (path: string, size: number) =>
      JSON.parse(await (await demo.ports.http({ method: 'POST', url: `${DEMO_SERVER.url}/api/${path}`, body: new ArrayBuffer(size) })).text());
    expect(await upload(`paste-image?ext=jpg&session=${LONG}`, 12)).toEqual({ ok: true, path: '/home/demo/Downloads/paste.jpg', size: 12 });
    expect(await api.locate('/home/demo/Downloads/paste.jpg')).toMatchObject({ ok: false, failure: 'refused', error: 'The demo has no files to show' });
    expect(dataOf(await api.tree('_downloads', '')).entries).toEqual([]);
    expect(await post(demo, 'transcribe/warm', {})).toMatchObject({ kind: 'ok', reply: { ok: true, loaded: true } });
    expect((await upload('transcribe?lang=en', 4000)).text).toBeTruthy();

    expect(await api.tool('nothing-here', { session: LONG })).toMatchObject({ ok: false, status: 404 });
    expect(await post(demo, 'send', { session: 'claude-missing', text: 'Hi' })).toMatchObject({ kind: 'refused', status: 404 });
    for (const path of ['/api/nothing', '/api/constructor', '/api/file?p=/etc/hosts', '/api/hl-live/claude-missing']) {
      expect((await demo.ports.http({ method: 'GET', url: `${DEMO_SERVER.url}${path}` })).status).toBe(404);
    }
  });

  test('a new chat appears in the list and answers', async () => {
    const { demo, api, advance } = world();
    const made = dataOf(await api.chatNew({ target: { kind: 'project', id: 'blog-theme' }, text: 'Add a footer' }));
    expect(made).toMatchObject({ ok: true, sent: true, cwd: '/home/demo/dev/blog-theme' });
    const empty = dataOf(await api.chatNew({ target: { kind: 'root' }, empty: true }));
    expect(empty.empty).toBe(true);
    expect(dataOf(await api.transcript(empty.name)).empty).toBe(true);
    await advance(60_000);
    const state = await stateOf(demo);
    expect(state.runtime.sessions.map(session => session.name)).toContain(made.name);
    expect((await turnsOf(api, made.name)).map(turn => turn.role)).toEqual(['user', 'assistant']);
  });

  test('pairing and leaving stay inside the demo', async () => {
    const { demo } = world();
    const server = await pair(demo.ports, DEMO_SERVER.url, '123456', 'phone');
    expect(server).toMatchObject({ token: DEMO_SERVER.token });
    await demo.ports.secrets.write(null);
    expect(await demo.ports.secrets.read()).toBeNull();
  });
});

describe('streams', () => {
  test('the state stream starts with the whole state and patches without a gap', async () => {
    const { demo, api, advance } = world();
    const events = await open(demo, '/api/events');
    await flush();
    await post(demo, 'send', { session: IDLE, text: 'Make the headings blue too' });
    await advance(45_000);
    expect(events.names()[0]).toBe('state');
    expect(events.events.some(event => event.name === 'ping')).toBe(true);
    let { seq, ...state } = events.events[0]!.body;
    for (const { name, body } of events.events.slice(1)) {
      if (name !== 'patch') continue;
      expect(body.from).toBe(seq);
      state = applyOps(state, body.ops);
      seq = body.to;
    }
    expect(state.runtime.sessions).toEqual((await stateOf(demo)).runtime.sessions);
  });

  test('a message is answered in the order of a real turn', async () => {
    const { demo, api, advance } = world();
    const live = await open(demo, `/api/hl-live/${IDLE}`);
    await flush();
    expect(live.events[0]!.body).toMatchObject({ ev: 'snapshot', state: 'idle', turn: null, pending: [] });
    expect(await post(demo, 'send', { session: IDLE, text: 'Make the headings blue too' })).toMatchObject({ kind: 'ok', reply: { id: expect.any(String) } });
    await advance(60_000);
    const names = squeeze(live.names());
    expect(names.slice(0, 5)).toEqual(['snapshot', 'inbox', 'state', 'delta', 'tool']);
    expect(names.slice(-3)).toEqual(['delta', 'result', 'state']);
    expect(names).toContain('block');
    expect(live.events.every(event => event.name === 'ping' || event.body.ev === event.name)).toBe(true);
    const answer = (await turnsOf(api, IDLE)).at(-1)!;
    const written = live.events.reduce((text, { name, body }) => (name === 'delta' ? text + body.text : name === 'block' ? `${text}\n\n` : text), '');
    expect(answer.steps!.flatMap(step => (step.k === 'text' ? [step.text] : [])).join('\n\n')).toBe(written);
    const tools = live.events.filter(event => event.name === 'tool').map(event => event.body.id);
    expect(answer.steps!.flatMap(step => (step.k === 'tool' ? [step.id] : []))).toEqual(tools);
    expect(live.events.filter(event => event.name === 'tool-done').map(event => event.body.id)).toEqual(tools);
  });

  test('the working chat starts to write when it is opened, and only once', async () => {
    const { demo, api, advance } = world();
    await advance(60_000);
    const first = await open(demo, `/api/hl-live/${WORKING}`);
    const second = await open(demo, `/api/hl-live/${WORKING}`);
    await advance(DELTA_MS * 10);
    expect(first.events[0]!.body).toMatchObject({ state: 'working', turn: { text: '', tools: [] } });
    expect(first.events.filter(event => event.name === 'delta')).toHaveLength(10);
    await advance(60_000);
    expect(squeeze(first.names()).slice(-4)).toEqual(['delta', 'tasks', 'result', 'state']);
    expect(second.names()).toEqual(first.names());
    expect(claudeOf(await stateOf(demo), WORKING).state).toBe('needs-you');
  });

  test('an aborted stream ends and stops its pings', async () => {
    const { demo, timers } = world();
    const controller = new AbortController();
    const events = await open(demo, '/api/events', controller.signal);
    await flush();
    expect(timers.size).toBe(2);
    controller.abort();
    await flush();
    expect(events.ended()).toBe(true);
    expect(timers.size).toBe(0);
  });

  test('closing the demo stops everything', async () => {
    const { demo, api, timers } = world();
    const events = await open(demo, '/api/events');
    const live = await open(demo, `/api/hl-live/${WORKING}`);
    await post(demo, 'send', { session: IDLE, text: 'Hi' });
    demo.close();
    await flush();
    expect(timers.size).toBe(0);
    expect(events.ended() && live.ended()).toBe(true);
    await expect(demo.ports.http({ method: 'GET', url: `${DEMO_SERVER.url}/api/state` })).rejects.toThrow();
  });
});

describe('requests', () => {
  test('an allowed request goes away and the turn goes on', async () => {
    const { demo, api, advance } = world();
    const live = await open(demo, `/api/hl-live/${PERMISSION}`);
    await flush();
    const snapshot = live.events[0]!.body;
    const [request] = snapshot.pending;
    expect(request).toMatchObject({ kind: 'permission', tool: 'Bash' });
    expect(snapshot.turn.tools.at(-1)).toMatchObject({ done: false });
    expect(dataOf(await api.transcript(PERMISSION)).pending).toBeTruthy();

    expect(await post(demo, 'hl-answer', { session: PERMISSION, rid: request.rid, decision: 'allow' })).toMatchObject({ kind: 'ok' });
    await advance(30_000);
    expect(squeeze(live.names()).slice(0, 6)).toEqual(['snapshot', 'resolved', 'tool-done', 'block', 'delta', 'result']);
    expect(claudeOf(await stateOf(demo), PERMISSION)).toMatchObject({ state: 'needs-you', ask: null });
    const again = await open(demo, `/api/hl-live/${PERMISSION}`);
    await flush();
    expect(again.events[0]!.body.pending).toEqual([]);
    expect(await post(demo, 'hl-answer', { session: PERMISSION, rid: request.rid, decision: 'allow' })).toMatchObject({ kind: 'refused', status: 409 });
  });

  test('a denied request is marked and not run', async () => {
    const { demo, api, advance } = world();
    const request = claudeOf(await stateOf(demo), PERMISSION).ask!;
    expect(await post(demo, 'hl-answer', { session: PERMISSION, rid: request.rid, decision: 'deny' })).toMatchObject({ kind: 'ok' });
    await advance(30_000);
    const step = (await turnsOf(api, PERMISSION)).at(-1)!.steps!.find(one => one.k === 'tool' && one.name === 'Bash');
    expect(step).toMatchObject({ done: true, error: true });
  });

  test('a question keeps its answers', async () => {
    const { demo, api, advance } = world();
    const request = claudeOf(await stateOf(demo), QUESTION).ask!;
    const step = (await turnsOf(api, QUESTION)).at(-1)!.steps!.at(-1)!;
    if (step.k !== 'tool') throw new Error('No question step');
    expect(dataOf(await api.tool(step.id, { session: QUESTION })).qa![0]!.opts!.length).toBeGreaterThan(1);
    const answers = Object.fromEntries(request.questions!.map(question => [question.question, question.options[0]!.label]));
    await post(demo, 'hl-answer', { session: QUESTION, rid: request.rid, decision: 'allow', answers });
    await advance(30_000);
    expect(claudeOf(await stateOf(demo), QUESTION).ask).toBeNull();
    expect(dataOf(await api.tool(step.id, { session: QUESTION })).qa!.map(one => one.a)).toEqual(Object.values(answers));
  });
});

describe('queue and stop', () => {
  test('a queued message waits for the turn and then goes in', async () => {
    const { demo, api, advance } = world();
    await post(demo, 'send', { session: IDLE, text: 'First' });
    const job = jobOf(await post(demo, 'schedule', { session: IDLE, prompts: ['Second'], whenFree: true }));
    await advance(DELTA_MS);
    expect((await stateOf(demo)).claude.schedule).toMatchObject([{ id: job.id, state: 'waiting', whenFree: true }]);
    await advance(90_000);
    expect((await stateOf(demo)).claude.schedule).toMatchObject([{ id: job.id, state: 'sent' }]);
    expect((await turnsOf(api, IDLE)).filter(turn => turn.role === 'user').map(turn => turn.text).slice(-2)).toEqual(['First', 'Second']);
    expect(await post(demo, 'schedule-remove', { id: job.id })).toMatchObject({ kind: 'refused', status: 409 });
  });

  test('a queued message can be removed or sent now', async () => {
    const { demo, api, advance } = world();
    const live = await open(demo, `/api/hl-live/${PERMISSION}`);
    const removed = jobOf(await post(demo, 'schedule', { session: PERMISSION, prompts: ['Drop me'], whenFree: true }));
    const now = jobOf(await post(demo, 'schedule', { session: PERMISSION, prompts: ['Now'], whenFree: true }));
    expect(await post(demo, 'schedule-remove', { id: removed.id })).toMatchObject({ kind: 'ok' });
    expect(await post(demo, 'schedule-now', { id: now.id })).toMatchObject({ kind: 'ok' });
    await advance(1_000);
    expect((await stateOf(demo)).claude.schedule).toEqual([]);
    expect(live.events.findLast(event => event.name === 'inbox')!.body.inbox).toMatchObject([{ text: 'Now' }]);
  });

  test('stop ends the turn and keeps what was written', async () => {
    const { demo, api, advance } = world();
    const live = await open(demo, `/api/hl-live/${WORKING}`);
    await advance(DELTA_MS * 20 + TOOL_MS);
    expect(await post(demo, 'key', { session: WORKING, key: 'esc' })).toMatchObject({ kind: 'ok' });
    await advance(30_000);
    expect(squeeze(live.names()).slice(-2)).toEqual(['result', 'state']);
    expect(live.events.find(event => event.name === 'result')!.body.interrupted).toBe(true);
    const [answer, event] = (await turnsOf(api, WORKING)).slice(-2);
    expect(answer!.stopped).toBeNumber();
    expect(event).toMatchObject({ role: 'event', status: 'interrupted' });
  });
});

describe('measurements, plans and side chats', () => {
  const RUNNING = 'recipe-box/shopping-list';
  const WAITING = 'todo-api/reminders';

  test('the measurements come with a full history and move', async () => {
    const { demo, advance } = world();
    const events = await open(demo, '/api/events');
    await flush();
    expect(events.names()).toEqual(['state', 'history', 'stats']);
    const history = events.events[1]!.body;
    for (const points of Object.values(history)) expect(points).toHaveLength(180);
    expect(new Set(history.cpu).size).toBeGreaterThan(10);
    await advance(10_000);
    const samples = events.events.filter(event => event.name === 'stats').map(event => event.body);
    expect(samples.length).toBeGreaterThan(3);
    expect(samples.at(-1).ts).toBeGreaterThan(samples[0].ts);
    expect(samples.at(-1).cpu.pct).not.toBe(samples[0].cpu.pct);
  });

  test('a plan is answered on the server', async () => {
    const { demo, api } = world();
    const events = await open(demo, '/api/events');
    const { plans } = dataOf(await api.plans());
    expect(plans.map(plan => [plan.id, plan.waiting.length, plan.finished])).toEqual([[RUNNING, 3, false], [WAITING, 1, false], ['blog-theme/dark-mode', 0, true]]);
    for (const { id, total } of plans) expect(dataOf(await api.plan(id)).phases.flatMap(phase => phase.tasks)).toHaveLength(total);
    expect(dataOf(await api.plan(WAITING)).waiting[0]!.detail).toBeTruthy();
    expect(await api.plan('todo-api/nothing')).toMatchObject({ ok: false, status: 404 });

    expect(dataOf(await api.planAnswer(WAITING, 'q1', 'At seven')).ok).toBe(true);
    await flush();
    expect(events.events.at(-1)).toMatchObject({ name: 'plan', body: { id: WAITING, removed: false } });
    expect(dataOf(await api.plan(WAITING))).toMatchObject({ waiting: [], next: { id: 'T2' } });
    expect(await api.planAnswer(WAITING, 'q1', 'At seven')).toMatchObject({ ok: false, status: 409 });
  });

  test('a plan is archived and comes back with its questions', async () => {
    const { api } = world();
    const ids = async () => dataOf(await api.plans()).plans.filter(plan => !plan.archived).map(plan => plan.id);
    const before = await ids();
    const { id } = dataOf(await api.planArchive(WAITING));
    expect(await ids()).toEqual(before.filter(one => one !== WAITING));
    expect(dataOf(await api.plans()).plans.find(plan => plan.id === id)).toMatchObject({ archived: expect.any(String), waiting: [{ id: 'q1' }] });
    expect(await api.planArchive(WAITING)).toMatchObject({ ok: false, status: 404 });
    expect(dataOf(await api.planRestore(id)).id).toBe(WAITING);
    expect((await ids()).sort()).toEqual([...before].sort());
    expect(dataOf(await api.plan(WAITING)).waiting).toHaveLength(1);
  });

  test('a plan runs to the end until it is turned off', async () => {
    const { demo, api, advance } = world();
    const events = await open(demo, '/api/events');
    const last = (path: string) => events.events.flatMap(event => event.body.ops ?? []).findLast(([at]: [string[]]) => at.join() === path)?.[1];
    const { sessions, topic } = dataOf(await api.plan(RUNNING));
    expect(await api.planAuto(sessions[0]!, 'nothing', true)).toMatchObject({ ok: false, status: 404 });
    expect(dataOf(await api.planAuto(sessions[0]!, topic!, true)).ok).toBe(true);
    await flush();
    expect(last('claude,planAuto')).toEqual({ [sessions[0]!]: { topic, tries: 0 } });
    await advance(90_000);
    expect((await turnsOf(api, sessions[0]!)).findLast(turn => turn.role === 'user')!.text).toBe(`Continue the plan ${topic}: run plan use ${topic}, then plan show, and carry on with it.`);
    await api.planAuto(sessions[0]!, topic!, false);
    await flush();
    expect(last('claude,planAuto')).toEqual({});
  });

  test('a plan is answered through its chat', async () => {
    const { demo, api, advance } = world();
    const events = await open(demo, '/api/events');
    const plan = dataOf(await api.plan(RUNNING));
    await post(demo, 'send', { session: plan.sessions[0]!, text: answersMessage(plan.topic!, plan.waiting.map(question => ({ question, text: 'As you suggest' })), 'And one more thing') });
    expect(dataOf(await api.plan(RUNNING)).waiting).toHaveLength(3);
    await advance(90_000);
    expect(events.events.filter(event => event.name === 'plan')).toHaveLength(3);
    expect(dataOf(await api.plan(RUNNING)).waiting).toEqual([]);
  });

  test('a chat changes its model and effort, and a killed one leaves the list', async () => {
    const { demo, api } = world();
    const write = createWrite(demo.ports, DEMO_SERVER);
    const chat = async () => (await stateOf(demo)).runtime.sessions.find(one => one.name === IDLE)?.claude;
    expect(await write('claude-model', { session: IDLE, model: 'opus' })).toMatchObject({ kind: 'ok' });
    expect(await write('claude-model', { session: IDLE, effort: 'high' })).toMatchObject({ kind: 'ok' });
    expect(await chat()).toMatchObject({ model: 'claude-opus-5', effort: 'high' });
    expect(await write('stop', { session: IDLE })).toMatchObject({ kind: 'ok' });
    expect(await chat()).toBeUndefined();
  });

  test('a side chat answers, stays out of the list and ends', async () => {
    const { demo, api, advance } = world();
    const before = (await stateOf(demo)).runtime.sessions.length;
    const { name } = dataOf(await api.sideOpen(IDLE));
    expect(dataOf(await api.sideOpen(IDLE))).toMatchObject({ name, existed: true });
    expect(await api.sideOpen('claude-missing')).toMatchObject({ ok: false, status: 404 });
    await advance(1_000);
    const { runtime } = await stateOf(demo);
    expect(runtime.sides).toEqual({ [IDLE]: { name, at: expect.any(Number) } });
    expect(runtime.sessions).toHaveLength(before);

    const parent = await turnsOf(api, IDLE);
    const live = await open(demo, `/api/hl-live/${name}`);
    expect(await post(demo, 'send', { session: name, text: 'What is this about?' })).toMatchObject({ kind: 'ok' });
    await advance(90_000);
    expect(squeeze(live.names())).toContain('delta');
    const own = (await turnsOf(api, name)).filter(turn => turn.ts! >= runtime.sides![IDLE]!.at);
    expect(own.map(turn => turn.role)).toEqual(['user', 'assistant']);
    expect(await turnsOf(api, IDLE)).toEqual(parent);

    const write = createWrite(demo.ports, DEMO_SERVER);
    expect(await write('stop', { session: name })).toMatchObject({ kind: 'ok' });
    await flush();
    expect(live.events.at(-1)).toMatchObject({ name: 'gone', body: { forgotten: true } });
    expect(live.ended()).toBe(true);
    expect((await stateOf(demo)).runtime.sides).toEqual({});
  });
});

describe('with the app core', () => {
  function phone() {
    const made = world();
    const { demo } = made;
    const connection = createConnection(demo.ports);
    const write = createWrite(demo.ports, DEMO_SERVER);
    const outbox = createOutbox({ ports: demo.ports, write, link: () => connection.link() });
    const asks = createAsks({ ports: demo.ports, write, link: () => connection.link() });
    const chatOf = (name: string) =>
      createChat(name, {
        ports: demo.ports,
        api: made.api,
        connection,
        stream: streamOver(demo.ports, DEMO_SERVER),
        outbox,
        ask: {
          asks: (pending, secrets, problems) => {
            const list = asksOf(name, pending, secrets, problems);
            asks.set(name, list);
            return list;
          },
          answer: a => asks.answer(a.session, a.rid, a.decision, a.answers, a.message),
        },
        cache: { read: () => null, write: () => {} },
      });
    connection.start();
    return { ...made, connection, chatOf };
  }

  test('the list goes live and a sent message is shown once', async () => {
    const { connection, chatOf, advance } = phone();
    const chat = chatOf(IDLE);
    chat.open();
    await advance(1_000);
    expect(connection.link()).toBe('live');
    expect(chat.state()).toMatchObject({ link: 'live', loaded: true, working: false });
    void chat.send('Make the headings blue too', 'now');
    await advance(1_500);
    expect(chat.state().working).toBe(true);
    await advance(90_000);
    const state = chat.state();
    expect(state).toMatchObject({ link: 'live', working: false, live: null, outbox: [], queued: [] });
    expect(state.turns.filter(turn => turn.text === 'Make the headings blue too')).toHaveLength(1);
    expect(state.turns.at(-1)!.role).toBe('assistant');
    expect(rowsOf(state).filter(row => row.kind === 'user').map(row => row.key)).toHaveLength(2);
    chat.close();
    connection.stop();
  });

  test('no chat and no account asks for a sign-in', async () => {
    const { connection, advance } = phone();
    await advance(1_000);
    const state = connection.state();
    expect(connection.sessions().length).toBeGreaterThan(0);
    expect(connection.sessions().flatMap(session => signInCard(state, session) ?? [])).toEqual([]);
    expect(accountCards(state)).toEqual([]);
    connection.stop();
  });

  test('the request of a waiting chat is shown', async () => {
    const { connection, chatOf, advance } = phone();
    const chat = chatOf(PERMISSION);
    chat.open();
    await advance(1_000);
    expect(chat.state().asks).toMatchObject([{ kind: 'permission', tool: 'Bash' }]);
    expect(rowsOf(chat.state()).some(row => row.kind === 'ask')).toBe(true);
    chat.close();
    connection.stop();
  });
});
