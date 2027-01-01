import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Chat, ChatState, Row } from '../core/contract'
import type { Place } from '../core/find'
import { openingOf, sameSpot, type Left, type Spot } from '../core/opening'
import SHARED_CHAT from '../core/shared-chat.cjs'

const leftAt = new WeakMap<Chat, Left>()

export function useOpening(chat: Chat, state: ChatState, rows: Row[]) {
  const [left] = useState(() => leftAt.get(chat))
  const [opening, setOpening] = useState(() => openingOf(null, state, rows, left))
  const [following, setFollowing] = useState(!opening?.at)
  const arriving = useRef(true)

  useLayoutEffect(() => {
    if (!arriving.current) return
    const next = openingOf(opening, state, rows, left)
    if (state.caughtUp && state.link === 'live') arriving.current = false
    if (next === opening) return
    setOpening(next)
    setFollowing(!next?.at)
  }, [state, rows])

  const at = opening?.at ?? null
  const place = useMemo<Place | null>(() => at && { ...at, n: 0 }, [at])
  const latest = useRef(at)
  latest.current = at
  const letGo = () => setOpening((last) => last && { ...last, at: null })

  const settled = useCallback((next: boolean) => {
    if (next) letGo()
    else arriving.current = false
    setFollowing(next)
  }, [])

  const moved = useCallback((next: boolean) => {
    arriving.current = false
    letGo()
    setFollowing(next)
  }, [])

  const onDrag = useCallback(() => { arriving.current = false }, [])

  const onRest = useCallback((spot: Spot | null) => {
    if (spot === null) leftAt.set(chat, { seen: SHARED_CHAT.lastAnswer(chat.state().turns) })
    else if (!latest.current || !sameSpot(spot, latest.current)) {
      arriving.current = false
      leftAt.set(chat, { at: spot })
    } else if (left) leftAt.set(chat, left)
    else leftAt.delete(chat)
  }, [chat])

  return { following, place, settled, moved, onDrag, onRest }
}
