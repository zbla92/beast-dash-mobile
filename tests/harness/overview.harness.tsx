import { createNavigationContainerRef } from '@react-navigation/core'
import { afterAll, beforeAll, describe, expect, it, render, waitFor } from 'nitro-ui-harness'
import { View } from 'nitro-ui-renderer'
import { createApi } from '../../src/core/api'
import { pair } from '../../src/core/client'
import { createConnection } from '../../src/core/connection'
import type { Connection, Server, Session, StatsHistory } from '../../src/core/contract'
import { createPlans, type Plans } from '../../src/core/plans'
import type { PushStatus } from '../../src/core/push'
import { ports } from '../../src/platform/ports'
import { App, type Device, type Routes } from '../../src/ui/App'
import { pageAfter, pageOffset, type LimitCardsData } from '../../src/ui/LimitCards'
import { columns, levelTint } from '../../src/ui/Meter'
import { amount, limitData, Overview, overviewItems, untilText } from '../../src/ui/Overview'
import { Shown } from '../../src/ui/signal'
import { color } from '../../src/ui/theme'

const URL = 'http://127.0.0.1:8799'
const off: PushStatus = { state: 'off', message: '' }
const nothing = () => {}

const device: Device = {
  ports,
  media: {
    pickPhotos: async () => [],
    takePhoto: async () => [],
    pickFiles: async () => [],
    keepCopied: async () => Promise.reject(new Error('Nothing copied')),
    upload: async () => ({ status: 200, body: '{}' }),
    cancelUpload: () => {},
    discard: () => {},
    requestMicrophone: async () => false,
    startRecording: async () => {},
    stopRecording: async () => undefined,
    level: () => 0,
    fileSize: () => 0,
  },
  copy: () => {},
  report: async () => {},
  push: {
    start: () => () => {},
    setReady: () => {},
    showChat: () => {},
    enable: async () => off,
    disable: async () => off,
    forget: async () => off,
    restore: () => {},
    status: () => off,
    subscribe: () => () => {},
  },
  usePush: () => {},
}

let server: Server
let connection: Connection
let plans: Plans

beforeAll(async () => {
  const paired = await pair(ports, URL, 'BEAST234', 'Harness')
  if ('error' in paired) throw new Error(paired.message)
  server = paired
  connection = createConnection(ports)
  connection.start()
  plans = createPlans({ api: createApi(ports, server), connection, ports })
  await waitFor(() => expect(connection.link()).toBe('live'), { timeout: 4000 })
  await waitFor(() => expect(connection.stats() !== null && connection.history() !== null && plans.list() !== null).toBe(true), { timeout: 4000 })
})

afterAll(async () => {
  connection.stop()
  ports.kv.remove('home.tab')
  await ports.secrets.write(null)
})

const itemsNow = (plansOpen = false) =>
  overviewItems({
    connection,
    link: connection.link(),
    state: connection.state(),
    sessions: connection.sessions(),
    savedAt: connection.savedAt(),
    plans: plans.list(),
    plansError: plans.error(),
    plansOpen,
    togglePlans: nothing,
    range: 'week',
    setRange: nothing,
    limitsOf: null,
    showLimitsOf: nothing,
    now: Date.now(),
    open: nothing,
    glance: nothing,
    openPlan: nothing,
    swiped: null,
    removals: new Map(),
    grab: nothing,
    swipe: nothing,
    remove: nothing,
    openAll: nothing,
    signIn: nothing,
  })

const watched = () => {
  let drawn = 0
  const copies = new WeakMap<StatsHistory, StatsHistory>()
  const none: Session[] = []
  const seen: Connection = {
    ...connection,
    sessions: () => none,
    history: () => {
      const real = connection.history()
      if (!real) return real
      const copy = copies.get(real) ?? {
        ...real,
        get cpu() {
          drawn = Math.max(drawn, real.t.at(-1) ?? 0)
          return real.cpu
        },
      }
      copies.set(real, copy)
      return copy
    },
  }
  return { seen, drawn: () => drawn }
}

const nextStats = () =>
  new Promise<void>((resolve) => {
    const stop = connection.subscribeStats(() => {
      stop()
      resolve()
    })
  })

const overview = (seen: Connection, shown: boolean) => (
  <View style={{ background: color.bg }} layout={{ flex: 1 }}>
    <Shown.Provider value={shown}>
      <Overview connection={seen} plans={plans} server={server} onOpen={nothing} onGlance={nothing} onPlan={nothing} onArchived={nothing} onSignIn={nothing} onAllChats={nothing} />
    </Shown.Provider>
  </View>
)

describe('overview', () => {
  it('puts the limits first, the chats that need you right under them, then the working chats, the plans in one row, the computer and the spending', () => {
    const types = itemsNow().map((item) => item.type)
    expect(types.slice(0, 3)).toEqual(['title', 'limits', 'section'])
    expect(itemsNow()[2]!.data).toEqual({ title: 'Needs you' })
    expect(types.indexOf('chat')).toBeLessThan(types.indexOf('tiles'))
    expect(types.indexOf('meters')).toBeLessThan(types.indexOf('spend'))
    expect(types.indexOf('all')).toBeLessThan(types.indexOf('plans'))
    expect(types.indexOf('plans')).toBeLessThan(types.indexOf('tiles'))
    expect(types.at(-1)).toBe('spend')
    const limits = itemsNow().find((item) => item.type === 'limits')!.data as LimitCardsData
    expect(limits.accounts.map(({ account }) => account)).toEqual(['personal', 'work', 'codex'])
    expect(itemsNow(true).filter((item) => item.type === 'plan').map((item) => item.key)).toEqual(['plan:northwind-app/offline-orders', 'plan:atlas-api/webhooks'])
  })

  it('colours a load, a limit and its reset', () => {
    expect([levelTint(60, 60, 85), levelTint(61, 60, 85), levelTint(86, 60, 85)]).toEqual([color.cyan, color.amber, color.red])
    expect(limitData('5h', { pct: 90, resetsAt: 130 * 60000 }, 'session', 0, 0)[0]).toMatchObject({ label: '5h', value: '90%', pct: 90, tint: color.red, note: 'resets in 2h 10m', outlook: { early: true, reach: 100 } })
    expect(limitData('Week', { pct: 12, severity: 'warning' }, 'week', 0, 0)[0]!.tint).toBe(color.amber)
    expect(limitData('Week', { reset: true, pct: 99 }, 'week', 0, 0)[0]!.value).toBe('Reset')
    expect(limitData('Week', null, 'week', 0, 0)).toEqual([])
    expect([untilText(5 * 60000), untilText(76 * 3600000)]).toEqual(['5m', '3d 4h'])
    expect([amount(2 ** 31), amount(2 ** 40)]).toEqual(['2 GB', '1 TB'])
  })

  it('moves the limits one login at a time and holds at both ends', () => {
    expect([pageAfter(0, -200, 0, 300, 3), pageAfter(0, -40, -900, 300, 3), pageAfter(0, -40, 0, 300, 3)]).toEqual([1, 1, 0])
    expect([pageAfter(1, 200, 0, 300, 3), pageAfter(0, 200, 0, 300, 3), pageAfter(2, -200, 0, 300, 3)]).toEqual([0, 0, 2])
    expect([pageOffset(-300, -50, 300, 3), pageOffset(0, 40, 300, 3), pageOffset(-600, -40, 300, 3)]).toEqual([-350, 10, -610])
  })

  it('groups the samples of a tile into columns that keep their place', () => {
    const times = [0, 2000, 4000, 6000, 8000, 10000]
    expect(columns(times, [5, 40, 10, 20, 7, 3])).toEqual([40, 7])
    expect(columns([...times, 12000], [5, 40, 10, 20, 7, 3, 90])).toEqual([40, 90])
    expect(columns(times.slice(1), [40, 10, 20, 7, 3])).toEqual([40, 7])
    const many = Array.from({ length: 200 }, (_, i) => i * 8000)
    expect(columns(many, many.map((_, i) => i % 100))).toHaveLength(45)
    expect(columns([], [])).toEqual([])
  })

  it('redraws the tiles on new numbers only while it is shown', async () => {
    const shown = watched()
    const first = await render(overview(shown.seen, true))
    await waitFor(() => expect(shown.drawn()).toBeGreaterThan(0))
    const before = shown.drawn()
    await nextStats()
    await waitFor(() => expect(shown.drawn()).toBeGreaterThan(before))
    await first.unmount()

    const hidden = watched()
    await render(overview(hidden.seen, false))
    await waitFor(() => expect(hidden.drawn()).toBeGreaterThan(0))
    const settled = hidden.drawn()
    await nextStats()
    await nextStats()
    expect(hidden.drawn()).toBe(settled)
  }, 30000)

  it('opens first, and Android back goes to it from the chats', async () => {
    ports.kv.remove('home.tab')
    const navigation = createNavigationContainerRef<Routes>()
    const backOf = () => (navigation.getCurrentOptions() as { onAndroidBackPress?: () => void } | undefined)?.onAndroidBackPress
    const first = await render(<App device={device} navigation={navigation} />)
    await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('Chats'))
    expect(backOf()).toBeUndefined()
    await first.unmount()

    ports.kv.set('home.tab', 'chats')
    await render(<App device={device} navigation={navigation} />)
    await waitFor(() => expect(backOf()).toBeDefined())
    backOf()!()
    await waitFor(() => expect(backOf()).toBeUndefined())
    expect(ports.kv.get('home.tab')).toBe('overview')
  }, 20000)
})
