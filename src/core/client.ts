import { createApi, type Api, type Reply } from './api';
import { createCache } from './cache';
import { API, MIN_SERVER_API } from './contract';
import type { HttpResponse, Pair, PairError, PairErrorCode, Phase, Ports, Server, VersionInfo } from './contract';
import { SseParser, type SseEvent } from './sse';

export const EVENTS_SILENCE = 45_000;
export const STATS_SILENCE = 12_000;
export const LIVE_SILENCE = 40_000;
export const ANSWER_TIMEOUT = 15_000;
export const LINGER = 5_000;
export const OFFLINE_AFTER = 8_000;
export const RETRIES = [1_000, 2_000, 5_000, 10_000];

export class NotSecureError extends Error {
  override name = 'NotSecureError';
}

export type Outdated = 'app-too-old' | 'server-too-old';
export type Halt = 'unpaired' | Outdated;
export type FollowStatus = 'connecting' | 'live' | 'offline' | Halt;
export type Verdict = 'ok' | 'live' | 'reconnect';

export interface FollowOptions {
  silence: number;
  beat?: { name: string; silence: number };
  open(signal: AbortSignal): Promise<HttpResponse | Halt>;
  onEvent(event: SseEvent): Verdict;
  onStatus(status: FollowStatus): void;
}

export interface Follower {
  start(): void;
  stop(): void;
  retry(): void;
}

export function addressOf(text: string): string | null {
  const trimmed = text.trim();
  const full = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
  if (!trimmed || !URL.canParse(full)) return null;
  const { protocol, host, username, password } = new URL(full);
  if (!host || username || password || (protocol !== 'https:' && protocol !== 'http:')) return null;
  return `${protocol}//${host}`;
}

export async function checkVersion(api: Api): Promise<Halt | null> {
  const reply: Reply<VersionInfo> = await api.version();
  if (!reply.ok && reply.failure === 'unpaired') return 'unpaired';
  if (!reply.ok || typeof reply.data.v !== 'string') throw new Error('This is not a Beast Dash server');
  const { api: serverApi = 1, apiMin = 1 } = reply.data;
  if (apiMin > API) return 'app-too-old';
  if (serverApi < MIN_SERVER_API) return 'server-too-old';
  return null;
}

export const pair: Pair = async (ports, address, code, label) => {
  const url = addressOf(address);
  if (!url) return failure('bad-address');
  if (!code.trim()) return failure('bad-code');
  let notSecure = false;
  const http: Ports['http'] = async request => {
    try {
      return await ports.http(request);
    } catch (error) {
      notSecure ||= error instanceof NotSecureError;
      throw error;
    }
  };
  const api = createApi({ http, after: ports.after }, { url, token: '' });
  try {
    const halt = await checkVersion(api);
    if (halt) return failure(halt === 'unpaired' ? 'refused' : halt);
  } catch {
    return failure(notSecure ? 'not-secure' : 'unreachable');
  }
  const reply = await api.pair(code.trim(), label);
  if (!reply.ok) return failure(reply.failure === 'lost' ? 'unreachable' : (REFUSALS[reply.status ?? 0] ?? 'refused'), reply.status);
  const { id, token } = reply.data;
  if (typeof id !== 'string' || typeof token !== 'string') return failure('refused', reply.status);
  const server: Server = { url, token, deviceId: id, name: new URL(url).hostname };
  try {
    await ports.secrets.write(server);
  } catch {
    return { error: 'refused', message: 'The phone could not store its key. Try again with a new code.' };
  }
  const cache = createCache(ports.kv);
  if (!cache.state(url)) cache.clear();
  return server;
};

export function follow(ports: Pick<Ports, 'now' | 'after' | 'phase'>, options: FollowOptions): Follower {
  let running = false;
  let status: FollowStatus = 'connecting';
  let retries = 0;
  let lostAt = 0;
  let awaySince: number | null = null;
  let attempt: AbortController | null = null;
  let cancelTimer = () => {};
  let cancelLinger = () => {};
  let unsubscribe = () => {};

  const report = (next: FollowStatus) => {
    if (next === status) return;
    status = next;
    options.onStatus(next);
  };
  const timer = (ms: number, fn: () => void) => {
    cancelTimer();
    cancelTimer = ports.after(ms, fn);
  };
  const drop = () => {
    const dropped = attempt;
    attempt = null;
    cancelTimer();
    dropped?.abort();
  };
  const halt = (reason: Halt) => {
    drop();
    report(reason);
  };
  const lose = () => {
    drop();
    if (isHalt(status)) return;
    if (status === 'live') lostAt = ports.now();
    timer(RETRIES[retries]!, open);
    retries = Math.min(retries + 1, RETRIES.length - 1);
    report(status === 'offline' || ports.now() - lostAt >= OFFLINE_AFTER ? 'offline' : 'connecting');
  };
  const read = async (own: AbortController) => {
    const dead = () => attempt !== own;
    let silence = options.silence;
    try {
      timer(ANSWER_TIMEOUT, lose);
      const response = await options.open(own.signal);
      if (dead()) return;
      if (typeof response === 'string') return halt(response);
      const unpaired = await saysUnpaired(response);
      if (dead()) return;
      if (unpaired) return halt('unpaired');
      if (response.status !== 200) return lose();
      timer(silence, lose);
      const parser = new SseParser();
      for await (const chunk of response.stream()) {
        if (dead()) return;
        timer(silence, lose);
        for (const event of parser.push(chunk)) {
          if (event.name === options.beat?.name) timer((silence = options.beat.silence), lose);
          const verdict = options.onEvent(event);
          if (dead()) return;
          if (verdict === 'reconnect') return lose();
          if (verdict !== 'live') continue;
          retries = 0;
          report('live');
          if (dead()) return;
        }
      }
      if (!dead()) lose();
    } catch {
      if (!dead()) lose();
    }
  };
  const open = () => {
    drop();
    if (!running) return;
    attempt = new AbortController();
    void read(attempt);
  };
  const pause = () => {
    drop();
    if (!isHalt(status)) report('connecting');
  };
  const resume = () => {
    retries = 0;
    lostAt = ports.now();
    pause();
    open();
  };
  const onPhase = (phase: Phase) => {
    if (phase === 'background') {
      if (awaySince !== null) return;
      awaySince = ports.now();
      cancelLinger = ports.after(LINGER, pause);
    } else if (awaySince !== null) {
      const away = ports.now() - awaySince;
      awaySince = null;
      cancelLinger();
      if (status !== 'live' || away < 0 || away >= LINGER) resume();
    }
  };

  return {
    start() {
      if (running) return;
      running = true;
      unsubscribe = ports.phase.onChange(onPhase);
      if (ports.phase.current() === 'background') awaySince = ports.now();
      else resume();
    },
    stop() {
      if (!running) return;
      running = false;
      unsubscribe();
      cancelLinger();
      awaySince = null;
      drop();
      report('connecting');
    },
    retry() {
      if (!running) return;
      drop();
      report('connecting');
      if (awaySince === null) resume();
    },
  };
}

function isHalt(status: FollowStatus): status is Halt {
  return status === 'unpaired' || status === 'app-too-old' || status === 'server-too-old';
}

async function saysUnpaired(response: HttpResponse): Promise<boolean> {
  if (response.status !== 401) return false;
  const body: unknown = JSON.parse(await response.text());
  return typeof body === 'object' && body !== null && 'pair' in body && body.pair === true;
}

const REFUSALS: Partial<Record<number, PairErrorCode>> = { 400: 'bad-code', 409: 'too-many-devices', 429: 'too-many-tries' };

const MESSAGES: Record<PairErrorCode, string> = {
  'bad-address': 'This is not a web address.',
  'not-secure': 'The address must start with https.',
  unreachable: "Can't reach a Beast Dash at this address. If you try again, use a new code.",
  'bad-code': 'Wrong or expired code.',
  'too-many-tries': 'Too many wrong codes, try again in a minute.',
  'too-many-devices': 'Too many paired devices, remove one first.',
  'app-too-old': 'Update the app to use this Beast Dash.',
  'server-too-old': 'Update Beast Dash on the server to use this app.',
  refused: 'The server refused to pair this phone.',
};

function failure(error: PairErrorCode, status: number | null = null): PairError {
  return { error, message: MESSAGES[error], ...(status !== null && { status }) };
}
