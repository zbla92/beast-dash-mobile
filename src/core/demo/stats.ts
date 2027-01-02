import type { Stats, StatsHistory } from '../contract';
import { HISTORY, withSample } from '../stats';

export const STATS_MS = 2000;

const GB = 1024 ** 3;
const CORES = [31, 12, 44, 8, 22, 19, 36, 15];
const EMPTY: StatsHistory = { t: [], cpu: [], mem: [], gpu: [], net: [], cores: [] };

const tenth = (value: number) => Math.round(value * 10) / 10;

export function statsAt(ts: number, startedAt: number): Stats {
  const wave = (seconds: number, shift = 0) => Math.sin(ts / 1000 / seconds + shift);
  const used = Math.round((13 + wave(90) * 2) * GB);
  const pct = tenth(24 + wave(20) * 12 + wave(7) * 6);
  const busy = Math.round(pct * 0.6);
  return {
    ts,
    hostname: 'demo',
    cpu: {
      pct,
      cores: CORES.map((pct, i) => Math.round(pct * (1 + wave(9, i) / 2))),
      count: CORES.length,
      model: 'Demo CPU',
      temp: tenth(54 + wave(40) * 6),
    },
    mem: { total: 32 * GB, available: 32 * GB - used, used, cached: 8 * GB, swapTotal: 0, swapUsed: 0 },
    gpu: { name: 'Demo GPU', util: Math.round(14 + wave(15, 2) * 12), memUsed: 2 * GB, memTotal: 16 * GB, temp: 47, power: 38.5 },
    battery: null,
    disks: [{ mount: '/', size: 931 * GB, used: 382 * GB, avail: 549 * GB, fs: 'ext4' }],
    temps: { nvme: 41.9, nic: null },
    load: [1.2, 1.4, 1.1],
    uptime: 263_000 + (ts - startedAt) / 1000,
    net: { rxRate: 125_000 * (1.2 + wave(11)), txRate: 48_000 * (1.2 + wave(13, 1)), ifaces: {} },
    hogs: [],
    cpuBy: {
      used: Math.round(pct),
      chats: [{ name: 'claude-weather-cli', title: 'Add a weekly forecast', pct: busy, top: 'vitest', n: 4 }],
      other: { pct: Math.round(pct) - busy, top: 'docker 5%' },
    },
  };
}

export const historyAt = (ts: number, startedAt: number): StatsHistory =>
  Array.from({ length: HISTORY }, (_, i) => statsAt(ts - (HISTORY - 1 - i) * STATS_MS, startedAt)).reduce(withSample, EMPTY);
