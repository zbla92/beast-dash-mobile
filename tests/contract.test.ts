import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApi, type Api, type Reply } from '../src/core/api';
import { asksOf, createAsks } from '../src/core/ask';
import { createAttachments, type Transfer } from '../src/core/attachments';
import { sendSlash } from '../src/core/context';
import type { DashState, HttpRequest, HttpResponse, Ports, ScheduleJob, Server } from '../src/core/contract';
import { DEMO_SERVER, createDemo } from '../src/core/demo';
import { createDictation } from '../src/core/dictation';
import { switchModel } from '../src/core/model';
import { killChat, renameChat } from '../src/core/newchat';
import { createOutbox, createWrite, type Write } from '../src/core/outbox';
import { SseParser } from '../src/core/sse';

interface Route {
  query?: string[];
  body?: string[] | 'bytes';
  reply?: string;
  events?: Record<string, string>;
  errors?: Record<string, string>;
}
interface List {
  routes: Record<string, Route>;
  errors: Record<string, string>;
  shapes: Record<string, string | Record<string, string>>;
}
type Http = Ports['http'];

const list: List = JSON.parse(readFileSync(join(import.meta.dir, '../fixtures/app-contract.json'), 'utf8'));
const { routes, shapes } = list;
const TOKEN = 'fixture-token-'.padEnd(43, '0');
const LEFT_OUT = / is missing, .*\|null$|\.(settings\.accounts|settings\.folderAccounts|secrets|problems) is missing/;

const choices = (type: string): string[] =>
  type.split('|').flatMap(one => {
    const shape = shapes[one];
    return typeof shape === 'string' ? choices(shape) : [one];
  });

function fits(type: string, value: any): boolean {
  if (type === 'any') return true;
  if (type === 'null') return value === null;
  if (type === 'true') return value === true;
  if (type.startsWith("'")) return value === type.slice(1, -1);
  if (type.endsWith('[]')) return Array.isArray(value);
  const shape = shapes[type];
  if (!shape && !type.endsWith('{}')) return typeof value === type;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.entries(shape ?? {}).every(([field, t]) => field.endsWith('?') || !/^('[^|]*'|true)$/.test(t) || fits(t, value[field]));
}

function check(type: string, value: any, at: string): string[] {
  const one = choices(type).find(t => fits(t, value));
  if (!one) return [`${at} is ${JSON.stringify(value)?.slice(0, 80)}, the app reads ${type}`];
  if (one.endsWith('[]')) return value.flatMap((v: unknown, i: number) => check(one.slice(0, -2), v, `${at}[${i}]`));
  if (one.endsWith('{}')) return Object.entries(value).flatMap(([key, v]) => check(one.slice(0, -2), v, `${at}.${key}`));
  return Object.entries(shapes[one] ?? {}).flatMap(([field, t]) => {
    const name = field.replace(/\?$/, '');
    if (!Object.hasOwn(value, name)) return field === name ? [`${at}.${name} is missing, the app reads ${t}`] : [];
    return check(t, value[name], `${at}.${name}`);
  });
}

function routeOf({ method, url }: HttpRequest): string {
  const { pathname, searchParams } = new URL(url);
  const found = Object.keys(routes).filter(route => {
    const [verb, address] = route.split(' ') as [string, string];
    const [path, fixed] = address.split('?') as [string, string?];
    const [name, value] = fixed?.split('=') ?? [];
    return verb === method && new RegExp(`^/api/${path.replace(/:\w+$/, '.+').replace(/:\w+/g, '[^/]+')}$`).test(pathname) && (!name || searchParams.get(name) === value);
  });
  return found.sort((a, b) => b.length - a.length)[0] ?? `${method} ${pathname}`;
}

function guard(http: Http) {
  const wrong = new Set<string>(), answered = new Set<string>();
  const note = (type: string, value: unknown, at: string) => check(type, value, at).forEach(line => wrong.add(line.replace(/\[\d+\]/g, '[]')));
  const guarded: Http = async request => {
    const route = routeOf(request), known = routes[route], response = await http(request);
    if (!known) wrong.add(`${route} is not in the list`);
    if (!known || known.reply === 'bytes') return response;
    const good = response.status >= 200 && response.status < 300;
    return {
      ...response,
      async text() {
        const text = await response.text();
        if (good) answered.add(route);
        note(good ? known.reply! : (known.errors?.[response.status] ?? list.errors[response.status] ?? list.errors['*']!), JSON.parse(text), `${route} ${response.status}:`);
        return text;
      },
      async *stream() {
        const parser = new SseParser();
        for await (const chunk of response.stream()) {
          for (const { name, data } of parser.push(chunk)) {
            if (!known.events?.[name]) continue;
            answered.add(`${route} ${name}`);
            note(known.events[name], JSON.parse(data), `${route}, event ${name}:`);
          }
          yield chunk;
        }
      },
    };
  };
  return { http: guarded, wrong, answered };
}

function good<T>(reply: Reply<T>): T {
  if (!reply.ok) throw new Error(`${reply.status} ${reply.failure}: ${reply.error}`);
  return reply.data;
}

const read = async (response: HttpResponse) => {
  try {
    for await (const _ of response.stream());
  } catch {
    return;
  }
};

async function walk(ports: Pick<Ports, 'http' | 'after'>, server: Pick<Server, 'url' | 'token'>, idle: string) {
  const api = createApi(ports, server), write = createWrite(ports, server);
  const found = server.url === DEMO_SERVER.url ? 404 : 200;
  const call = async (path: string, body?: ArrayBuffer) => {
    const response = await ports.http({ method: body ? 'POST' : 'GET', url: `${server.url}/api/${path}`, headers: { authorization: `Bearer ${server.token}` }, body });
    await response.text();
    return response.status;
  };
  const stateOf = async (): Promise<DashState> => {
    const once = new AbortController(), parser = new SseParser();
    let state: DashState | undefined;
    for await (const chunk of (await api.events(once.signal)).stream()) {
      const first = parser.push(chunk).find(event => event.name === 'state');
      if (!first) continue;
      state = JSON.parse(first.data);
      break;
    }
    once.abort();
    return state!;
  };
  const abort = new AbortController();
  const reading = [read(await api.events(abort.signal))];
  good(await api.version());
  expect(await call('pair')).toBe(found);
  expect(await call('state')).toBe(found);
  const state = await stateOf();
  for (const { name } of state.runtime.sessions) {
    reading.push(read(await api.live(name, abort.signal)));
    const page = good(await api.transcript(name, { n: 200 }));
    await api.transcript(name, { ver: page.ver });
    const first = page.turns?.[0];
    if (page.sessionId && first) await api.past(name, { sid: page.sessionId, before: first.id, ts: first.ts });
    const tools = (page.turns ?? []).flatMap(turn => turn.steps ?? []).filter(step => step.k === 'tool');
    for (const { id } of tools) await api.tool(id, { session: name });
  }
  await api.tool('toolu_nobody', { session: idle });
  const { plans } = good(await api.plans());
  for (const { id } of plans) good(await api.plan(id));
  for (const { id, waiting } of plans) for (const { id: q } of waiting) await api.planAnswer(id, q, 'Yes');
  const planned = plans.find(plan => plan.sessions.length && plan.topic)!;
  for (const on of [true, false]) good(await api.planAuto(planned.sessions[0]!, planned.topic!, on));
  good(await api.planRestore(good(await api.planArchive(plans[0]!.id)).id));
  good(await api.watching('phone-1', idle, true));
  good(await api.claudeSeen(idle));
  good(await api.claudeHandled(idle));
  good(await api.claudeUnread(idle));
  good(await api.glance(idle));
  await api.clientLog({ ua: 'Beast Dash app', msg: 'Error: a', where: 'Chats' });
  expect(await call(`paste-image?ext=jpg&session=${idle}`, new ArrayBuffer(12))).toBe(200);
  expect(await call('transcribe')).toBe(found);
  expect(await write('transcribe/warm', {})).toMatchObject({ kind: 'ok' });
  expect(await call('transcribe?lang=en', new ArrayBuffer(4000))).toBe(200);
  await call('push/key');
  await write('push-subscribe', { subscription: { endpoint: 'https://push.example/1', keys: { p256dh: 'a', auth: 'b' } }, label: 'Phone' });
  await write('push-unsubscribe', { endpoint: 'https://push.example/1' });
  await write('push-ios-subscribe', { token: 'ab'.repeat(32), key: Buffer.alloc(32).toString('base64'), env: 'sandbox', label: 'Phone' });
  await write('push-ios-unsubscribe', { token: 'ab'.repeat(32) });
  await api.codexModels('codex');
  await api.pull('acme/shop', 1);
  await api.appVersions();
  await api.sendFailed(idle, true);
  await api.longDismiss(idle);
  const started = await api.signInStart('personal');
  for (let i = 0; i < 40 && found === 200 && !(await stateOf()).claude.auth?.personal?.login?.url; i++) await new Promise(next => setTimeout(next, 50));
  await api.signInCode('personal', started.ok ? started.data.login.id : '', 'GOOD');
  await api.signInCancel('personal');

  for (const { name, claude } of state.runtime.sessions) {
    const ask = claude?.ask;
    if (ask?.kind === 'question') await write('hl-answer', { session: name, rid: ask.rid, decision: 'deny', message: 'No' });
    else if (ask && found === 404) await write('hl-answer', { session: name, rid: ask.rid, decision: 'allow' });
    else if (ask) await write('answer', { session: name, since: ask.at, choice: 'allow' });
  }
  for (const { id, kind } of state.secrets ?? []) await write(`secret/${id}/${kind === 'secret' ? 'answer' : 'decline'}`, kind === 'secret' ? { value: 'demo' } : {});
  await write('secret/none/answer', { value: 'demo' });
  await write('secret/none/decline', {});
  expect(await write('send', { session: idle, text: 'Go on', msgId: 'one' })).toMatchObject({ kind: 'ok' });
  await write('schedule', { session: idle, prompts: ['Later'], whenFree: true, msgId: 'two' });
  for (const { id } of (await stateOf()).claude.schedule!) await write('schedule-remove', { id });
  await write('schedule', { session: idle, prompts: ['Later'], whenFree: true });
  for (const { id } of (await stateOf()).claude.schedule!) await write('schedule-now', { id });
  await write('key', { session: idle, key: 'esc' });
  await write('hl-task-stop', { session: idle, id: 'b1' });
  await write('claude-label', { session: idle, label: 'New name' });
  await write('claude-model', { session: idle, model: 'opus' });
  good(await api.chatNew({ cwd: state.projects[0]!.path, text: 'Hello' }));
  good(await api.sideOpen(idle));
  expect(await call('state')).toBe(found);
  good(await api.tree('_downloads', ''));
  const file = await api.locate('/home/demo/Downloads/cover-notes.md');
  if (file.ok) good(await api.read(file.data.id, file.data.rel));
  const paired = good(await api.pair('BEAST234', 'Phone'));
  await api.pairRemove(paired.id);
  await write('stop', { session: idle });
  return { stop: () => abort.abort(), done: Promise.all(reading) };
}

const SERVER: Server = { url: 'https://server.example', token: 'a', deviceId: 'b', name: 'c' };
const NOT_CALLED = ['GET pair', 'GET state'];
const settle = () => new Promise(next => setTimeout(next, 0));

async function tapThrough(ports: Pick<Ports, 'http' | 'after'>, write: Write) {
  const kv = new Map<string, string>();
  let clock = 0, ids = 0;
  const own = {
    now: () => (clock += 1000),
    newId: () => `id${++ids}`,
    after: () => () => {},
    kv: { get: (key: string) => kv.get(key) ?? null, set: (key: string, value: string) => void kv.set(key, value), remove: (key: string) => void kv.delete(key) },
  };
  const done = async (result: Promise<{ ok: boolean }>) => expect(await result).toEqual({ ok: true });

  const outbox = createOutbox({ ports: own, write, link: () => 'live' });
  const job = (id: string): ScheduleJob => ({ id, session: 'a', at: 0, prompts: [id], idx: 0, createdAt: 0, state: 'waiting', whenFree: true });
  outbox.observe('a', { jobs: [job('one'), job('two'), job('three')] });
  expect((await outbox.send('a', 'Now', 'now')).state).toBe('sent');
  expect((await outbox.send('a', 'Later', 'queue')).state).toBe('sent');
  await done(outbox.sendQueued('a', 'one'));
  await done(outbox.editQueued('a', 'two'));
  await done(outbox.removeQueued('a', 'three'));
  await done(outbox.stop('a'));
  await done(outbox.stopTask('a', 'b1'));
  await done(sendSlash(write, 'live', 'a', '/compact', own));
  await done(renameChat(write, 'live', 'a', 'b'));
  await done(switchModel(write, 'live', 'a', { model: 'b' }));
  await done(switchModel(write, 'live', 'a', { effort: 'b' }));
  await done(killChat(write, 'live', 'a'));

  const asks = createAsks({ ports: own, write, link: () => 'live' });
  const bash = { kind: 'permission', tool: 'Bash', input: { command: 'ls' }, at: 1 };
  const secret = { session: 'a', at: 1 };
  asks.set('a', asksOf('a', [{ rid: 'allow', ...bash }, { rid: 'deny', ...bash }, { rid: 'pick', kind: 'question', questions: [{ question: 'b', options: [{ label: 'c' }] }], at: 1 }], [{ id: 'key', kind: 'secret', ...secret }, { id: 'use', kind: 'secret', ...secret }, { id: 'sudo', kind: 'sudo', ...secret }]));
  await done(asks.answer('a', 'allow', 'allow', undefined, undefined, 'session'));
  await done(asks.answer('a', 'deny', 'deny', undefined, 'No'));
  await done(asks.answer('a', 'pick', 'allow', { b: 'c' }));
  await done(asks.answer('a', 's:key', 'allow', undefined, 'd', 'all'));
  await done(asks.answer('a', 's:use', 'allow', undefined, undefined, undefined, '/b'));
  await done(asks.answer('a', 's:sudo', 'deny'));

  const replies = [{ status: 200, body: '{"ok":true,"path":"/a"}' }, { status: 200, body: '{"ok":true,"path":"/b"}' }, { status: 500, body: '{}' }, { status: 200, body: '{"text":"Hi","hint":"en"}' }, { status: 200, body: '{"text":"Hello"}' }];
  const media: Transfer = {
    async upload(_, __, url, headers) {
      await ports.http({ method: 'POST', url, headers });
      return replies.shift()!;
    },
    cancelUpload() {},
    discard() {},
  };
  const attachments = createAttachments('a', { media, server: () => SERVER, newId: own.newId });
  attachments.add([{ uri: 'file:///a.jpg', name: 'a.jpg', size: 9, mime: 'image/jpeg' }, { uri: 'file:///b.txt', name: 'b.txt', size: 9, mime: 'text/plain' }]);
  await settle();
  expect(attachments.list().map(item => item.path)).toEqual(['/a', '/b']);

  let draft = '';
  const timers: (() => void)[] = [];
  const dictation = createDictation('a', {
    media: { ...media, requestMicrophone: async () => true, startRecording: async () => {}, stopRecording: async () => ({ uri: 'file:///c.m4a', name: 'c.m4a', size: 9000, mime: 'audio/mp4' }), level: () => 0, fileSize: () => 9000 },
    ports: { ...own, http: ports.http, after: (_, fn) => (timers.push(fn), () => {}), phase: { current: () => 'active', onChange: () => () => {} } },
    server: () => SERVER,
    deliver: text => void (draft = text),
    read: () => draft,
    write: text => void (draft = text),
  });
  await dictation.start();
  await settle();
  timers.splice(0).forEach(fn => fn());
  await settle();
  await dictation.stop();
  expect(dictation.state().canRetry).toBe(true);
  await dictation.retry();
  await dictation.redo();
  expect(draft).toBe('Hello');
}

const IOS = '../ios/App', ANDROID = '../Modules/BDPush/android/src/main/java/com/margelo/nitro/app/bdpush';
const NATIVE: [route: string, file: string, code: RegExp][] = [
  ['POST push-ios-subscribe', `${IOS}/PushRegistration.swift`, /server\.post\("push-ios-subscribe", body: \[([^\]]+)\]/],
  ['POST push-ios-unsubscribe', `${IOS}/PushRegistration.swift`, /server\.post\("push-ios-unsubscribe", body: \[([^\]]+)\]/],
  ['POST answer', `${IOS}/Answer.swift`, /case \.permission: "answer"[^]+case let \.permission\(.+\n\s+\[(.+)\]/],
  ['POST hl-answer', `${IOS}/Answer.swift`, /case \.question: "hl-answer"[^]+case let \.question\(.+\n\s+\[(.+)\]/],
  ['GET push/key', `${ANDROID}/PushRegistration.kt`, /\.get\("push\/key"()\)/],
  ['POST push-subscribe', `${ANDROID}/PushRegistration.kt`, /val body = JSONObject\(\)(.+)\n.+\.post\("push-subscribe", body\)/],
  ['POST push-unsubscribe', `${ANDROID}/PushRegistration.kt`, /\.post\("push-unsubscribe", JSONObject\(\)(.+)\)/],
  ['POST answer', `${ANDROID}/PushAnswer.kt`, /val body = JSONObject\(\)([^]+PushAnswer\("answer", body.+)/],
  ['POST hl-answer', `${ANDROID}/PushAnswer.kt`, /val body = JSONObject\(\)(.+)[^]+(body\.put\("rid".+)\n.+PushAnswer\("hl-answer", body/],
];

function nativeNames(file: string, code: RegExp): string[] {
  const found = readFileSync(join(import.meta.dir, file), 'utf8').match(code);
  if (!found) throw new Error(`${file} has no ${code}`);
  return [...found.slice(1).join(' ').matchAll(file.endsWith('.kt') ? /\bput\("(\w+)"/g : /"(\w+)":/g)].map(([, name]) => name!);
}

describe('the routes', () => {
  test('are the ones the app calls, with the names it sends', async () => {
    const calls: HttpRequest[] = [];
    const ports: Pick<Ports, 'http' | 'after'> = {
      async http(request) {
        calls.push(request);
        return { status: 200, headers: {}, text: async () => '{"ok":true}', async *stream() {} };
      },
      after: () => () => {},
    };
    const api = createApi(ports, SERVER);
    const { signal } = new AbortController();
    const every: { [name in keyof Api]: () => unknown } = {
      version: () => api.version(),
      pair: () => api.pair('a', 'b'),
      pairRemove: () => api.pairRemove('a'),
      events: () => api.events(signal),
      live: () => api.live('a', signal),
      transcript: () => api.transcript('a', { n: 1, ver: 'b' }),
      past: () => api.past('a', { sid: 'b', before: 'c', ts: 1, n: 1 }),
      tool: () => Promise.all([api.tool('a', { session: 'b' }), api.tool('a', { file: 'b' })]),
      chatNew: () => api.chatNew({ target: { kind: 'project', id: 'a' }, cwd: 'b', account: 'c', text: 'd', empty: true, model: 'e', effort: 'f' }),
      sideOpen: () => api.sideOpen('a'),
      codexModels: () => api.codexModels('a'),
      signInStart: () => api.signInStart('a'),
      signInCode: () => api.signInCode('a', 'b', 'c'),
      signInCancel: () => api.signInCancel('a'),
      sendFailed: () => api.sendFailed('a', true),
      longDismiss: () => api.longDismiss('a'),
      plans: () => api.plans(),
      plan: () => api.plan('a/b'),
      planAnswer: () => api.planAnswer('a/b', 'c', 'd'),
      planAuto: () => api.planAuto('a', 'b', true),
      planArchive: () => api.planArchive('a/b'),
      planRestore: () => api.planRestore('a/b'),
      watching: () => api.watching('a', 'b', true),
      claudeSeen: () => api.claudeSeen('a'),
      claudeHandled: () => api.claudeHandled('a'),
      claudeUnread: () => api.claudeUnread('a'),
      glance: () => api.glance('a'),
      locate: () => api.locate('a'),
      read: () => api.read('a', 'b'),
      tree: () => api.tree('a', 'b'),
      fileUrl: () => ports.http({ method: 'GET', url: api.fileUrl('a', 'b') }),
      imageUrl: () => ports.http({ method: 'GET', url: api.imageUrl('a') }),
      showUrl: () => ports.http({ method: 'GET', url: api.showUrl('a') }),
      iconUrl: () => ports.http({ method: 'GET', url: api.iconUrl('/api/icon/a?v=1') }),
      siteIconUrl: () => ports.http({ method: 'GET', url: api.siteIconUrl('a.com') }),
      pull: () => api.pull('a/b', 1),
      appVersions: () => api.appVersions(),
      clientLog: () => api.clientLog({ ua: 'a', msg: 'b', where: 'c' }),
      headers: () => api.headers(),
    };
    for (const call of Object.values(every)) await call();
    await tapThrough(ports, createWrite(ports, SERVER));

    const sent: Record<string, Set<string>> = {};
    for (const [route, file, code] of NATIVE) sent[route] = new Set([...(sent[route] ?? []), ...nativeNames(file, code)]);
    for (const call of calls) {
      const names = (sent[routeOf(call)] ??= new Set());
      for (const name of new URL(call.url).searchParams.keys()) names.add(name);
      if (typeof call.body === 'string') Object.keys(JSON.parse(call.body)).forEach(name => names.add(name));
    }
    expect(Object.keys(sent).sort()).toEqual(Object.keys(routes).filter(route => !NOT_CALLED.includes(route)).sort());
    const outside: Record<string, string[]> = { 'GET icon/:project': ['v'], 'GET locate-file?image=1': ['image'] };
    for (const [route, names] of Object.entries(sent)) {
      const { query = [], body = [] } = routes[route]!, listed = [...query, ...(body === 'bytes' ? [] : body)];
      expect([route, [...new Set([...names, ...(outside[route] ?? [])])].sort()]).toEqual([route, [...new Set([...listed, ...(outside[route] ?? [])])].sort()]);
    }
  });
});

describe('the fixture server', () => {
  let server: ChildProcess, url: string;
  beforeAll(async () => {
    server = spawn('node', [join(import.meta.dir, '../tools/fixtures.js'), '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
    url = await new Promise<string>(done => server.stdout!.once('data', line => done(String(line).trim())));
  });
  afterAll(() => {
    server?.kill();
  });

  test('sends what the app reads on every route and stream', async () => {
    const { http, wrong, answered } = guard(async ({ url: to, ...init }) => {
      const response = await fetch(to, init);
      return { status: response.status, headers: Object.fromEntries(response.headers), text: () => response.text(), stream: () => response.body as unknown as AsyncIterable<Uint8Array> };
    });
    const ports = { http, after: () => () => {} };
    void read(await createApi(ports, { url, token: TOKEN }).live('claude-atlas-api', new AbortController().signal));
    await fetch(`${url}/_ask`);
    await fetch(`${url}/_expire?session=claude-northwind-app-2`);
    const { stop, done } = await walk(ports, { url, token: TOKEN }, 'claude-northwind-app-2');
    await fetch(`${url}/_gone`);
    const wanted = Object.entries(routes).flatMap(([route, { reply, events = {} }]) => (reply === 'bytes' ? [] : reply ? [route] : Object.keys(events).filter(name => name !== 'ping').map(name => `${route} ${name}`)));
    for (let i = 0; i < 100 && wanted.some(name => !answered.has(name)); i++) await new Promise(next => setTimeout(next, 40));
    stop();
    await done;
    expect([...wrong]).toEqual([]);
    expect(wanted.filter(name => !answered.has(name))).toEqual([]);
  }, 30_000);
});

describe('the demo server', () => {
  test('sends what the app reads, apart from what it leaves out', async () => {
    const timers = new Set<() => void>();
    const demo = createDemo({
      now: () => Date.parse('2026-03-02T10:00:00Z'),
      after(_: number, fn: () => void) {
        timers.add(fn);
        return () => void timers.delete(fn);
      },
      newId: () => crypto.randomUUID(),
      phase: { current: () => 'active', onChange: () => () => {} },
    } as unknown as Ports);
    const { http, wrong, answered } = guard(demo.ports.http);
    const ports = { http, after: () => () => {} };
    const { stop } = await walk(ports, DEMO_SERVER, 'claude-blog-theme');
    for (let i = 0; i < 200; i++) {
      for (const fn of [...timers]) {
        timers.delete(fn);
        fn();
      }
      await new Promise(next => setImmediate(next));
    }
    stop();
    expect([...wrong].filter(line => !LEFT_OUT.test(line))).toEqual([]);
    expect(answered.size).toBeGreaterThan(30);
  });
});
