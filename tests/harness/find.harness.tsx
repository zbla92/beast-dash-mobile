import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { RichText } from 'app-bdtext'
import { describe, expect, it, render, waitFor } from 'nitro-ui-harness'
import { View, type ListRenderers, type ViewDefinitionMap } from 'nitro-ui-renderer'
import type { ChatState, Row, RowData, Step, Turn } from '../../src/core/contract'
import { search, stepFind, type Find, type Place } from '../../src/core/find'
import { rowsOf, unfolded } from '../../src/core/rows'
import { ChatList } from '../../src/ui/ChatList'
import { rowRenderers, type RowActions } from '../../src/ui/rows'
import { textRun } from '../../src/ui/rows/linkIcons'
import { Fold } from '../../src/ui/rows/Turns'
import { folds } from '../../src/ui/rows/useOpen'
import { createScreen, Tree } from './screen'

type ViewRef = ViewDefinitionMap['View']['view']

const LINE = 'a line of an answer that wraps onto the next line of the phone. '

const rows: Row[] = [
  ...Array.from({ length: 300 }, (_, index): Row => {
    const text = `${LINE.repeat(1 + (index % 4))}${index === 3 || index === 150 ? 'needle' : ''}${index === 220 ? `${LINE.repeat(60)}needle` : ''}`
    return { key: `p${index}`, kind: 'para', hash: '1', data: { kind: 'para', runs: [{ text }] } }
  }),
  { key: 'end', kind: 'end', hash: '1', data: { working: false, since: null, background: null, tasks: [], toolRunning: false } },
]

const views = new Map<string, ViewRef>()

function hold(key: string) {
  return (view: ViewRef | null) => {
    if (view === null) return
    views.set(key, view)
    return () => {
      if (views.get(key) === view) views.delete(key)
    }
  }
}

const renderers = {
  para: ({ item }) => (
    <View key={item.key} ref={hold(item.key)} layout={{ paddingHorizontal: 16, paddingVertical: 4 }}>
      <RichText runs={item.data.runs.map(textRun)} size={15} lineHeight={23} />
    </View>
  ),
  end: () => <View layout={{ height: 24 }} />,
} as Partial<ListRenderers<RowData>> as ListRenderers<RowData>

const chat = { find: null as Find | null, show: (_: Find) => {} }

function Chat() {
  const [find, setFind] = useState<Find | null>(null)
  const [following, setFollowing] = useState(true)
  chat.find = find
  chat.show = (next) => {
    setFollowing(false)
    setFind(next)
  }
  return (
    <View ref={hold('list')} layout={{ flex: 1 }}>
      <ChatList rows={rows} renderers={renderers} following={following} onFollowingChange={setFollowing} onNearTop={() => {}} place={find?.place} />
    </View>
  )
}

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

function inSight(key: string, fraction: number) {
  const list = views.get('list')!.getFrameInWindow()
  const row = views.get(key)!.getFrameInWindow()
  const point = row.y + row.height * fraction
  expect(point).toBeGreaterThanOrEqual(list.y - 1)
  expect(point).toBeLessThanOrEqual(list.y + list.height + 1)
}

async function shows(find: Find, key: string, fraction: number) {
  chat.show(find)
  await wait(600)
  await waitFor(() => inSight(key, fraction), { timeout: 5000 })
}

describe('find in chat', () => {
  it('scrolls to every hit, also to one far down a row taller than the screen', async () => {
    await render(<Chat />)
    await wait(500)
    const first = search(null, rows, 'needle', false)
    expect(first.hits.map(hit => hit.key)).toEqual(['p3', 'p150', 'p220'])
    await shows(first, 'p220', first.place!.alignment)
    const second = stepFind(first, rows, -1)
    await shows(second, 'p150', 0.5)
    const third = stepFind(second, rows, -1)
    await shows(third, 'p3', 0.5)
    const wrapped = stepFind(third, rows, -1)
    await shows(wrapped, 'p220', wrapped.place!.alignment)
  }, 60_000)
})

const actions: RowActions = {
  copy: () => {},
  loadImage: () => Promise.reject(new Error('no image')),
  toolDetail: () => Promise.reject(new Error('no detail')),
  sendQueued: () => {},
  dequeue: () => {},
  editQueued: () => {},
  sendAgain: () => {},
  discard: () => {},
  stopTask: () => {},
  renderAsk: () => null,
}

const held = Object.fromEntries(Object.entries(rowRenderers(actions)).map(([kind, render]) => [kind, (info: { item: { key: string } }) => (
  <View key={info.item.key} ref={hold(info.item.key)}>{(render as (of: typeof info) => ReactNode)(info)}</View>
)])) as unknown as ListRenderers<RowData>

const STARTED = 100_000
const paragraphs = (word: string, count: number) => Array.from({ length: count }, (_, index) => `${word} ${index}. ${LINE}`).join('\n\n')

function answer(name: string, length = 30) {
  const steps = (fold?: true): Step[] => [
    { k: 'text', text: 'Looking into the needle first.', fold },
    { k: 'tool', id: `${name}-1`, name: 'Read', what: 'Read a.ts', done: true },
    { k: 'text', text: 'Found the cause.', fold },
    { k: 'tool', id: `${name}-2`, name: 'Bash', what: 'ls', cmd: 'ls', done: true },
    { k: 'text', text: paragraphs('Answer', length) },
  ]
  const history: Turn = { id: `${name}-history`, role: 'assistant', ts: 1000, steps: [{ k: 'text', text: paragraphs('Before', 30) }] }
  const state: ChatState = { name, link: 'live', connected: true, loaded: true, savedAt: null, caughtUp: true, slow: false, remembered: false, error: null, sessionId: null, cwd: null, turns: [history], older: 'none', live: null, working: false, since: null, background: null, tasks: [], toolRunning: false, asks: [], queued: [], outbox: [] }
  const live = rowsOf({ ...state, live: { id: name, startedAt: STARTED, steps: steps() } })
  const done = rowsOf({ ...state, turns: [history, { id: `${name}-answer`, role: 'assistant', ts: STARTED, answered: true, dur: 414_000, steps: steps(true) }] })
  const keyOf = (start: string) => done.find((row) => row.kind === 'para' && row.data.runs[0]!.text.startsWith(start))!.key
  return { live, done, keyOf, tool: done.find((row) => row.kind === 'tools')!.key }
}

const folding = { show: (_: Row[]) => {}, look: (_: Place | null) => {} }
const screen = createScreen()

function Folding({ first, line }: { first: Row[]; line?: boolean }) {
  useSyncExternalStore(folds.subscribe, folds.version)
  const [shown, setShown] = useState(first)
  const [following, setFollowing] = useState(true)
  const [place, setPlace] = useState<Place | null>(null)
  folding.show = setShown
  folding.look = (next) => {
    setFollowing(false)
    setPlace(next)
  }
  const fold = line ? unfolded(shown, folds.has).find((row) => row.kind === 'fold') : undefined
  return (
    <View layout={{ flex: 1 }}>
      {fold ? <Fold data={fold.data} /> : null}
      <View ref={hold('list')} layout={{ flex: 1 }}>
        <ChatList rows={shown} renderers={held} following={following} onFollowingChange={setFollowing} onNearTop={() => {}} place={place} />
      </View>
    </View>
  )
}

async function open(first: Row[], line?: boolean) {
  views.clear()
  await render(<Tree ref={screen.ref}><Folding first={first} line={line} /></Tree>)
  await wait(800)
}

async function scrollTo(rows: Row[], key: string) {
  folding.look({ key, type: rows.find((row) => row.key === key)!.kind, alignment: 0.3, n: 1 })
  await wait(800)
  folding.look(null)
  await wait(300)
}

const top = (key: string) => views.get(key)!.getFrameInWindow().y

describe('a folded turn', () => {
  it('opens and closes at a tap on its line', async () => {
    const { done, keyOf, tool } = answer('tap', 2)
    await open(done.slice(-8), true)
    expect(screen.has('Worked for 6m 54s · 2 steps, collapsed')).toBe(true)
    expect(views.has(tool)).toBe(false)
    await screen.tap('Worked for')
    await waitFor(() => inSight(keyOf('Looking'), 0.5))
    expect(views.has(tool)).toBe(true)
    expect(screen.has('Worked for 6m 54s · 2 steps, expanded')).toBe(true)
    await screen.tap('Worked for')
    await waitFor(() => expect(views.has(tool)).toBe(false))
  }, 60_000)

  it('folds under a person at the bottom, who keeps seeing the bottom', async () => {
    const { live, done, tool } = answer('bottom', 3)
    await open(live)
    inSight('end', 0.5)
    folding.show(done)
    await wait(800)
    expect(views.has(tool)).toBe(false)
    inSight('end', 0.5)
  }, 60_000)

  it('stays open, and in place, under a person who had scrolled up to its steps', async () => {
    const { live, done, tool } = answer('steps')
    await open(live)
    await scrollTo(live, tool)
    const before = top(tool)
    folding.show(done)
    await wait(800)
    expect(Math.abs(top(tool) - before)).toBeLessThan(2)
    expect(folds.has('s:steps-1')).toBe(true)
  }, 60_000)

  it('folds behind a person who had scrolled up to the answer, which stays in place', async () => {
    const { live, done, keyOf, tool } = answer('middle')
    await open(live)
    const key = keyOf('Answer 12.')
    await scrollTo(live, key)
    const before = top(key)
    folding.show(done)
    await wait(800)
    expect(Math.abs(top(key) - before)).toBeLessThan(2)
    expect(views.has(tool)).toBe(false)
  }, 60_000)

  it('opens for a match inside it and stays open when find is closed', async () => {
    const { done, keyOf } = answer('match')
    await open(done)
    const found = search(null, done, 'needle', false)
    folding.look(found.place)
    await wait(800)
    inSight(keyOf('Looking'), 0.5)
    folding.look(null)
    await wait(300)
    expect(views.has(keyOf('Looking'))).toBe(true)
  }, 60_000)
})
