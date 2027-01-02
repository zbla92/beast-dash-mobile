import { useContext, useLayoutEffect, useState } from 'react'
import { Accessible } from 'app-bdchrome'
import { RichText } from 'app-bdtext'
import { List, ListDataSource, Text, useSafeAreaInsets, View, type ListItem, type ListRenderers } from 'nitro-ui-renderer'
import type { BatteryStats, Connection, DashState, DiskStats, Limits, LimitWindow, Link, PlanSummary, Project, Server, Session } from '../core/contract'
import { DEMO_SERVER } from '../core/demo'
import { dashboardUrl, loginName } from '../core/newchat'
import type { Plans as PlanStore } from '../core/plans'
import { accountCards, type AccountCard } from '../core/signin'
import SHARED_CHAT from '../core/shared-chat.cjs'
import { outlookOf, spendOf, type SpendRange } from '../core/usage'
import { isLit } from './chatChrome'
import { ageText, bannerOf, chatData, chatName, ChatRow, useWhileShown, type ChatData } from './Chats'
import { Banner, Group, GroupRow, SectionLabel, TITLE_INSET, useNow } from './kit'
import { LimitCards, type AccountData, type LimitCardsData } from './LimitCards'
import { Columns, levelTint, Meter } from './Meter'
import { isWorking, listOrder, needsYou, signalFor, toneTint } from './next'
import { isRunning, Notice, planData, PlanRow, planTitle, type NoticeData, type PlanData } from './Plans'
import { openLink } from './rows/actions'
import { Press } from './rows/parts'
import { swipeData, SwipeRow, useSwipes, withLeaving, type Removals, type SwipeActions, type SwipeData } from './Swipe'
import { Mark, Shown } from './signal'
import { color, radius, space, type } from './theme'
import { SpendCard, type LimitData, type SpendData } from './Usage'

const BOTTOM_INSET = 150
const WORKING_SHOWN = 5
const TILE_HEIGHT = 58
const NUMBER = 26
const DIM = 0.5
const TITLE_LINE = 32

const panel = { background: color.surface, borderColor: color.line, cornerRadius: radius.card }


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

function accountData(account: string, limits: Limits, state: DashState, lit: boolean, now: number): AccountData {
  const meters = [
    ...limitData('5h', limits.session, 'session', limits.fetchedAt, now),
    ...limitData('Week', limits.weekly, 'week', limits.fetchedAt, now),
    ...(limits.scoped ?? []).flatMap((window) => limitData(window.name ?? 'Model', window, 'week', limits.fetchedAt, now)),
  ]
  return { account, name: loginName(state, account), plan: limits.plan ?? '', meters, error: meters.length === 0 ? limits.error ?? 'No data' : '', dim: !lit || Boolean(limits.stale) }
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
  title: { lines: KindLine[]; lit: boolean; live: boolean; open: (name: string) => void }
  tiles: { connection: Connection }
  meters: { connection: Connection }
  section: { title: string }
  chat: ChatData
  all: { open: () => void }
  notice: NoticeData
  plans: { value: string; open: boolean; toggle: () => void }
  plan: PlanData & SwipeData & { live: boolean }
  spend: SpendData
  limits: LimitCardsData
}

type KindLine = { key: string; shape: 'bang' | 'check' | 'dots' | 'ask' | 'bars'; fill: boolean; tone: 'perm' | 'done' | 'work' | 'wait' | 'limit'; words: string; names: string; first: string }

function titleLines(chats: Session[], projects: Project[]): KindLine[] {
  const shown = chats.map((session) => ({ session, sig: signalFor(session.claude!) }))
  const you = shown.filter(({ sig }) => sig.counts)
  const fresh = shown.filter(({ sig }) => !sig.counts && sig.id === 'done')
  const machine = ([['working', 'working'], ['quiet', 'quiet'], ['background', 'in background']] as const)
    .map(([id, word]) => ({ word, list: shown.filter(({ sig }) => !sig.counts && sig.id === id) }))
    .filter(({ list }) => list.length > 0)
  const open = shown.filter(({ sig }) => !sig.counts && !sig.fill && !sig.dim && !['done', 'working', 'quiet', 'background'].includes(sig.id))
  const limit = shown.filter(({ sig }) => sig.id === 'limit')
  const line = (kind: Pick<KindLine, 'key' | 'shape' | 'fill' | 'tone'>, list: typeof shown, words: string): KindLine[] =>
    list.length === 0 ? [] : [{ ...kind, words, names: list.map(({ session }) => chatName(session, projects).title).join(', '), first: list[0]!.session.name }]
  return [
    ...line({ key: 'you', shape: 'bang', fill: true, tone: 'perm' }, you, `${you.length} ${you.length === 1 ? 'needs' : 'need'} you`),
    ...line({ key: 'new', shape: 'check', fill: true, tone: 'done' }, fresh, `${fresh.length} new`),
    ...line({ key: 'machine', shape: 'dots', fill: true, tone: 'work' }, machine.flatMap(({ list }) => list), machine.map(({ word, list }) => `${list.length} ${word}`).join(' · ')),
    ...line({ key: 'open', shape: 'ask', fill: false, tone: 'wait' }, open, `${open.length} unanswered`),
    ...line({ key: 'limit', shape: 'bars', fill: true, tone: 'limit' }, limit, `${limit.length} at the limit`),
  ]
}

export function overviewItems({ connection, link, state, sessions, savedAt, plans, plansError, plansOpen, togglePlans, range, setRange, limitsOf, showLimitsOf, swiped, removals, now, open, glance, openPlan, openAll, signIn, grab, swipe, remove, browser }: {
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
  limitsOf: string | null
  showLimitsOf: (account: string) => void
  swiped: string | null
  removals: Removals<PlanSummary>
  now: number
  open: (name: string) => void
  glance: (name: string) => void
  openPlan: (id: string) => void
  openAll: () => void
  signIn: (account: string) => void
  browser?: () => void
} & SwipeActions): ListItem<Items>[] {
  const live = link === 'live'
  const lit = isLit(link)
  const projects = state?.projects ?? []
  const items: ListItem<Items>[] = []
  const banner = bannerOf(link, connection.retry, browser, savedAt)
  const chats = listOrder(sessions, projects)
  const waiting = chats.filter((session) => needsYou(session.claude!))
  const working = chats.filter((session) => isWorking(session) && !needsYou(session.claude!))
  items.push({ type: 'title', key: 'title', data: { lines: titleLines(chats, projects), lit, live, open } })
  if (banner) items.push({ type: 'banner', key: 'banner', data: banner })
  const order = state?.host.accounts ?? []
  const accounts = Object.entries(state?.claude.limits ?? {})
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    .map(([account, one]) => accountData(account, one, state!, lit, now))
  if (accounts.length > 0) {
    const page = Math.max(0, accounts.findIndex(({ account }) => account === limitsOf))
    items.push({ type: 'limits', key: 'limits', data: { accounts, page, setPage: (next) => showLimitsOf(accounts[next]!.account) } })
  }

  const rows = (group: string, list: Session[]) =>
    list.forEach((session, i) =>
      items.push({ type: 'chat', key: `${group}:${session.name}`, data: chatData(session, projects, { link, plans, savedAt, now, open, glance, first: i === 0, last: i === list.length - 1 }) }),
    )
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
  if (working.length > 0) items.push({ type: 'section', key: 'section:working', data: { title: 'Working' } })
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
  items.push({ type: 'section', key: 'section:computer', data: { title: state?.host.hostname || 'Computer' } })
  items.push({ type: 'tiles', key: 'tiles', data: { connection } })
  items.push({ type: 'meters', key: 'meters', data: { connection } })
  const spend = spendOf(state?.claude.usage, order, range)
  if (spend) {
    items.push({ type: 'section', key: 'section:spend', data: { title: 'Spent' } })
    items.push({ type: 'spend', key: 'spend', data: { spend, range, names: spend.accounts.map(({ id }) => loginName(state!, id)), live: lit, setRange } })
  }
  return items
}

function Tile({ label, pct, detail, note, times, values, tint, dim }: { label: string; pct: number; detail: string; note?: string; times: number[]; values: number[]; tint: string; dim: boolean }) {
  const value = `${Math.round(pct)}%`
  return (
    <Accessible label={[`${label} ${value}`, detail, note].filter(Boolean).join(', ')} role="text" style={{ cornerRadius: radius.card }} layout={{ flex: 1 }}>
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
        {note ? <Text {...type.monoXs} color={dim ? color.dim : color.muted} numberOfLines={3}>{note}</Text> : null}
      </View>
    </Accessible>
  )
}

function Tiles({ connection }: Items['tiles']) {
  const shown = useContext(Shown)
  const stats = useWhileShown(shown, connection.subscribeStats, connection.stats)
  const history = useWhileShown(shown, connection.subscribeStats, connection.history)
  const link = useWhileShown(shown, connection.subscribe, connection.link)
  const dim = !isLit(link)
  const now = useNow(5000, dim && shown)
  if (!stats) {
    const coming = isLit(link) || link === 'connecting'
    return <Notice words={coming ? 'Waiting for the numbers…' : 'No numbers without a connection'} busy={coming} />
  }
  const { cpu, gpu, load } = stats
  const degrees = (temp: number | null) => (temp === null ? null : `${Math.round(temp)}°`)
  return (
    <View layout={{ paddingHorizontal: space.md, gap: space.sm }}>
      {dim && <Text {...type.sub} color={color.dim} layout={{ paddingHorizontal: space.xs }}>{`Last numbers from ${ageText(stats.ts, Math.max(now, stats.ts))} ago`}</Text>}
      <View layout={{ flexDirection: 'row', gap: space.sm }}>
        <Tile
          label="CPU"
          pct={cpu.pct}
          detail={[load[0] === undefined ? null : `load ${load[0].toFixed(1)}`, degrees(cpu.temp)].filter(Boolean).join(' · ')}
          note={SHARED_CHAT.cpuLine(stats.cpuBy)}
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
  const shown = useContext(Shown)
  const stats = useWhileShown(shown, connection.subscribeStats, connection.stats)
  const link = useWhileShown(shown, connection.subscribe, connection.link)
  if (!stats) return <View />
  const { mem, disks, battery } = stats
  const used = mem.total - mem.available
  const pct = mem.total > 0 ? (used / mem.total) * 100 : 0
  return (
    <View layout={{ paddingHorizontal: space.md, paddingTop: space.sm }}>
      <View style={{ ...panel, opacity: isLit(link) ? 1 : DIM }} layout={{ borderWidth: 1, paddingHorizontal: 14, paddingVertical: space.md, gap: 6 }}>
        <Meter label="Memory" value={usedOf(used, mem.total)} pct={pct} tint={levelTint(pct, 75, 90)} />
        {disks?.map(diskMeter)}
        {battery && batteryMeter(battery)}
      </View>
    </View>
  )
}

function Title({ lines, lit, live, open }: Items['title']) {
  return (
    <View layout={{ paddingHorizontal: space.md, gap: space.sm }}>
      <Accessible label="Mission Control" role="header">
        <View layout={{ paddingHorizontal: space.xs }}>
          <Text {...type.title} color={color.text}>Mission Control</Text>
        </View>
      </Accessible>
      <View style={{ opacity: lit ? 1 : DIM }}>
        {lines.length === 0 && <Text {...type.sub} color={color.dim} numberOfLines={1} iosRenderer="core-text" layout={{ paddingHorizontal: space.xs }}>Nothing is running and nothing waits for you</Text>}
        {lines.map((line) => (
          <Accessible key={line.key} label={`${line.words}, ${line.names}`} role="button" ripple={color.ripple} style={{ cornerRadius: radius.card }}>
            <Press onTap={() => open(line.first)} layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: TITLE_LINE, paddingHorizontal: space.xs }}>
              <View layout={{ width: 22, alignItems: 'center' }}>
                <Mark sig={line} size={14} dot={4} still={!live} />
              </View>
              <Text {...type.sub} color={toneTint[line.tone]} numberOfLines={1} iosRenderer="core-text">{line.words}</Text>
              <Text {...type.sub} color={color.dim} numberOfLines={1} iosRenderer="core-text" layout={{ flex: 1 }}>{line.names}</Text>
            </Press>
          </Accessible>
        ))}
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
  title: ({ item }) => <Title {...item.data} />,
  tiles: ({ item }) => <Tiles {...item.data} />,
  meters: ({ item }) => <Meters {...item.data} />,
  section: ({ item }) => <SectionLabel title={item.data.title} />,
  chat: ({ item }) => <ChatRow {...item.data} />,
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
  limits: ({ item }) => <LimitCards {...item.data} />,
}

const same = (before: { data: object }, after: { data: object }) => JSON.stringify(before.data) === JSON.stringify(after.data)

const createSource = () =>
  new ListDataSource<Items>({
    isContentEqualByType: { banner: same, title: same, tiles: same, meters: same, section: same, chat: same, all: same, notice: same, plans: same, plan: same, spend: same, limits: same, signins: same },
  })

export function Overview({ connection, plans, server, onOpen, onGlance, onPlan, onArchived, onSignIn, onAllChats }: {
  connection: Connection
  plans: PlanStore
  server: Server
  onOpen: (name: string) => void
  onGlance: (name: string) => void
  onPlan: (id: string) => void
  onArchived: (title: string, archivedId: string) => void
  onSignIn: (account: string) => void
  onAllChats: () => void
}) {
  const safe = useSafeAreaInsets()
  const shown = useContext(Shown)
  const projects = useWhileShown(shown, connection.subscribe, () => connection.state()?.projects)
  const claude = useWhileShown(shown, connection.subscribe, () => connection.state()?.claude)
  const host = useWhileShown(shown, connection.subscribe, () => connection.state()?.host)
  const settings = useWhileShown(shown, connection.subscribe, () => connection.state()?.settings)
  const sessions = useWhileShown(shown, connection.subscribe, connection.sessions)
  const link = useWhileShown(shown, connection.subscribe, connection.link)
  const savedAt = useWhileShown(shown, connection.subscribe, connection.savedAt)
  const list = useWhileShown(shown, plans.subscribe, plans.list)
  const plansError = useWhileShown(shown, plans.subscribe, () => plans.error())
  const [source] = useState(createSource)
  const [plansOpen, setPlansOpen] = useState(false)
  const [range, setRange] = useState<SpendRange>('week')
  const [limitsOf, showLimitsOf] = useState<string | null>(null)
  const now = useNow(5000, shown)
  const { closes, onScroll, open: openPlan, ...swipes } = useSwipes({
    items: list ?? [],
    shown,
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
        state: connection.state(),
        sessions,
        savedAt,
        plans: list,
        plansError,
        plansOpen,
        togglePlans: () => setPlansOpen(!plansOpen),
        range,
        setRange,
        limitsOf,
        showLimitsOf,
        now,
        open: onOpen,
        glance: onGlance,
        openPlan,
        ...swipes,
        openAll: onAllChats,
        signIn: onSignIn,
        browser: server.url === DEMO_SERVER.url ? undefined : () => openLink(dashboardUrl(server)),
      }),
      closes(),
    )
  }, [projects, claude, host, settings, sessions, link, savedAt, list, plansError, plansOpen, range, limitsOf, now, swipes.swiped, swipes.removals])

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
