import { createContext, useCallback, useContext, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { Accessible } from 'app-bdchrome'
import { RichText } from 'app-bdtext'
import { List, ListDataSource, Text, useSafeAreaInsets, View, type ListItem, type ListRenderers } from 'nitro-ui-renderer'
import type { BatteryStats, Connection, DashState, DiskStats, Limits, LimitWindow, Link, PlanSummary, Server, Session } from '../core/contract'
import { DEMO_SERVER } from '../core/demo'
import { dashboardUrl, loginName } from '../core/newchat'
import type { Plans as PlanStore } from '../core/plans'
import { accountCards, type AccountCard } from '../core/signin'
import { outlookOf, spendOf, type SpendRange } from '../core/usage'
import { isLit } from './chatChrome'
import { ageText, bannerOf, chatData, ChatRow, type ChatData } from './Chats'
import { Banner, Group, GroupRow, SectionLabel, TITLE_INSET, useNow } from './kit'
import { Columns, levelTint, Meter } from './Meter'
import { isWorking, listOrder, needsYou, stateOf } from './next'
import { isRunning, Notice, planData, PlanRow, planTitle, type NoticeData, type PlanData } from './Plans'
import { openLink } from './rows/actions'
import { weight } from './rows/tokens'
import { swipeData, SwipeRow, useSwipes, withLeaving, type Removals, type SwipeActions, type SwipeData } from './Swipe'
import { color, radius, space, stateColor, type } from './theme'
import { LimitMeter, SpendCard, type LimitData, type SpendData } from './Usage'

const BOTTOM_INSET = 150
const WORKING_SHOWN = 5
const TILE_HEIGHT = 74
const NUMBER = 34
const DIM = 0.5

const panel = { background: color.surface, borderColor: color.line, cornerRadius: radius.card }

export const OverviewShown = createContext(true)

export function amount(bytes: number): string {
  const [size, unit] = bytes >= 2 ** 40 ? [2 ** 40, 'TB'] : [2 ** 30, 'GB']
  const value = bytes / size
  return `${value >= 100 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, '')} ${unit}`
}

const usedOf = (used: number, total: number) => {
  const [first, second] = [amount(used), amount(total)]
  return first.slice(-2) === second.slice(-2) ? `${first.slice(0, -3)} / ${second}` : `${first} / ${second}`
}

export function untilText(ms: number): string {
  const minutes = Math.ceil(ms / 60000)
  if (minutes < 60) return `${minutes}m`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
  return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`
}

export function limitData(label: string, window: LimitWindow | null | undefined, kind: 'session' | 'week', asOf: number | null | undefined, now: number): LimitData[] {
  if (!window) return []
  if (window.reset) return [{ label, value: 'Reset', pct: null, tint: color.cyan, note: 'next window starts with your next message', outlook: null }]
  const pct = window.pct ?? null
  const severe = window.severity && window.severity !== 'normal'
  const tint = pct === null ? color.cyan : pct >= 90 || window.severity === 'critical' ? color.red : pct >= 70 || severe ? color.amber : color.cyan
  const left = (window.resetsAt ?? 0) - now
  return [{ label, value: pct === null ? '—' : `${Math.round(pct)}%`, pct, tint, note: left > 0 ? `resets in ${untilText(left)}` : '', outlook: outlookOf(window, kind, asOf, now) }]
}

type AccountData = { name: string; plan: string; meters: LimitData[]; error: string; dim: boolean }

function accountData(account: string, limits: Limits, state: DashState, lit: boolean, now: number): AccountData {
  const meters = [
    ...limitData('5h', limits.session, 'session', limits.fetchedAt, now),
    ...limitData('Week', limits.weekly, 'week', limits.fetchedAt, now),
    ...(limits.scoped ?? []).flatMap((window) => limitData(window.name ?? 'Model', window, 'week', limits.fetchedAt, now)),
  ]
  return { name: loginName(state, account), plan: limits.plan ?? '', meters, error: meters.length === 0 ? limits.error ?? 'No data' : '', dim: !lit || Boolean(limits.stale) }
}

const planIdOf = (plan: PlanSummary) => plan.id

type SignInData = {
  rows: { account: string; words: string; chat: string | null }[]
  open: (name: string) => void
  signIn: (account: string) => void
}

const signInWords = ({ kind, waiting }: AccountCard, name: string) => {
  if (kind === 'expired') return `${name} login expired`
  if (kind === 'open') return `${name} sign-in is open`
  return waiting.length === 1 ? 'A message was not answered' : `${waiting.length} messages were not answered`
}

type Items = {
  signins: SignInData
  banner: { words: string; retry: () => void; browser?: () => void }
  title: { host: string }
  tiles: { connection: Connection }
  meters: { connection: Connection }
  section: { title: string }
  chat: ChatData
  counts: { working: number; waiting: number; done: number; lit: boolean }
  all: { open: () => void }
  notice: NoticeData
  plans: { value: string; open: boolean; toggle: () => void }
  plan: PlanData & SwipeData & { live: boolean }
  spend: SpendData
  account: AccountData
}

export function overviewItems({ connection, link, state, sessions, savedAt, plans, plansError, plansOpen, togglePlans, range, setRange, swiped, removals, now, open, openPlan, openAll, signIn, grab, swipe, remove, browser }: {
  connection: Connection
  link: Link
  state: DashState | null
  sessions: Session[]
  savedAt: number | null
  plans: PlanSummary[] | null
  plansError: string | null
  plansOpen: boolean
  togglePlans: () => void
  range: SpendRange
  setRange: (range: SpendRange) => void
  swiped: string | null
  removals: Removals<PlanSummary>
  now: number
  open: (name: string) => void
  openPlan: (id: string) => void
  openAll: () => void
  signIn: (account: string) => void
  browser?: () => void
} & SwipeActions): ListItem<Items>[] {
  const live = link === 'live'
  const lit = isLit(link)
  const projects = state?.projects ?? []
  const items: ListItem<Items>[] = []
  const banner = bannerOf(link, connection.retry, browser)
  items.push({ type: 'title', key: 'title', data: { host: state?.host.hostname ?? '' } })
  if (banner) items.push({ type: 'banner', key: 'banner', data: banner })
  items.push({ type: 'tiles', key: 'tiles', data: { connection } })
  items.push({ type: 'meters', key: 'meters', data: { connection } })

  const chats = listOrder(sessions, projects)
  const rows = (group: string, list: Session[]) =>
    list.forEach((session, i) =>
      items.push({ type: 'chat', key: `${group}:${session.name}`, data: chatData(session, projects, { link, savedAt, now, open, first: i === 0, last: i === list.length - 1 }) }),
    )
  const waiting = chats.filter((session) => needsYou(session.claude!))
  const logins = accountCards(state).map((card) => ({
    account: card.account,
    words: signInWords(card, loginName(state!, card.account)),
    chat: card.kind === 'retry' ? card.waiting.find((name) => sessions.some((session) => session.name === name)) ?? null : null,
  }))
  if (waiting.length > 0 || logins.length > 0) {
    items.push({ type: 'section', key: 'section:needs', data: { title: 'Needs you' } })
    if (logins.length > 0) items.push({ type: 'signins', key: 'signins', data: { rows: logins, open, signIn } })
    rows('needs', waiting)
  }
  const order = state?.host.accounts ?? []
  const limits = Object.entries(state?.claude.limits ?? {}).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
  if (limits.length > 0) items.push({ type: 'section', key: 'section:limits', data: { title: 'Limits' } })
  for (const [account, one] of limits) items.push({ type: 'account', key: `account:${account}`, data: accountData(account, one, state!, lit, now) })
  const spend = spendOf(state?.claude.usage, order, range)
  if (spend) {
    items.push({ type: 'section', key: 'section:spend', data: { title: 'Spent' } })
    items.push({ type: 'spend', key: 'spend', data: { spend, range, names: spend.accounts.map(({ id }) => loginName(state!, id)), live: lit, setRange } })
  }

  const working = chats.filter(isWorking)
  items.push({ type: 'section', key: 'section:claude', data: { title: 'Claude' } })
  items.push({
    type: 'counts',
    key: 'counts',
    data: { working: working.length, waiting: waiting.length, done: chats.filter((session) => stateOf(session.claude!).tint === stateColor.done).length, lit },
  })
  rows('working', working.slice(0, WORKING_SHOWN))
  items.push({ type: 'all', key: 'all', data: { open: openAll } })

  const all = withLeaving(plans?.filter((plan) => !plan.archived) ?? [], removals, planIdOf)
  const asking = all.filter((plan) => plan.waiting.length > 0)
  const running = all.filter((plan) => isRunning(plan) && plan.waiting.length === 0)
  const shown = [...asking, ...running]
  const failed = plans === null && live ? plansError : null
  if (failed) items.push({ type: 'notice', key: 'plans-error', data: { words: failed } })
  if (shown.length > 0) {
    const value = asking.length === 0 ? String(shown.length) : asking.length === 1 ? '1 waits for you' : `${asking.length} wait for you`
    items.push({ type: 'plans', key: 'plans', data: { value, open: plansOpen, toggle: togglePlans } })
  }
  if (plansOpen)
    shown.forEach((plan, i) =>
      items.push({
        type: 'plan',
        key: `plan:${plan.id}`,
        data: {
          ...planData(plan, { open: openPlan, first: i === 0, last: i === shown.length - 1 }),
          ...swipeData(plan.id, { swiped, removals, leaving: !plans?.includes(plan), grab, swipe, remove }),
          live,
        },
      }),
    )
  return items
}

function useWhileShown<T>(connection: Connection, read: () => T): T {
  const shown = useContext(OverviewShown)
  const subscribe = useCallback((fn: () => void) => (shown ? connection.subscribeStats(fn) : () => {}), [shown, connection])
  return useSyncExternalStore(subscribe, read)
}

function Tile({ label, pct, detail, times, values, tint, dim }: { label: string; pct: number; detail: string; times: number[]; values: number[]; tint: string; dim: boolean }) {
  const value = `${Math.round(pct)}%`
  return (
    <Accessible label={`${label} ${value}, ${detail}`} role="text" style={{ cornerRadius: radius.card }} layout={{ flex: 1 }}>
      <View style={panel} layout={{ flexGrow: 1, borderWidth: 1, padding: space.md, gap: 6, overflow: 'hidden' }}>
        <View layout={{ height: TILE_HEIGHT }}>
          <View style={{ opacity: dim ? DIM : 1 }} layout={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
            <Columns times={times} values={values} tint={tint} height={TILE_HEIGHT} />
          </View>
          <Text {...type.caption} color={color.dim} numberOfLines={1} iosRenderer="core-text">{label}</Text>
          <View style={{ opacity: dim ? DIM : 1 }}>
            <RichText runs={[{ text: value, code: true, bold: true }]} size={NUMBER} lineHeight={NUMBER + 8} color={tint === color.cyan ? color.text : tint} isUserInteractionEnabled={false} />
          </View>
        </View>
        <RichText runs={[{ text: detail, code: true }]} size={type.monoXs.fontSize} lineHeight={type.monoXs.lineHeight} color={dim ? color.dim : color.muted} isUserInteractionEnabled={false} />
      </View>
    </Accessible>
  )
}

function Tiles({ connection }: Items['tiles']) {
  const stats = useWhileShown(connection, connection.stats)
  const history = useWhileShown(connection, connection.history)
  const link = useSyncExternalStore(connection.subscribe, connection.link)
  const dim = !isLit(link)
  const now = useNow(5000, dim)
  if (!stats) {
    const coming = isLit(link) || link === 'connecting'
    return <Notice words={coming ? 'Waiting for the numbers…' : 'No numbers without a connection'} busy={coming} />
  }
  const { cpu, gpu, load } = stats
  const degrees = (temp: number | null) => (temp === null ? null : `${Math.round(temp)}°`)
  return (
    <View layout={{ paddingHorizontal: space.md, paddingTop: space.lg, gap: space.sm }}>
      {dim && <Text {...type.sub} color={color.dim} layout={{ paddingHorizontal: space.xs }}>{`Last numbers from ${ageText(stats.ts, Math.max(now, stats.ts))} ago`}</Text>}
      <View layout={{ flexDirection: 'row', gap: space.sm }}>
        <Tile
          label="CPU"
          pct={cpu.pct}
          detail={[load[0] === undefined ? null : `load ${load[0].toFixed(1)}`, degrees(cpu.temp)].filter(Boolean).join(' · ')}
          times={history?.t ?? []}
          values={history?.cpu ?? []}
          tint={levelTint(cpu.pct, 60, 85)}
          dim={dim}
        />
        {gpu && (
          <Tile
            label="GPU"
            pct={gpu.util}
            detail={[usedOf(gpu.memUsed, gpu.memTotal), degrees(gpu.temp)].filter(Boolean).join(' · ')}
            times={history?.t ?? []}
            values={history?.gpu ?? []}
            tint={levelTint(gpu.util, 85, 100)}
            dim={dim}
          />
        )}
      </View>
    </View>
  )
}

function diskMeter({ mount, used, size }: DiskStats) {
  const pct = size > 0 ? (used / size) * 100 : 0
  return <Meter key={mount} label={`Disk ${mount}`} value={usedOf(used, size)} pct={pct} tint={levelTint(pct, 75, 90)} />
}

function batteryMeter({ pct, ac, status, minsLeft }: BatteryStats) {
  const draining = !ac || status === 'Discharging'
  const tint = !draining ? color.cyan : pct <= 10 ? color.red : pct <= 25 ? color.amber : color.cyan
  return <Meter label="Battery" value={`${Math.round(pct)}%`} pct={pct} tint={tint} note={draining && minsLeft ? `${untilText(minsLeft * 60000)} left` : undefined} />
}

function Meters({ connection }: Items['meters']) {
  const stats = useWhileShown(connection, connection.stats)
  const link = useSyncExternalStore(connection.subscribe, connection.link)
  if (!stats) return <View />
  const { mem, disks, battery } = stats
  const used = mem.total - mem.available
  const pct = mem.total > 0 ? (used / mem.total) * 100 : 0
  return (
    <View layout={{ paddingHorizontal: space.md, paddingTop: space.sm }}>
      <View style={{ ...panel, opacity: isLit(link) ? 1 : DIM }} layout={{ borderWidth: 1, padding: space.lg, gap: space.md }}>
        <Meter label="Memory" value={usedOf(used, mem.total)} pct={pct} tint={levelTint(pct, 75, 90)} />
        {disks?.map(diskMeter)}
        {battery && batteryMeter(battery)}
      </View>
    </View>
  )
}

function Counts({ working, waiting, done, lit }: Items['counts']) {
  const cells = [
    { word: 'Working', count: working, tint: color.text },
    { word: 'Waiting', count: waiting, tint: waiting > 0 ? color.amber : color.text },
    { word: 'Done', count: done, tint: color.text },
  ]
  return (
    <View layout={{ paddingHorizontal: space.md, paddingBottom: space.sm }}>
      <Accessible label={cells.map((cell) => `${cell.count} ${cell.word.toLowerCase()}`).join(', ')} role="text" style={{ cornerRadius: radius.card }}>
        <View style={{ ...panel, opacity: lit ? 1 : DIM }} layout={{ borderWidth: 1, flexDirection: 'row', paddingVertical: space.md }}>
          {cells.map((cell) => (
            <View key={cell.word} layout={{ flex: 1, alignItems: 'center', gap: 2 }}>
              <RichText runs={[{ text: String(cell.count), code: true, bold: true }]} size={type.title.fontSize} lineHeight={type.title.lineHeight} color={cell.tint} isUserInteractionEnabled={false} />
              <Text {...type.sub} color={color.dim} numberOfLines={1} iosRenderer="core-text">{cell.word}</Text>
            </View>
          ))}
        </View>
      </Accessible>
    </View>
  )
}

function Account({ name, plan, meters, error, dim }: AccountData) {
  return (
    <View layout={{ paddingHorizontal: space.md, paddingBottom: space.sm }}>
      <View style={{ ...panel, opacity: dim ? DIM : 1 }} layout={{ borderWidth: 1, padding: space.lg, gap: space.md }}>
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Text {...type.rowTitle} color={color.text} numberOfLines={1} iosRenderer="core-text" layout={{ flex: 1 }}>{name}</Text>
          {plan ? <Text {...type.sub} color={color.dim} numberOfLines={1} iosRenderer="core-text">{plan}</Text> : null}
        </View>
        {meters.map((meter) => <LimitMeter key={meter.label} {...meter} />)}
        {error ? <Text {...type.sub} fontWeight={weight('regular')} color={color.red}>{error}</Text> : null}
      </View>
    </View>
  )
}

function SignInRows({ rows, open, signIn }: SignInData) {
  return (
    <View layout={{ paddingHorizontal: space.md, paddingBottom: space.sm }}>
      <Group>
        {rows.map((row) => (
          <GroupRow key={row.account} label={row.words} icon="key" chevron onPress={() => (row.chat === null ? signIn(row.account) : open(row.chat))} />
        ))}
      </Group>
    </View>
  )
}

const renderers: ListRenderers<Items> = {
  signins: ({ item }) => <SignInRows {...item.data} />,
  banner: ({ item }) => <Banner words={item.data.words} onRetry={item.data.retry} onBrowser={item.data.browser} />,
  title: ({ item }) => (
    <Accessible label={['Mission Control', item.data.host].filter(Boolean).join(', ')} role="header">
      <View layout={{ paddingHorizontal: space.lg, gap: 2 }}>
        <Text {...type.display} color={color.text}>Mission Control</Text>
        {item.data.host ? <RichText runs={[{ text: item.data.host, code: true }]} size={type.mono.fontSize} lineHeight={type.mono.lineHeight} color={color.dim} isUserInteractionEnabled={false} /> : null}
      </View>
    </Accessible>
  ),
  tiles: ({ item }) => <Tiles {...item.data} />,
  meters: ({ item }) => <Meters {...item.data} />,
  section: ({ item }) => <SectionLabel title={item.data.title} />,
  chat: ({ item }) => <ChatRow {...item.data} />,
  counts: ({ item }) => <Counts {...item.data} />,
  all: ({ item }) => (
    <View layout={{ paddingHorizontal: space.md, paddingTop: space.sm }}>
      <Group>
        <GroupRow label="All chats" chevron onPress={item.data.open} />
      </Group>
    </View>
  ),
  notice: ({ item }) => <Notice {...item.data} />,
  plans: ({ item }) => (
    <View layout={{ paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: space.sm }}>
      <Group>
        <GroupRow label="Plans" icon="plan" value={item.data.value} chevron={item.data.open ? 'down' : true} onPress={item.data.toggle} />
      </Group>
    </View>
  ),
  spend: ({ item }) => <SpendCard {...item.data} />,
  plan: ({ item }) => (
    <SwipeRow {...item.data} action="Archive" icon="folder" tint={color.accent}>
      <PlanRow {...item.data} bare />
    </SwipeRow>
  ),
  account: ({ item }) => <Account {...item.data} />,
}

const same = (before: { data: object }, after: { data: object }) => JSON.stringify(before.data) === JSON.stringify(after.data)

const createSource = () =>
  new ListDataSource<Items>({
    isContentEqualByType: { banner: same, title: same, tiles: same, meters: same, section: same, chat: same, counts: same, all: same, notice: same, plans: same, plan: same, spend: same, account: same, signins: same },
  })

export function Overview({ connection, plans, server, onOpen, onPlan, onArchived, onSignIn, onAllChats }: {
  connection: Connection
  plans: PlanStore
  server: Server
  onOpen: (name: string) => void
  onPlan: (id: string) => void
  onArchived: (title: string, archivedId: string) => void
  onSignIn: (account: string) => void
  onAllChats: () => void
}) {
  const safe = useSafeAreaInsets()
  const state = useSyncExternalStore(connection.subscribe, connection.state)
  const sessions = useSyncExternalStore(connection.subscribe, connection.sessions)
  const link = useSyncExternalStore(connection.subscribe, connection.link)
  const savedAt = useSyncExternalStore(connection.subscribe, connection.savedAt)
  const list = useSyncExternalStore(plans.subscribe, plans.list)
  const plansError = useSyncExternalStore(plans.subscribe, () => plans.error())
  const [source] = useState(createSource)
  const [plansOpen, setPlansOpen] = useState(false)
  const [range, setRange] = useState<SpendRange>('week')
  const now = useNow(5000)
  const { closes, onScroll, open: openPlan, ...swipes } = useSwipes({
    items: list ?? [],
    shown: useContext(OverviewShown),
    idOf: planIdOf,
    onOpen: onPlan,
    onRemove: async (plan) => {
      const result = await plans.archive(plan.id)
      if (result.ok) onArchived(planTitle(plan), result.id)
      return result
    },
  })

  useLayoutEffect(() => {
    source.replaceData(
      overviewItems({
        connection,
        link,
        state,
        sessions,
        savedAt,
        plans: list,
        plansError,
        plansOpen,
        togglePlans: () => setPlansOpen(!plansOpen),
        range,
        setRange,
        now,
        open: onOpen,
        openPlan,
        ...swipes,
        openAll: onAllChats,
        signIn: onSignIn,
        browser: server.url === DEMO_SERVER.url ? undefined : () => openLink(dashboardUrl(server)),
      }),
      closes(),
    )
  })

  return (
    <List
      dataSource={source}
      renderers={renderers}
      onScroll={onScroll}
      contentPadding={{ top: safe.top + TITLE_INSET, bottom: BOTTOM_INSET, left: safe.left, right: safe.right }}
      layout={{ flex: 1 }}
    />
  )
}
