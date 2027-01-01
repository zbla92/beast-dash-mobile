import { describe, expect, test } from 'bun:test';
import { createApi } from '../src/core/api';
import { MAX_CHATS, createCache } from '../src/core/cache';
import { ANSWER_TIMEOUT, EVENTS_SILENCE, LINGER, LIVE_SILENCE, NotSecureError, STATS_SILENCE, addressOf, follow, pair, type FollowStatus } from '../src/core/client';
import { SAVE_EVERY, SLOW_AFTER, createConnection } from '../src/core/connection';
import type { DashState, HttpRequest, HttpResponse, Phase, Ports, Server } from '../src/core/contract';
import { PatchError, applyOps } from '../src/core/patch';
import { SseParser } from '../src/core/sse';

const TOKEN = 'secret-token-0123456789';
const SERVER: Server = { url: 'https://dash.example', token: TOKEN, deviceId: 'device-1', name: 'dash.example' };
const HOUR = 3600e3;

const bytes = (text: string) => new TextEncoder().encode(text);
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
const frame = (name: string, body: unknown) => `event: ${name}\ndata: ${JSON.stringify(body)}\n\n`;
const session = (name: string, state = 'idle') => ({ name, claude: { state } });
const dash = (seq: number, ...sessions: unknown[]) => ({ seq, host: { hostname: 'demo' }, settings: {}, projects: [], runtime: { ts: 1, sessions }, claude: {} });
const setState = (from: number, state: string) => frame('patch', { from, to: from + 1, ops: [[['runtime', 'sessions', '0', 'claude', 'state'], state]] });

function reply(status: number, body: unknown): HttpResponse {
  return {
    status,
    headers: {},
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    async *stream() {},
  };
}

class FakeStream {
  aborted = false;
  private queue: (Uint8Array | 'end' | 'fail')[] = [];
  private wake = () => {};

  constructor(signal?: AbortSignal) {
    signal?.addEventListener('abort', () => {
      this.aborted = true;
      this.add('fail');
    });
  }

  private add(item: Uint8Array | 'end' | 'fail') {
    this.queue.push(item);
    this.wake();
  }

  async send(data: string | Uint8Array) {
    this.add(typeof data === 'string' ? bytes(data) : data);
    await settle();
  }

  async end() {
    this.add('end');
    await settle();
  }

  async fail() {
    this.add('fail');
    await settle();
  }

  async *read(): AsyncGenerator<Uint8Array> {
    while (true) {
      const item = this.queue.shift();
      if (item === undefined) await new Promise<void>(resolve => (this.wake = resolve));
      else if (item === 'end') return;
      else if (item === 'fail') throw new Error('Connection reset');
      else yield item;
    }
  }
}

function fake(server: Server | null = SERVER) {
  let clock = 1_000_000;
  let phase: Phase = 'active';
  let timers: { at: number; fn: () => void }[] = [];
  const phaseListeners = new Set<(phase: Phase) => void>();
  const store = new Map<string, string>();
  const world = {
    requests: [] as HttpRequest[],
    streams: [] as FakeStream[],
    store,
    secret: server,
    secretFails: false,
    down: false,
    hang: false,
    version: { v: 'demo' } as unknown,
    versionStatus: 200,
    events: null as HttpResponse | null,
    pairing: reply(200, { ok: true, id: 'device-2', token: 'new-token' }),
    paths: () => world.requests.map(({ method, url }) => `${method} ${new URL(url).pathname}`),
    stream: () => world.streams.at(-1)!,
    now: () => clock,
    async pass(ms: number) {
      const end = clock + ms;
      while (true) {
        const next = timers.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers = timers.filter(timer => timer !== next);
        clock = Math.max(clock, next.at);
        next.fn();
        await settle();
      }
      clock = end;
    },
    freeze(ms: number) {
      clock += ms;
      timers = timers.map(({ at, fn }) => ({ at: at + ms, fn }));
    },
    async go(next: Phase) {
      phase = next;
      for (const fn of [...phaseListeners]) fn(next);
      await settle();
    },
    timers: () => timers.length,
  };
  const ports: Ports = {
    async http(req) {
      world.requests.push(req);
      if (world.hang) return new Promise<HttpResponse>(() => {});
      if (world.down) throw new Error('No network');
      const { pathname } = new URL(req.url);
      if (pathname === '/api/version') return reply(world.versionStatus, world.version);
      if (pathname === '/api/pair') return world.pairing;
      if (world.events) return world.events;
      const stream = new FakeStream(req.signal);
      world.streams.push(stream);
      return { ...reply(200, ''), stream: () => stream.read() };
    },
    now: () => clock,
    after(ms, fn) {
      const timer = { at: clock + ms, fn };
      timers.push(timer);
      return () => {
        timers = timers.filter(other => other.fn !== fn || other.at !== timer.at);
      };
    },
    newId: () => 'id',
    kv: {
      get: key => store.get(key) ?? null,
      set: (key, value) => void store.set(key, value),
      remove: key => void store.delete(key),
    },
    secrets: {
      async read() {
        if (world.secretFails) throw new Error('Locked');
        return world.secret;
      },
      async write(next) {
        if (world.secretFails) throw new Error('Locked');
        world.secret = next;
      },
    },
    phase: {
      current: () => phase,
      onChange(fn) {
        phaseListeners.add(fn);
        return () => void phaseListeners.delete(fn);
      },
    },
  };
  return { world, ports };
}

async function connected() {
  const { world, ports } = fake();
  const connection = createConnection(ports);
  connection.start();
  await settle();
  await world.stream().send(frame('state', dash(5, session('one'), session('two'))));
  expect(connection.link()).toBe('live');
  return { world, ports, connection, stateOf: () => connection.sessions()[0]!.claude!.state };
}

describe('sse', () => {
  const all = (parser: SseParser, ...parts: string[]) => parts.flatMap(part => parser.push(bytes(part)));

  test('reads names, data, several data lines, comments and CRLF', () => {
    expect(all(new SseParser(), ': hello\r\nevent: a\r\ndata: 1\r\ndata:2\r\nid: 9\r\n\r\ndata\n\n')).toEqual([
      { name: 'a', data: '1\n2' },
      { name: 'message', data: '' },
    ]);
  });

  test('drops an event without data and forgets its name', () => {
    expect(all(new SseParser(), 'event: a\n\ndata: 1\n\n')).toEqual([{ name: 'message', data: '1' }]);
  });

  test('gives the same events for every way to cut the bytes', () => {
    const whole = bytes('event: state\r\ndata: {"t":"čšž 漢字 👩‍💻"}\r\n\r\nevent: ping\ndata: 1\n\n');
    const expected = [
      { name: 'state', data: '{"t":"čšž 漢字 👩‍💻"}' },
      { name: 'ping', data: '1' },
    ];
    for (let cut = 0; cut <= whole.length; cut++) {
      const parser = new SseParser();
      expect([...parser.push(whole.slice(0, cut)), ...parser.push(whole.slice(cut))]).toEqual(expected);
    }
    const parser = new SseParser();
    expect([...whole].flatMap(byte => parser.push(Uint8Array.of(byte)))).toEqual(expected);
  });

  test('does not keep the memory of a chunk that is used again', () => {
    const parser = new SseParser();
    const chunk = bytes('data: abc');
    parser.push(chunk);
    chunk.fill(0);
    expect(all(parser, '\n\n')).toEqual([{ name: 'message', data: 'abc' }]);
  });

  test('refuses an event over the limit, in one line or in many', () => {
    expect(() => all(new SseParser(20), 'data: ', 'x'.repeat(10), 'x'.repeat(10))).toThrow('too large');
    expect(() => all(new SseParser(20), ...Array(5).fill('data: 1\n'))).toThrow('too large');
    expect(all(new SseParser(20), ...Array(50).fill(': comment\ndata: 1\n\n'))).toHaveLength(50);
    expect(() => all(new SseParser(20), ...Array(5).fill(': comment\n'))).not.toThrow();
  });
});

describe('patch', () => {
  const sample = () => ({ runtime: { sessions: [{ name: 'one', claude: { state: 'idle' } }, { name: 'two' }] }, crashes: [1] as unknown });

  test('sets, deletes and reaches through lists', () => {
    const next = applyOps(sample(), [
      [['runtime', 'sessions', '0', 'claude', 'state'], 'working'],
      [['runtime', 'sessions', 0, 'name']],
      [['crashes'], null],
      [['nothing']],
      [['added'], { a: 1 }],
      [['added', 'b'], 2],
    ]);
    expect(next as unknown).toEqual({ runtime: { sessions: [{ claude: { state: 'working' } }, { name: 'two' }] }, crashes: null, added: { a: 1, b: 2 } });
  });

  test('leaves the old state alone and shares what did not change', () => {
    const before = sample();
    const after = applyOps(before, [[['runtime', 'sessions', '0', 'claude', 'state'], 'working']]);
    expect(before).toEqual(sample());
    expect(after.runtime.sessions[0]).not.toBe(before.runtime.sessions[0]);
    expect(after.runtime.sessions[1]).toBe(before.runtime.sessions[1]!);
  });

  test('does not write into the values of the patch', () => {
    const value = { a: 1 };
    applyOps(sample(), [[['added'], value], [['added', 'a'], 2]]);
    expect(value).toEqual({ a: 1 });
  });

  test('refuses __proto__ anywhere in a path', () => {
    for (const path of [['__proto__'], ['runtime', '__proto__', 'x'], ['runtime', '__proto__']]) {
      expect(() => applyOps(sample(), [[path, { polluted: true }]])).toThrow(PatchError);
      expect(() => applyOps(sample(), [[path]])).toThrow(PatchError);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test.each(['constructor', 'prototype'])('takes %s as a name of the state and never follows the built-in one', key => {
    expect(applyOps(sample(), [[['runtime', key], { a: 1 }], [['runtime', key, 'a'], 2]]).runtime).toMatchObject({ [key]: { a: 2 } });
    expect(() => applyOps(sample(), [[['runtime', key, 'polluted'], true]])).toThrow(PatchError);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test('refuses places that do not exist and broken ops', () => {
    const bad = [
      [['missing', 'x'], 1],
      [['toString', 'x'], 1],
      [['runtime', 'sessions', '2'], 1],
      [['runtime', 'sessions', '-1'], 1],
      [['runtime', 'sessions', 'length'], 0],
      [['runtime', 'sessions', '0']],
      [['runtime', 'sessions', '0', 'name', 'x'], 1],
      [[], 1],
      [],
      ['a', 1],
      [[{}], 1],
      null,
    ];
    for (const op of bad) expect(() => applyOps(sample(), [op])).toThrow(PatchError);
    expect(() => applyOps(sample(), null)).toThrow(PatchError);
  });
});

describe('cache', () => {
  const state = dash(1, session('one')) as unknown as DashState;

  test('gives a state back only for its own server', () => {
    const { ports } = fake();
    const cache = createCache(ports.kv);
    cache.saveState('https://a', state, 7);
    expect(cache.state('https://a')).toMatchObject({ at: 7, value: { runtime: { sessions: [{ name: 'one' }] } } });
    expect(cache.state('https://b')).toBeNull();
  });

  test('keeps the last ten chats', () => {
    const { ports, world } = fake();
    const cache = createCache(ports.kv);
    for (let i = 0; i < MAX_CHATS; i++) cache.saveChat('https://a', `chat-${i}`, { i }, i);
    cache.saveChat('https://a', 'chat-0', { i: 'again' }, 50);
    cache.saveChat('https://a', 'chat-new', { i: 'new' }, 51);
    expect(cache.chat<{ i: string }>('https://a', 'chat-0')).toEqual({ at: 50, value: { i: 'again' } });
    expect(cache.chat('https://a', 'chat-1')).toBeNull();
    expect(cache.chat('https://a', 'chat-2')).not.toBeNull();
    expect([...world.store.keys()].filter(key => key.startsWith('cache.chat.'))).toHaveLength(MAX_CHATS);
  });

  test('leaves an open sign-in out of the saved state', () => {
    const { ports, world } = fake();
    const auth = { personal: { provider: 'claude', loggedIn: false, needsLogin: true, retry: ['one'], login: { id: 'l', state: 'waiting', url: 'https://page', deviceCode: 'ABCD-1', endsAt: 9, message: '' } } };
    const open = { ...state, claude: { ...state.claude, auth } };
    createCache(ports.kv).saveState('https://a', open, 7);
    expect(world.store.get('cache.state')).not.toMatch(/https:\/\/page|ABCD/);
    expect(createCache(ports.kv).state('https://a')?.value.claude.auth).toEqual({ personal: { ...auth.personal, login: null } });
    expect(open.claude.auth.personal.login.id).toBe('l');
  });

  test('forgets the chats of another server', () => {
    const { ports, world } = fake();
    const cache = createCache(ports.kv);
    cache.saveChat('https://a', 'one', 1, 1);
    expect(cache.chat('https://b', 'one')).toBeNull();
    cache.saveChat('https://b', 'two', 2, 2);
    expect(cache.chat('https://a', 'one')).toBeNull();
    expect(world.store.has('cache.chat.one')).toBe(false);
    cache.clear();
    expect(world.store.size).toBe(0);
  });

  test('survives broken values and a full disk', () => {
    const { ports, world } = fake();
    world.store.set('cache.state', '{"url":"https://a","value":').set('cache.chats', '7');
    const cache = createCache(ports.kv);
    expect(cache.state('https://a')).toBeNull();
    expect(cache.chat('https://a', 'one')).toBeNull();
    const full = createCache({ ...ports.kv, set: () => { throw new Error('Full'); } });
    expect(() => full.saveState('https://a', state, 1)).not.toThrow();
    expect(() => full.saveChat('https://a', 'one', 1, 1)).not.toThrow();
  });
});

describe('pair', () => {
  test('reads an address', () => {
    expect(addressOf(' dash.example ')).toBe('https://dash.example');
    expect(addressOf('https://dash.example:8443/chats?x=1')).toBe('https://dash.example:8443');
    expect(addressOf('http://127.0.0.1:9000')).toBe('http://127.0.0.1:9000');
    for (const bad of ['', '  ', 'ftp://dash.example', 'https://me:pass@dash.example', 'https://', 'two words']) expect(addressOf(bad)).toBeNull();
  });

  test('pairs as a tool and stores the server', async () => {
    const { world, ports } = fake(null);
    const expected = { url: 'https://dash.example', token: 'new-token', deviceId: 'device-2', name: 'dash.example' };
    expect(await pair(ports, 'dash.example', ' AB12-CD34 ', 'Phone')).toEqual(expected);
    expect(world.secret).toEqual(expected);
    expect(world.paths()).toEqual(['GET /api/version', 'POST /api/pair']);
    expect(JSON.parse(world.requests[1]!.body as string)).toEqual({ code: 'AB12-CD34', label: 'Phone', kind: 'tool' });
    expect(world.timers()).toBe(0);
    expect([...world.store.values()].join()).not.toContain('new-token');
  });

  test.each([
    [400, 'bad-code'],
    [429, 'too-many-tries'],
    [409, 'too-many-devices'],
    [500, 'refused'],
    [200, 'refused'],
  ] as const)('explains status %i', async (status, error) => {
    const { world, ports } = fake(null);
    world.pairing = reply(status, { ok: false, error: 'no' });
    expect(await pair(ports, 'dash.example', 'AB12CD34', 'Phone')).toMatchObject({ error, status });
    expect(world.secret).toBeNull();
  });

  test('sends no code when the address, the code or the version is wrong', async () => {
    const { world, ports } = fake(null);
    expect(await pair(ports, 'ftp://x', 'AB12CD34', 'Phone')).toMatchObject({ error: 'bad-address' });
    expect(await pair(ports, 'dash.example', '  ', 'Phone')).toMatchObject({ error: 'bad-code' });
    expect(world.requests).toHaveLength(0);
    world.version = { v: 'demo', api: 9, apiMin: 2 };
    expect(await pair(ports, 'dash.example', 'AB12CD34', 'Phone')).toMatchObject({ error: 'app-too-old' });
    world.version = { v: 'demo', api: 0 };
    expect(await pair(ports, 'dash.example', 'AB12CD34', 'Phone')).toMatchObject({ error: 'server-too-old' });
    world.version = '<html>Sign in to the wifi</html>';
    expect(await pair(ports, 'dash.example', 'AB12CD34', 'Phone')).toMatchObject({ error: 'unreachable' });
    expect(world.paths()).not.toContain('POST /api/pair');
  });

  test('gives up on a silent server and tells plain http apart', async () => {
    const { world, ports } = fake(null);
    world.hang = true;
    const waiting = pair(ports, 'dash.example', 'AB12CD34', 'Phone');
    await world.pass(ANSWER_TIMEOUT);
    expect(await waiting).toMatchObject({ error: 'unreachable' });
    expect(world.requests[0]!.signal!.aborted).toBe(true);
    const strict: Ports = { ...ports, http: async () => { throw new NotSecureError(); } };
    expect(await pair(strict, 'http://dash.example', 'AB12CD34', 'Phone')).toMatchObject({ error: 'not-secure' });
  });

  test('says so when the key cannot be stored', async () => {
    const { world, ports } = fake(null);
    world.secretFails = true;
    expect(await pair(ports, 'dash.example', 'AB12CD34', 'Phone')).toMatchObject({ error: 'refused' });
  });

  test('forgets what another server left behind', async () => {
    const { world, ports } = fake(null);
    const cache = createCache(ports.kv);
    cache.saveState('https://other.example', dash(1) as unknown as DashState, 1);
    cache.saveChat('https://other.example', 'one', 1, 1);
    world.store.set('draft.one', 'half a message');
    await pair(ports, 'dash.example', 'AB12CD34', 'Phone');
    expect([...world.store.keys()]).toEqual(['draft.one']);
  });
});

describe('connection', () => {
  test('goes live with the first state and follows patches', async () => {
    const { world, connection, stateOf } = await connected();
    expect(world.paths()).toEqual(['GET /api/version', 'GET /api/events']);
    for (const { headers } of world.requests) expect(headers!.authorization).toBe(`Bearer ${TOKEN}`);
    expect(connection.savedAt()).toBeNull();
    let calls = 0;
    const off = connection.subscribe(() => calls++);
    await world.stream().send(setState(5, 'working'));
    expect(stateOf()).toBe('working');
    expect(connection.state()!.seq).toBe(6);
    expect(calls).toBe(1);
    off();
    await world.stream().send(setState(6, 'idle'));
    expect(calls).toBe(1);
  });

  test('is not live before the state arrives', async () => {
    const { world, ports } = fake();
    const connection = createConnection(ports);
    expect(connection.link()).toBe('connecting');
    connection.start();
    await settle();
    await world.stream().send(frame('ping', 1));
    expect(connection.link()).toBe('connecting');
    expect(connection.sessions()).toBe(connection.sessions());
  });

  test('ignores unknown events and fields', async () => {
    const { world, connection } = await connected();
    await world.stream().send(frame('stats', { cpu: 1 }) + 'event: later\ndata: not json\n\n' + setState(5, 'something-new'));
    expect(connection.link()).toBe('live');
  });

  test.each([
    ['a missed patch', setState(7, 'working')],
    ['a patch that does not fit', frame('patch', { from: 5, to: 6, ops: [[['runtime', 'sessions', '9', 'name'], 'x']] })],
    ['a refused name', frame('patch', { from: 5, to: 6, ops: [[['__proto__', 'x'], 1]] })],
    ['a patch that removes the list', frame('patch', { from: 5, to: 6, ops: [[['runtime', 'sessions']]] })],
    ['broken json', 'event: patch\ndata: {"from":5,\n\n'],
    ['a state without a list', frame('state', { seq: 9 })],
  ])('takes the whole state again after %s', async (_, message) => {
    const { world, connection, stateOf } = await connected();
    const broken = world.stream();
    await broken.send(message + setState(5, 'error'));
    expect(connection.link()).toBe('stale');
    expect(stateOf()).toBe('idle');
    expect(broken.aborted).toBe(true);
    await world.pass(1000);
    await world.stream().send(frame('state', dash(20, session('one', 'working'))));
    expect(connection.link()).toBe('live');
    expect(stateOf()).toBe('working');
    await world.stream().send(setState(20, 'idle'));
    expect(stateOf()).toBe('idle');
  });

  test('a silent open stream is dead after 45 s, a ping keeps it', async () => {
    const { world, connection } = await connected();
    await world.pass(EVENTS_SILENCE - 1);
    await world.stream().send(frame('ping', 1));
    const lastByte = world.now();
    await world.pass(EVENTS_SILENCE - 1);
    expect(connection.link()).toBe('live');
    const silent = world.stream();
    await world.pass(1);
    expect(connection.link()).toBe('stale');
    expect(connection.savedAt()).toBe(lastByte);
    expect(silent.aborted).toBe(true);
    await world.pass(1000);
    expect(world.streams).toHaveLength(2);
  });

  test('after its first stats a silent stream is dead after 12 s, and a new one gets 45 s again', async () => {
    const { world, connection } = await connected();
    await world.stream().send(frame('stats', { cpu: 1 }));
    await world.pass(STATS_SILENCE - 1);
    await world.stream().send(frame('ping', 1));
    await world.pass(STATS_SILENCE - 1);
    expect(connection.link()).toBe('live');
    const silent = world.stream();
    await world.pass(1);
    expect(connection.link()).toBe('stale');
    expect(silent.aborted).toBe(true);
    await world.pass(1000);
    await world.stream().send(frame('state', dash(6, session('one'))));
    await world.pass(EVENTS_SILENCE - 1);
    expect(connection.link()).toBe('live');
    expect(world.streams).toHaveLength(2);
  });

  test('a late event of a dead stream changes nothing', async () => {
    const { world, ports } = fake();
    const chunks = Promise.withResolvers<Uint8Array>();
    const deaf: Ports = {
      ...ports,
      http: async req => (req.url.endsWith('/events') ? { ...reply(200, ''), async *stream() { yield await chunks.promise; } } : ports.http(req)),
    };
    const connection = createConnection(deaf);
    connection.start();
    await settle();
    await world.pass(EVENTS_SILENCE);
    chunks.resolve(bytes(frame('state', dash(1, session('one')))));
    connection.stop();
    await settle();
    expect(connection.state()).toBeNull();
    expect(connection.link()).toBe('connecting');
  });

  test('retries after 1, 2, 5, 10 and then every 10 s, and starts over after a success', async () => {
    const { world, connection } = await connected();
    world.down = true;
    const lost = world.now();
    const tries = () => world.requests.length;
    await world.stream().fail();
    expect(connection.link()).toBe('stale');
    const at: number[] = [];
    for (let before = tries(); at.length < 6; ) {
      await world.pass(500);
      if (tries() > before) at.push(world.now() - lost);
      before = tries();
    }
    expect(at).toEqual([1000, 3000, 8000, 18000, 28000, 38000]);
    expect(connection.link()).toBe('offline');
    expect(connection.sessions()).toHaveLength(2);
    expect(connection.savedAt()).toBe(lost);
    world.down = false;
    await world.pass(10_000);
    await world.stream().send(frame('state', dash(1, session('one'))));
    expect(connection.link()).toBe('live');
    await world.stream().end();
    const before = tries();
    await world.pass(1000);
    expect(tries()).toBeGreaterThan(before);
  });

  test('a request without an answer is given up', async () => {
    const { world, ports } = fake();
    world.hang = true;
    const connection = createConnection(ports);
    connection.start();
    await settle();
    await world.pass(ANSWER_TIMEOUT);
    expect(connection.link()).toBe('offline');
    world.hang = false;
    await world.pass(1000);
    await world.stream().send(frame('state', dash(1)));
    expect(connection.link()).toBe('live');
  });

  test('keeps the stream for 5 s in the background, then closes it', async () => {
    const { world, connection } = await connected();
    await world.go('background');
    await world.pass(LINGER - 1);
    expect(connection.link()).toBe('live');
    await world.go('active');
    await world.pass(LINGER);
    expect(connection.link()).toBe('live');
    expect(world.streams).toHaveLength(1);
    await world.go('background');
    await world.pass(LINGER);
    expect(connection.link()).toBe('stale');
    expect(world.stream().aborted).toBe(true);
    const requests = world.requests.length;
    await world.pass(HOUR);
    expect(world.requests).toHaveLength(requests);
    expect(world.timers()).toBe(0);
    await world.go('active');
    expect(connection.link()).toBe('stale');
    await world.stream().send(frame('state', dash(90, session('one', 'working'))));
    expect(connection.link()).toBe('live');
    expect(connection.sessions()).toHaveLength(1);
  });

  test('an hour of sleep with frozen timers does not look live', async () => {
    const { world, connection } = await connected();
    const old = world.stream();
    const seen: string[] = [];
    await world.go('background');
    world.freeze(HOUR);
    connection.subscribe(() => seen.push(connection.link()));
    await world.go('active');
    expect(seen).toEqual(['stale']);
    expect(connection.link()).toBe('stale');
    expect(old.aborted).toBe(true);
    expect(world.streams).toHaveLength(2);
  });

  test('coming back retries at once instead of waiting', async () => {
    const { world, connection } = await connected();
    world.down = true;
    await world.stream().fail();
    await world.pass(20_000);
    expect(connection.link()).toBe('offline');
    await world.go('background');
    world.down = false;
    await world.go('active');
    await world.stream().send(frame('state', dash(1)));
    expect(connection.link()).toBe('live');
  });

  test('started in the background it waits for the app', async () => {
    const { world, ports } = fake();
    await world.go('background');
    const connection = createConnection(ports);
    connection.start();
    await world.pass(HOUR);
    expect(world.requests).toHaveLength(0);
    connection.retry();
    await settle();
    expect(world.requests).toHaveLength(0);
    await world.go('active');
    expect(world.streams).toHaveLength(1);
  });

  test('401 with pair: true is unpaired and stops, and pairing again brings it back', async () => {
    const { world, connection } = await connected();
    world.store.set('draft.one', 'half a message');
    world.events = reply(401, { error: 'This device is not paired', pair: true });
    await world.stream().end();
    await world.pass(1000);
    expect(connection.link()).toBe('unpaired');
    expect(connection.savedAt()).not.toBeNull();
    const requests = world.requests.length;
    await world.pass(HOUR);
    expect(world.requests).toHaveLength(requests);
    expect(world.store.get('draft.one')).toBe('half a message');
    world.events = null;
    world.secret = { ...SERVER, token: 'second-token' };
    connection.retry();
    expect(connection.link()).toBe('stale');
    await settle();
    expect(world.requests.at(-1)!.headers!.authorization).toBe('Bearer second-token');
    await world.stream().send(frame('state', dash(1)));
    expect(connection.link()).toBe('live');
  });

  test('a lost network does not turn unpaired into offline', async () => {
    const { world, connection } = await connected();
    world.events = reply(401, { pair: true });
    await world.stream().end();
    await world.pass(1000);
    world.down = true;
    await world.go('background');
    await world.pass(HOUR);
    await world.go('active');
    await world.pass(60_000);
    expect(connection.link()).toBe('unpaired');
  });

  test('401 without pair and other errors are a lost connection', async () => {
    for (const answer of [reply(401, 'Proxy login'), reply(401, { pair: 'yes' }), reply(502, 'Bad gateway')]) {
      const { world, ports } = fake();
      world.events = answer;
      const connection = createConnection(ports);
      connection.start();
      await settle();
      expect(connection.link()).toBe('connecting');
      world.events = null;
      await world.pass(1000);
      expect(world.streams).toHaveLength(1);
    }
  });

  test('no stored server is unpaired, a locked store is not', async () => {
    const { world, ports } = fake(null);
    const connection = createConnection(ports);
    connection.start();
    await settle();
    expect(connection.link()).toBe('unpaired');
    expect(world.requests).toHaveLength(0);
    const locked = fake();
    locked.world.secretFails = true;
    const other = createConnection(locked.ports);
    other.start();
    await settle();
    expect(other.link()).toBe('connecting');
    locked.world.secretFails = false;
    await locked.world.pass(1000);
    expect(locked.world.streams).toHaveLength(1);
  });

  test.each([
    ['app-too-old', { v: 'demo', api: 5, apiMin: 2 }],
    ['server-too-old', { v: 'demo', api: 0 }],
  ] as const)('%s sends nothing more until the app comes back', async (link, version) => {
    const { world, ports } = fake();
    world.version = version;
    const connection = createConnection(ports);
    connection.start();
    await settle();
    expect(connection.link()).toBe(link);
    await world.pass(HOUR);
    expect(world.paths()).toEqual(['GET /api/version', 'GET /api/events']);
    expect(world.stream().aborted).toBe(true);
    world.version = { v: 'demo', api: 1, apiMin: 1 };
    await world.go('background');
    await world.go('active');
    await world.stream().send(frame('state', dash(1)));
    expect(connection.link()).toBe('live');
  });

  test('a newer server that still takes this app is fine', async () => {
    const { world, ports } = fake();
    world.version = { v: 'demo', api: 7, apiMin: 1, later: true };
    createConnection(ports).start();
    await settle();
    expect(world.streams).toHaveLength(1);
  });

  test('a wifi login page is not the server', async () => {
    const { world, ports } = fake();
    world.version = '<html></html>';
    const connection = createConnection(ports);
    connection.start();
    await settle();
    expect(connection.link()).toBe('connecting');
    expect(world.streams).toHaveLength(1);
    expect(world.stream().aborted).toBe(true);
  });

  test('asks for the stream before the version has answered, and reads it only after', async () => {
    const { world, ports } = fake();
    let answer = () => {};
    const held = new Promise<void>(resolve => (answer = resolve));
    const http: Ports['http'] = async request => {
      const response = await ports.http(request);
      if (request.url.endsWith('/api/version')) await held;
      return response;
    };
    const connection = createConnection({ ...ports, http });
    connection.start();
    await settle();
    expect(world.paths()).toEqual(['GET /api/version', 'GET /api/events']);
    await world.stream().send(frame('state', dash(1, session('one'))));
    expect(connection.link()).toBe('connecting');
    answer();
    await settle();
    expect(connection.link()).toBe('live');
  });

  test.each([
    ['a server that is too new', { v: 'demo', api: 5, apiMin: 2 }, 200, 'app-too-old'],
    ['a phone that is not paired', { pair: true }, 401, 'unpaired'],
  ] as const)('%s is known while the stream has not answered', async (_, version, status, link) => {
    const { world, ports } = fake();
    world.version = version;
    world.versionStatus = status;
    let signal: AbortSignal | undefined;
    const http: Ports['http'] = request => {
      if (!request.url.endsWith('/api/events')) return ports.http(request);
      signal = request.signal;
      return new Promise(() => {});
    };
    const connection = createConnection({ ...ports, http });
    connection.start();
    await settle();
    expect(connection.link()).toBe(link);
    expect(signal!.aborted).toBe(true);
  });

  test('the stored state is shown as stale with its time', async () => {
    const first = await connected();
    const at = first.world.now();
    first.connection.stop();
    const { world, ports } = fake();
    for (const [key, value] of first.world.store) world.store.set(key, value);
    world.down = true;
    world.freeze(HOUR);
    const connection = createConnection(ports);
    const seen: string[] = [];
    connection.subscribe(() => seen.push(connection.link()));
    connection.start();
    await settle();
    expect(connection.sessions().map(({ name }) => name)).toEqual(['one', 'two']);
    expect(connection.savedAt()).toBe(at);
    await world.pass(60_000);
    expect(new Set(seen)).toEqual(new Set(['stale', 'offline']));
    expect(connection.savedAt()).toBe(at);
  });

  test('with the address known, the stored state and numbers are there before any answer', async () => {
    const first = await connected();
    const numbers = { ts: 7, cpu: { pct: 12 }, mem: { total: 2 }, net: {}, hogs: [{ pid: 1 }] };
    await first.world.stream().send(frame('stats', numbers));
    first.world.freeze(SAVE_EVERY);
    await first.world.stream().send(setState(5, 'working'));
    first.connection.stop();
    const { world, ports } = fake();
    for (const [key, value] of first.world.store) world.store.set(key, value);
    const connection = createConnection(ports);
    connection.start(SERVER.url);
    expect(connection.link()).toBe('stale');
    expect(connection.sessions().map(({ name }) => name)).toEqual(['one', 'two']);
    const { hogs: _, ...kept } = numbers;
    expect(connection.stats() as unknown).toEqual(kept);
    const other = createConnection(ports);
    other.start('https://other.example');
    expect(other.link()).toBe('connecting');
    expect(other.stats()).toBeNull();
  });

  test('a long wait is slow after 4 s, and the wait starts again when the app comes back', async () => {
    const { world, ports, connection } = await connected();
    world.hang = true;
    await world.stream().end();
    await world.pass(SLOW_AFTER - 1);
    expect(connection.slow()).toBe(false);
    await world.pass(1);
    expect(connection.slow()).toBe(true);
    await world.go('background');
    await world.pass(HOUR);
    await world.go('active');
    expect(connection.link()).toBe('stale');
    expect(connection.slow()).toBe(false);
    await world.pass(SLOW_AFTER);
    expect(connection.slow()).toBe(true);
    world.hang = false;
    connection.retry();
    await settle();
    await world.stream().send(frame('state', dash(9)));
    expect(connection.link()).toBe('live');
    expect(connection.slow()).toBe(false);
    expect(ports.phase.current()).toBe('active');
  });

  test('a stored state takes no patches', async () => {
    const first = await connected();
    first.connection.stop();
    const { world, ports } = fake();
    for (const [key, value] of first.world.store) world.store.set(key, value);
    const connection = createConnection(ports);
    connection.start();
    await settle();
    await world.stream().send(setState(5, 'working'));
    expect(connection.link()).toBe('stale');
    expect(connection.sessions()[0]!.claude!.state).toBe('idle');
  });

  test('a new stream takes no patch before its own state', async () => {
    const { world, connection, stateOf } = await connected();
    await world.stream().end();
    await world.pass(1000);
    await world.stream().send(setState(5, 'working'));
    expect(connection.link()).toBe('stale');
    expect(stateOf()).toBe('idle');
  });

  test('a slow read of the old key does not bring the old server back', async () => {
    const { world, ports } = fake();
    const slow = Promise.withResolvers<Server | null>();
    const reads = [slow.promise, Promise.resolve({ ...SERVER, url: 'https://other.example' })];
    const connection = createConnection({ ...ports, secrets: { ...ports.secrets, read: () => reads.shift()! } });
    connection.start();
    connection.retry();
    await settle();
    await world.stream().send(frame('state', dash(1, session('other'))));
    slow.resolve(SERVER);
    await settle();
    expect(connection.link()).toBe('live');
    expect(connection.sessions().map(({ name }) => name)).toEqual(['other']);
    expect(world.requests.every(({ url }) => url.startsWith('https://other.example'))).toBe(true);
  });

  test('the state of another server is never shown', async () => {
    const { world, connection } = await connected();
    world.secret = { ...SERVER, url: 'https://other.example' };
    connection.retry();
    await settle();
    expect(connection.sessions()).toEqual([]);
    expect(connection.link()).toBe('connecting');
  });

  test('stores at most every 30 s, and when the app leaves', async () => {
    const { world } = await connected();
    const stored = () => JSON.parse(world.store.get('cache.state')!);
    const stateOf = () => stored().value.runtime.sessions[0].claude.state;
    await world.stream().send(setState(5, 'working'));
    expect(stateOf()).toBe('idle');
    await world.pass(SAVE_EVERY);
    await world.stream().send(setState(6, 'permission'));
    expect(stateOf()).toBe('permission');
    await world.pass(1000);
    await world.stream().send(setState(7, 'error'));
    await world.go('background');
    expect(stateOf()).toBe('error');
    expect(stored().at).toBe(world.now());
  });

  const sample = (ts: number) => ({ ts, cpu: { pct: ts, cores: [ts, 0] }, mem: { used: 1, total: 4 }, gpu: null, net: { rxRate: 10.4, txRate: 20.6 } });
  const past = (count: number) => {
    const t = Array.from({ length: count }, (_, i) => i + 1);
    return { t, cpu: t, mem: t, gpu: t, net: t.map(n => [n, n]), cores: t.map(n => [n, 0]) };
  };

  test('a measurement wakes only those who follow the measurements', async () => {
    const { world, connection } = await connected();
    let calls = 0;
    let measured = 0;
    connection.subscribe(() => calls++);
    const off = connection.subscribeStats(() => measured++);
    await world.stream().send(frame('history', past(2)) + frame('stats', sample(3)));
    expect(connection.stats()).toMatchObject({ ts: 3 });
    expect([calls, measured]).toEqual([0, 2]);
    off();
    await world.stream().send(frame('stats', sample(4)));
    expect(connection.stats()).toMatchObject({ ts: 4 });
    expect([calls, measured]).toEqual([0, 2]);
  });

  test('the history grows by one sample and keeps the last 180', async () => {
    const { world, connection } = await connected();
    await world.stream().send(frame('history', past(180)) + frame('stats', sample(180)));
    expect(connection.history()!.t).toHaveLength(180);
    await world.stream().send(frame('stats', sample(181)));
    const history = connection.history()!;
    for (const points of Object.values(history)) expect(points).toHaveLength(180);
    expect([history.t[0], history.t.at(-1)]).toEqual([2, 181]);
    expect([history.cpu, history.mem, history.gpu, history.net, history.cores].map(points => points.at(-1))).toEqual([181, 25, 0, [10, 21], [181, 0]]);
  });

  test('the measurements stay while the line is down and go with the server', async () => {
    const { world, connection } = await connected();
    await world.stream().send(frame('history', past(2)) + frame('stats', sample(3)));
    world.down = true;
    await world.stream().fail();
    expect(connection.link()).not.toBe('live');
    expect(connection.stats()).toMatchObject({ ts: 3 });
    expect(connection.history()!.t).toEqual([1, 2, 3]);
    world.secret = { ...SERVER, url: 'https://other.example' };
    connection.retry();
    await settle();
    expect(connection.stats()).toBeNull();
    expect(connection.history()).toBeNull();
  });

  test('a plan event reaches those who asked for it and nobody else', async () => {
    const { world, connection } = await connected();
    const events: unknown[] = [];
    let calls = 0;
    connection.subscribe(() => calls++);
    const off = connection.onPlan(event => events.push(event));
    const event = { id: 'app/topic', mtime: 5, removed: false };
    await world.stream().send(frame('plan', event));
    off();
    await world.stream().send(frame('plan', event));
    expect(events).toEqual([event]);
    expect(calls).toBe(0);
  });

  test('stop closes everything', async () => {
    const { world, connection } = await connected();
    connection.stop();
    await settle();
    expect(world.stream().aborted).toBe(true);
    expect(world.timers()).toBe(0);
    expect(connection.link()).toBe('stale');
    const requests = world.requests.length;
    connection.retry();
    await world.go('background');
    await world.go('active');
    await world.pass(HOUR);
    expect(world.requests).toHaveLength(requests);
  });

  test('stop from inside a listener is obeyed', async () => {
    const { world, connection } = await connected();
    connection.subscribe(() => connection.stop());
    connection.retry();
    await world.pass(HOUR);
    expect(world.streams).toHaveLength(1);
    expect(world.timers()).toBe(0);
  });

  test('the token stays out of the store and the console', async () => {
    const { world, connection } = await connected();
    world.down = true;
    await world.stream().fail();
    await world.pass(60_000);
    connection.stop();
    expect(JSON.stringify([...world.store])).not.toContain(TOKEN);
    for (const file of ['client', 'connection', 'cache', 'sse', 'patch']) {
      expect(await Bun.file(`${import.meta.dir}/../src/core/${file}.ts`).text()).not.toContain('console.');
    }
  });
});

describe('follow', () => {
  test('gives the stream of one chat the same rules with its own silence', async () => {
    const { world, ports } = fake();
    const seen: FollowStatus[] = [];
    const follower = follow(ports, {
      silence: LIVE_SILENCE,
      open: signal => createApi(ports, SERVER).live('one', signal),
      onEvent: ({ name }) => (name === 'snapshot' ? 'live' : 'ok'),
      onStatus: status => seen.push(status),
    });
    follower.start();
    await settle();
    expect(world.paths()).toEqual(['GET /api/hl-live/one']);
    await world.stream().send(frame('snapshot', { ev: 'snapshot' }));
    await world.pass(LIVE_SILENCE);
    expect(seen).toEqual(['live', 'connecting']);
    expect(world.stream().aborted).toBe(true);
    follower.stop();
    expect(world.timers()).toBe(0);
  });
});
