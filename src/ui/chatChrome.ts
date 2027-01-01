import { createContext } from 'react'
import type { ChatState, Link } from '../core/contract'

export function createHeight() {
  let height = 58
  const listeners = new Set<() => void>()
  return {
    get: (): number => height,
    subscribe(fn: () => void): () => void {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    set(measured: number): void {
      const next = Math.ceil(measured)
      if (next <= 0 || next === height) return
      height = next
      for (const listener of [...listeners]) listener()
    },
  }
}

export const mainHeight = createHeight()
export const ComposerHeight = createContext(mainHeight)
export const ChatLive = createContext({ codex: false, connected: true })

let below = 0
export const windowBottom = (): number => below
export function setWindowBottom(height: number): void {
  below = height
}

export const linkWords: Record<Link, string> = {
  connecting: 'Connecting…',
  live: 'Live',
  stale: 'Updating',
  offline: 'Offline',
  unpaired: 'Not paired',
  'app-too-old': 'Update the app',
  'server-too-old': 'Update the server',
}

export const isBlocked = (link: Link) => link === 'unpaired' || link === 'app-too-old' || link === 'server-too-old'

export const isLit = (link: Link) => link === 'live' || link === 'stale'

export const shownLink = ({ link, connected }: Pick<ChatState, 'link' | 'connected'>): Link => (connected && link === 'connecting' ? 'stale' : link)

export interface Chrome {
  banner: string | null
  middle: 'loading' | 'empty' | 'error' | null
  chip: 'error' | 'loading' | 'failed' | null
  right: 'demo' | 'next' | null
  toEnd: boolean
}

export function chromeOf({ state, removed = false, rows, following, demo, waiting }: {
  state: Pick<ChatState, 'link' | 'connected' | 'loaded' | 'error' | 'older' | 'working'>
  removed?: boolean
  rows: number
  following: boolean
  demo: boolean
  waiting: number
}): Chrome {
  const banner = isBlocked(state.link) ? linkWords[state.link] : null
  const bare = rows <= 1
  const failed = state.error !== null
  const middle = removed || !bare || (state.loaded && state.working) ? null : state.loaded ? 'empty' : banner !== null ? null : failed ? 'error' : 'loading'
  const older = state.older === 'loading' || state.older === 'failed' ? state.older : null
  return {
    banner,
    middle,
    chip: banner !== null || removed ? null : failed && middle !== 'error' ? 'error' : older,
    right: demo ? 'demo' : isLit(shownLink(state)) && waiting > 0 ? 'next' : null,
    toEnd: !following && !bare,
  }
}

export function canSend(draft: string, attached: number): boolean {
  return draft.trim() !== '' || attached > 0
}
