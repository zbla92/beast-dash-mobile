import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Keyboard, List, ListDataSource, TapGestureRecognizer, View, type ListDataSourceConfig, type ListItem, type ListRenderers, type ScrollEvent, type ViewDefinitionMap } from 'nitro-ui-renderer'
import type { Row, RowData, RowKind } from '../core/contract'
import type { Place } from '../core/find'
import type { Spot } from '../core/opening'
import { foldedAway, unfolded } from '../core/rows'
import { Found } from './rows/found'
import { folds } from './rows/useOpen'

export interface ChatListProps {
  rows: Row[]
  renderers: ListRenderers<RowData>
  onNearTop: () => void
  following: boolean
  onFollowingChange: (following: boolean) => void
  onTap?: () => void
  topInset?: number
  place?: Place | null
  onDrag?: () => void
  onRest?: (spot: Spot | null) => void
}

type ViewRef = ViewDefinitionMap['View']['view']
type Item = ListItem<RowData> & { hash: string }

const END_TOLERANCE = 4
const DRAG_DISTANCE = 8
const NEAR_TOP_ROWS = 12
const IDLE_MS = 120
const ESTIMATED_ROW_HEIGHT = 80

const kinds = Object.keys({
  user: 0, para: 0, heading: 0, list: 0, quote: 0, code: 0, table: 0, image: 0, show: 0,
  fold: 0, tools: 0, event: 0, divider: 0, ask: 0, outbox: 0, end: 0,
} satisfies Record<RowKind, number>) as RowKind[]

const sameHash = (a: object, b: object) => (a as Item).hash === (b as Item).hash

const config: ListDataSourceConfig<RowData> = {
  isContentEqualByType: Object.fromEntries(kinds.map((kind) => [kind, sameHash])),
}

const itemsOf = (rows: Row[]) => rows.map(({ key, kind, hash, data }) => ({ key, type: kind, hash, data }) as Item)

const hideKeyboard = () => void Keyboard.dismiss()

function Bound({ index, onBind, children }: { index: number; onBind: (index: number) => void; children: ReactNode }) {
  useLayoutEffect(() => onBind(index), [index, onBind])
  return children
}

export function ChatList({ rows, renderers, onNearTop, following, onFollowingChange, onTap = hideKeyboard, topInset = 0, place = null, onDrag, onRest }: ChatListProps) {
  const [source] = useState(() => new ListDataSource<RowData>(config))
  const [request, setRequest] = useState(0)
  const viewport = useRef<ViewRef>(null)
  const tap = useMemo(() => {
    const recognizer = new TapGestureRecognizer()
    recognizer.onTap = () => onTap()
    return recognizer
  }, [onTap])
  const end = useRef<ViewRef>(null)
  const views = useRef(new Map<string, ViewRef>())
  const version = useSyncExternalStore(folds.subscribe, folds.version)
  const jumped = useRef<number>(undefined)
  const under = place && jumped.current !== place.n ? rows.find((row) => row.key === place.key)?.under : undefined
  const shown = useMemo(() => unfolded(rows, (id) => id === under || folds.has(id)), [rows, under, version])
  const drawn = useRef<Row[]>([])
  const latest = useRef({ rows: shown, following, topInset, onNearTop, onFollowingChange, onDrag, onRest })
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined)
  const frame = useRef<number>(undefined)
  const scroll = useRef({ offset: 0, height: 0, movedUp: false, lowest: Infinity, asked: '', rested: Number.NaN })

  const whereIsEnd = useCallback(() => {
    if (viewport.current === null || end.current === null) return 'below'
    const list = viewport.current.getFrameInWindow()
    const row = end.current.getFrameInWindow()
    if (row.width === 0) return 'below'
    const distance = row.y + row.height - list.y - list.height
    if (distance > END_TOLERANCE) return 'below'
    return distance > -list.height / 2 || scroll.current.offset <= 0 ? 'visible' : 'unknown'
  }, [])

  const topSpot = useCallback((): Spot | null => {
    if (viewport.current === null) return null
    const list = viewport.current.getFrameInWindow()
    const top = list.y + latest.current.topInset
    const bottom = list.y + list.height
    let cut: Spot | null = null
    for (const { key, kind } of latest.current.rows) {
      const row = views.current.get(key)?.getFrameInWindow()
      if (row === undefined || row.width === 0 || row.y + row.height <= top || row.y >= bottom) continue
      const room = bottom - top - row.height
      const spot = { key, type: kind, alignment: room === 0 ? 0 : Math.min(1, Math.max(0, (row.y - top) / room)) }
      if (row.y >= top - 1 && room > 0) return spot
      cut ??= spot
    }
    return cut
  }, [])

  const settle = useCallback(() => {
    const state = scroll.current
    idle.current = undefined
    state.asked = ''
    const where = whereIsEnd()
    const spot = where === 'visible' ? null : topSpot()
    if (where === 'visible') latest.current.onRest?.(null)
    else if (!latest.current.following && spot !== null) latest.current.onRest?.(spot)
    if (where === 'visible') {
      if (!latest.current.following) latest.current.onFollowingChange(true)
      else if (state.movedUp) setRequest((count) => count + 1)
    } else if (latest.current.following && !state.movedUp) {
      setRequest((count) => count + 1)
    }
    state.movedUp = false
    state.rested = state.offset
  }, [topSpot, whereIsEnd])

  const afterScroll = useCallback(() => {
    const state = scroll.current
    frame.current = undefined
    if (!state.movedUp) return
    if (latest.current.following && whereIsEnd() === 'below') latest.current.onFollowingChange(false)
    const first = latest.current.rows[0]?.key ?? ''
    if (state.lowest >= NEAR_TOP_ROWS || state.asked === first) return
    state.asked = first
    latest.current.onNearTop()
  }, [whereIsEnd])

  const onScroll = useCallback(({ contentOffset }: ScrollEvent) => {
    const state = scroll.current
    const height = viewport.current?.getFrameInWindow().height ?? 0
    if (contentOffset.y < state.offset - 0.5 && height === state.height) state.movedUp = true
    if (height !== state.height) state.rested = Number.NaN
    else if (Math.abs(contentOffset.y - state.rested) > DRAG_DISTANCE) {
      state.rested = Number.NaN
      latest.current.onDrag?.()
    }
    state.height = height
    state.offset = contentOffset.y
    clearTimeout(idle.current)
    idle.current = setTimeout(settle, IDLE_MS)
    frame.current ??= requestAnimationFrame(afterScroll)
  }, [afterScroll, settle])

  const onBind = useCallback((index: number) => {
    scroll.current.lowest = Math.min(scroll.current.lowest, index)
  }, [])

  const hold = useCallback((key: string) => (view: ViewRef | null) => {
    if (view === null) return
    views.current.set(key, view)
    return () => {
      if (views.current.get(key) === view) views.current.delete(key)
    }
  }, [])

  const onScreen = useCallback((key: string) => {
    const view = views.current.get(key)
    if (view === undefined || viewport.current === null) return false
    const list = viewport.current.getFrameInWindow()
    const row = view.getFrameInWindow()
    return row.width > 0 && row.y + row.height > list.y && row.y < list.y + list.height
  }, [])

  const bound = useMemo(() => {
    const wrap = (kind: RowKind) => (info: { item: ListItem<RowData>; index: number }) => {
      const render = renderers[kind] as (info: { item: ListItem<RowData>; index: number }) => ReactNode
      const content = <Bound index={info.index} onBind={onBind}><Found rowKey={info.item.key} kind={kind}>{render(info)}</Found></Bound>
      return <View ref={kind === 'end' ? end : hold(info.item.key)}>{content}</View>
    }
    return Object.fromEntries(kinds.map((kind) => [kind, wrap(kind)])) as unknown as ListRenderers<RowData>
  }, [hold, onBind, renderers])

  useLayoutEffect(() => {
    if (shown[0]?.key !== latest.current.rows[0]?.key) scroll.current.lowest = Infinity
    if (following && !latest.current.following) scroll.current.movedUp = false
    latest.current = { rows: shown, following, topInset, onNearTop, onFollowingChange, onDrag, onRest }
  }, [shown, following, topInset, onNearTop, onFollowingChange, onDrag, onRest])

  useLayoutEffect(() => { scroll.current.rested = Number.NaN }, [shown, following, place])

  useEffect(() => folds.subscribe((id) => {
    if (latest.current.rows.some((row) => row.kind === 'fold' && row.data.id === id)) latest.current.onFollowingChange(false)
  }), [])

  useLayoutEffect(() => {
    jumped.current = place?.n
    if (under !== undefined && !folds.has(under)) folds.toggle(under)
  }, [place?.n])

  useLayoutEffect(() => {
    const watched = latest.current.following ? [] : foldedAway(drawn.current, rows).filter((row) => !folds.has(row.under!) && onScreen(row.key))
    if (watched.length > 0) {
      new Set(watched.map((row) => row.under!)).forEach(folds.toggle)
      return
    }
    drawn.current = shown
    source.replaceData(itemsOf(shown))
    idle.current ??= setTimeout(settle, IDLE_MS)
  }, [shown, settle, source])

  useEffect(() => () => {
    clearTimeout(idle.current)
    if (frame.current !== undefined) cancelAnimationFrame(frame.current)
  }, [])

  const last = shown.at(-1)
  const tail = following && last !== undefined
    ? { type: last.kind, key: last.key, alignment: request % 2 === 0 ? 1 : 0 }
    : undefined
  const anchor = place ? { type: place.type, key: place.key, alignment: place.alignment } : tail

  return (
    <View ref={viewport} gestureRecognizers={[tap]} layout={{ flex: 1 }}>
      <List dataSource={source} renderers={bound} anchorItem={anchor} estimatedItemSize={ESTIMATED_ROW_HEIGHT} contentPadding={{ top: topInset }} onScroll={onScroll} />
    </View>
  )
}
