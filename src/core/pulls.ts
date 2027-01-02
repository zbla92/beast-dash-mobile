import type { Api } from './api'
import type { Pull } from './contract'
import SHARED_CHAT from './shared-chat.cjs'

export const PULL_FRESH_MS = 120_000
export const PULLS_AT_ONCE = 3

export interface Pulls {
  get(key: string): Pull | undefined
  ask(key: string): void
  subscribe(fn: () => void): () => void
  clear(): void
}

export const NO_PULLS: Pulls = {
  get: () => undefined,
  ask: () => {},
  subscribe: () => () => {},
  clear: () => {},
}

export const pullKey = ({ kind, repo, number }: Pick<SHARED_CHAT.Link, 'kind' | 'repo' | 'number'>): string | undefined => (kind === 'pull' ? `${repo}#${number}` : undefined)

export const createPulls = (api: () => Pick<Api, 'pull'>, now: () => number = Date.now): Pulls => {
  const listeners = new Set<() => void>()
  let ready = new Map<string, Pull>()
  let asked = new Map<string, number>()
  let waiting: string[] = []
  let busy = 0

  const load = async (key: string) => {
    const into = ready
    const [repo, number] = key.split('#') as [string, string]
    const reply = await api().pull(repo, Number(number))
    if (into !== ready || (!reply.ok && reply.status !== 404)) return
    if (reply.ok && SHARED_CHAT.pullCard(reply.data)) ready.set(key, reply.data)
    else if (!ready.delete(key)) return
    for (const fn of [...listeners]) fn()
  }

  const pump = () => {
    while (busy < PULLS_AT_ONCE && waiting.length) {
      busy++
      void load(waiting.pop()!).finally(() => {
        busy--
        pump()
      })
    }
  }

  return {
    get: key => ready.get(key),
    ask(key) {
      if (now() - (asked.get(key) ?? -Infinity) < PULL_FRESH_MS) return
      asked.set(key, now())
      waiting.push(key)
      pump()
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    clear() {
      ready = new Map()
      asked = new Map()
      waiting = []
    },
  }
}
