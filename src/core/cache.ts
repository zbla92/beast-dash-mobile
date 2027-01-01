import type { ClaudeOverview, DashState, KeyValue, Stats } from './contract';

export const MAX_CHATS = 10;

const STATE_KEY = 'cache.state';
const STATS_KEY = 'cache.stats';
const CHATS_KEY = 'cache.chats';
const chatKey = (name: string) => `cache.chat.${name}`;

export interface Saved<T> {
  at: number;
  value: T;
}

interface SavedState extends Saved<DashState> {
  url: string;
}

interface SavedStats {
  url: string;
  value: Stats;
}

interface SavedChats {
  url: string;
  names: string[];
}

export interface Cache {
  state(url: string): Saved<DashState> | null;
  saveState(url: string, value: DashState, at: number): void;
  stats(url: string): Stats | null;
  saveStats(url: string, value: Stats): void;
  chat<T>(url: string, name: string): Saved<T> | null;
  saveChat(url: string, name: string, value: unknown, at: number): void;
  dropChat(name: string): void;
  clear(): void;
}

const withoutSignIns = (claude: ClaudeOverview): ClaudeOverview =>
  claude?.auth ? { ...claude, auth: Object.fromEntries(Object.entries(claude.auth).map(([account, auth]) => [account, { ...auth, login: null }])) } : claude;

export function createCache(kv: KeyValue): Cache {
  const read = <T>(key: string): T | null => {
    try {
      return JSON.parse(kv.get(key) ?? 'null') as T | null;
    } catch {
      return null;
    }
  };
  const write = (key: string, value: unknown): boolean => {
    try {
      kv.set(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  };
  const chats = (): SavedChats | null => {
    const saved = read<SavedChats>(CHATS_KEY);
    return Array.isArray(saved?.names) ? saved : null;
  };
  const clearChats = () => {
    for (const name of chats()?.names ?? []) kv.remove(chatKey(name));
    kv.remove(CHATS_KEY);
  };

  return {
    state(url) {
      const saved = read<SavedState>(STATE_KEY);
      if (saved?.url !== url || !Array.isArray(saved.value?.runtime?.sessions)) return null;
      return { at: saved.at, value: saved.value };
    },
    saveState(url, value, at) {
      const { host, settings, projects, runtime, claude } = value;
      write(STATE_KEY, { url, at, value: { host, settings, projects, runtime, claude: withoutSignIns(claude) } });
    },
    stats(url) {
      const saved = read<SavedStats>(STATS_KEY);
      return saved?.url === url ? saved.value : null;
    },
    saveStats(url, { hogs: _, ...value }) {
      write(STATS_KEY, { url, value });
    },
    chat<T>(url: string, name: string) {
      const saved = chats();
      return saved?.url === url && saved.names.includes(name) ? read<Saved<T>>(chatKey(name)) : null;
    },
    saveChat(url, name, value, at) {
      if (chats()?.url !== url) clearChats();
      const names = [name, ...(chats()?.names ?? []).filter(other => other !== name)];
      for (const old of names.splice(MAX_CHATS)) kv.remove(chatKey(old));
      if (write(CHATS_KEY, { url, names })) write(chatKey(name), { at, value });
    },
    dropChat(name) {
      kv.remove(chatKey(name));
    },
    clear() {
      kv.remove(STATE_KEY);
      kv.remove(STATS_KEY);
      clearChats();
    },
  };
}
