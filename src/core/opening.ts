import type { ChatState, Row } from './contract'
import type { Place } from './find'
import SHARED_CHAT from './shared-chat.cjs'

export type Spot = Omit<Place, 'n'>
export type Left = { seen: string | null } | { at: Spot }
export type Opening = { id: string | null; at: Spot | null }

type Opened = Pick<ChatState, 'loaded' | 'turns' | 'live' | 'working' | 'remembered' | 'asks' | 'queued' | 'outbox'>

export function openingOf(last: Opening | null, state: Opened, rows: Row[], left: Left | undefined): Opening | null {
  if (!state.loaded) return last
  const back = left && 'at' in left ? left.at : null
  if (back && last?.id === back.key) return last
  if (back && rows.some(row => row.key === back.key)) return { id: back.key, at: back }
  const busy = state.working || state.remembered || state.live !== null || state.asks.length + state.queued.length + state.outbox.length > 0
  const id = busy ? null : SHARED_CHAT.opensAt(state.turns, left && 'seen' in left ? left.seen : undefined)
  const row = id === null ? undefined : rows.find(one => one.key === id)
  if (last && last.id === (row?.key ?? null)) return last
  return row ? { id: row.key, at: { key: row.key, type: row.kind, alignment: 0 } } : { id: null, at: null }
}

export const sameSpot = (a: Spot, b: Spot): boolean => a.key === b.key && Math.abs(a.alignment - b.alignment) < 0.01
