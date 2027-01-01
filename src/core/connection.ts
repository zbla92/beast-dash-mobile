import { createApi } from './api';
import { createCache } from './cache';
import { EVENTS_SILENCE, STATS_SILENCE, checkVersion, follow, type FollowStatus, type Verdict } from './client';
import type { Connection, DashState, PlanEvent, Ports, Session, Stats, StatsHistory } from './contract';
import { applyOps } from './patch';
import type { SseEvent } from './sse';
import { withSample } from './stats';

export const SAVE_EVERY = 30_000;
export const SLOW_AFTER = 4_000;

const NO_SESSIONS: Session[] = [];

export function createConnection(ports: Ports): Connection {
  const cache = createCache(ports.kv);
  const listeners = new Set<() => void>();
  let status: FollowStatus = 'connecting';
  let url: string | null = null;
  let state: DashState | null = null;
  let seq: number | null = null;
  let seenAt: number | null = null;
  let storedAt: number | null = null;
  let stats: Stats | null = null;
  let history: StatsHistory | null = null;
  let slow = false;
  let away = false;
  let cancelSlow = () => {};
  let unsubscribe = () => {};

  const statsListeners = new Set<() => void>();
  const planListeners = new Set<(event: PlanEvent) => void>();

  const notify = () => {
    for (const fn of [...listeners]) fn();
  };
  const waitSlow = () => {
    cancelSlow();
    slow = false;
    if (status !== 'connecting') return;
    cancelSlow = ports.after(SLOW_AFTER, () => {
      slow = true;
      notify();
    });
  };
  const setStats = (next: Stats | null, past: StatsHistory | null) => {
    if (next === stats && past === history) return;
    stats = next;
    history = past;
    for (const fn of [...statsListeners]) fn();
  };
  const save = () => {
    if (url === null || state === null || seenAt === null || seenAt === storedAt) return;
    cache.saveState(url, state, seenAt);
    if (stats) cache.saveStats(url, stats);
    storedAt = seenAt;
  };
  const adopt = (next: string | null) => {
    if (next === url) return;
    const saved = next === null ? null : cache.state(next);
    url = next;
    state = saved?.value ?? null;
    seenAt = saved?.at ?? null;
    storedAt = seenAt;
    setStats(next === null ? null : cache.stats(next), null);
    notify();
  };
  const take = (next: DashState, nextSeq: number): Verdict => {
    if (!Array.isArray(next.runtime?.sessions)) return 'reconnect';
    state = { ...next, seq: nextSeq };
    seq = nextSeq;
    seenAt = ports.now();
    if (storedAt === null || Math.abs(seenAt - storedAt) >= SAVE_EVERY) save();
    if (status === 'live') notify();
    return 'live';
  };
  const onEvent = ({ name, data }: SseEvent): Verdict => {
    if (name === 'ping' && seq !== null) seenAt = ports.now();
    if (!['state', 'patch', 'stats', 'history', 'plan'].includes(name)) return 'ok';
    const body = JSON.parse(data);
    if (name === 'stats') {
      if (typeof body?.ts === 'number' && body.cpu && body.mem && body.net) setStats(body, history && withSample(history, body));
      return 'ok';
    }
    if (name === 'history') {
      if (Array.isArray(body?.t)) setStats(stats, body);
      return 'ok';
    }
    if (name === 'plan') {
      if (typeof body?.id === 'string') for (const fn of [...planListeners]) fn(body);
      return 'ok';
    }
    if (name === 'state') return typeof body?.seq === 'number' ? take(body, body.seq) : 'reconnect';
    if (!state || seq === null || body?.from !== seq || typeof body.to !== 'number') return 'reconnect';
    return take(applyOps(state, body.ops), body.to);
  };

  const follower = follow(ports, {
    silence: EVENTS_SILENCE,
    beat: { name: 'stats', silence: STATS_SILENCE },
    async open(signal) {
      const server = await ports.secrets.read();
      if (signal.aborted) throw new Error('Aborted');
      seq = null;
      adopt(server?.url ?? null);
      if (!server) return 'unpaired';
      const api = createApi(ports, server);
      const version = checkVersion(api);
      const events = api.events(signal);
      events.catch(() => {});
      return (await version) ?? events;
    },
    onEvent,
    onStatus(next) {
      if (status === 'live') save();
      status = next;
      waitSlow();
      notify();
    },
  });

  return {
    link: () => (status === 'connecting' && state ? 'stale' : status),
    sessions: () => state?.runtime.sessions ?? NO_SESSIONS,
    state: () => state,
    savedAt: () => (status === 'live' ? null : seenAt),
    slow: () => slow,
    stats: () => stats,
    history: () => history,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    subscribeStats(fn) {
      statsListeners.add(fn);
      return () => {
        statsListeners.delete(fn);
      };
    },
    onPlan(fn) {
      planListeners.add(fn);
      return () => {
        planListeners.delete(fn);
      };
    },
    start(from) {
      unsubscribe();
      unsubscribe = ports.phase.onChange(phase => {
        if (phase === 'background') save();
        else if (away && status === 'connecting') {
          waitSlow();
          notify();
        }
        away = phase === 'background';
      });
      if (from !== undefined) adopt(from);
      waitSlow();
      follower.start();
    },
    stop() {
      unsubscribe();
      follower.stop();
      cancelSlow();
    },
    retry: () => follower.retry(),
  };
}
