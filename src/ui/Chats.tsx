import { useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Accessible, Spinner } from 'app-bdchrome'
import { RichText } from 'app-bdtext'
import { List, ListDataSource, TapGestureRecognizer, Text, useSafeAreaInsets, useWindowScene, View, type ListItem, type ListRenderers } from 'nitro-ui-renderer'
import { commandOf } from '../core/ask'
import type { ClaudeInfo, Connection, Link, PendingRequest, PlanSummary, Project, Server, Session } from '../core/contract'
import { DEMO_SERVER } from '../core/demo'
import { dashboardUrl, killChat } from '../core/newchat'
import { iconOf } from '../core/icons'
import type { Write } from '../core/outbox'
import { planOf, type Plans as PlanStore } from '../core/plans'
import SHARED_CHAT from '../core/shared-chat.cjs'
import { isBlocked, isLit, linkWords } from './chatChrome'
import { Avatar, Banner, SectionLabel, Tag, TITLE_INSET, useNow, useRowFill } from './kit'
import { Ring } from './Meter'
import { isWorking, keyed, listOrder, signalFor, toneTint, type Signal } from './next'
import { openLink } from './rows/actions'
import { accountTint, techGlyph, textScale, weight } from './rows/tokens'
import { CpuChip, Mark } from './signal'
import { cornersOf, Outline, swipeData, SwipeRow, useSwipes, withLeaving, type Removals, type SwipeActions, type SwipeData } from './Swipe'
import { color, radius, space, type } from './theme'

export { listOrder, stateOf } from './next'

const NEW_CHAT = /^claude-chat-\d{6}-\d{4}/
const NAME_LENGTH = 18
const NOTICE = /^\s*(?:<task-notification>|\[Cross-session idle notice\])/
const PREVIEW_LENGTH = 160
const BOTTOM_INSET = 150
const RING = 22
const TAG_HEIGHT = 22
const NARROW_ROW = 340
export const OFFLINE = 0.55
const FADED = 0.5
const AWAKE = ['you', 'failed', 'limit']

const nameOf = (session: Session) => session.name

export function ageText(since: number | null | undefined, now: number): string {
  if (!since) return ''
  const seconds = Math.max(0, Math.floor((now - since) / 1000))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`
  return `${Math.floor(seconds / 86400)}d`
}

export function chatName(session: Session, projects: Project[]): { title: string; where: string } {
  const claude = session.claude
  const project = projects.find((p) => p.id === session.project)?.name ?? session.cwd?.split('/').pop() ?? session.name
  if (NEW_CHAT.test(session.name)) return { title: claude?.label || claude?.title || claude?.firstPrompt || 'New chat', where: '' }
  const title = claude?.title?.toLowerCase().startsWith(project.toLowerCase())
    ? claude.title.slice(project.length).replace(/^[\s:·—–-]+/, '')
    : claude?.title
  const own = claude?.label || title
  return own ? { title: own, where: project } : { title: project, where: '' }
}

export type ChatData = {
  title: string
  where: string
  word: string
  tint: string
  tone: Signal['tone']
  shape: Signal['shape']
  fill: boolean
  tag: boolean
  bold: boolean
  faded: boolean
  duration: string
  chip: string
  chipShort: string
  chipHot: boolean
  spoken: string
  preview: string
  age: string
  glyph: string
  org: string
  icon: string
  owner: string | null
  project: Project | null
  live: boolean
  lit: boolean
  planPct: number | null
  planTint: string
  planWords: string
  first: boolean
  last: boolean
  open: () => void
  glance: () => void
}
type Items = {
  banner: { words: string; retry: () => void; browser?: () => void }
  title: Record<string, never>
  empty: { loaded: boolean }
  org: { name: string; you: number; fresh: number; working: number; lit: boolean }
  chat: ChatData & SwipeData & { working: boolean }
}

const askText = (ask: PendingRequest) => {
  const question = ask.questions?.[0]?.question
  if (question) return question
  if (ask.tool === 'ExitPlanMode') return String(ask.input?.plan ?? '').replace(/^[#\s]+/, '').split('\n')[0]
  return ask.tool && ask.input ? `${ask.tool}: ${commandOf(ask.tool, ask.input)}` : ask.what
}

const promptText = (prompt: string) => {
  const command = /<command-name>([^<]*)/.exec(prompt)?.[1]
  if (command) return `${command} ${/<command-args>([^<]*)/.exec(prompt)?.[1] ?? ''}`.trim()
  return prompt.replace(/<\/?pasted_content[^>]*(?:>|$)/g, '').trim()
}

const plainText = (markdown: string) =>
  markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)?/g, '$1')
    .replace(/(^|\n|[.:!?]\s)(?:\s*(?:>|[-*+]|\d+\.)(?=\s))+/g, '$1')
    .replace(/(^|\s)#{1,6}(?=\s)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\|/g, ' ')
    .replace(/(^|\s):?-{3,}:?(?=\s|$)/g, '$1')
    .trim()

const askedText = (prompt: string) => {
  const text = NOTICE.test(prompt) ? '' : promptText(prompt)
  return text && `You: ${text}`
}

const previewOf = (claude: ClaudeInfo, { id, detail }: Signal) =>
  ((id === 'you' && claude.ask && askText(claude.ask)) || (id === 'working' || id === 'quiet' ? (NOTICE.test(detail) ? '' : promptText(detail)) : plainText(detail)))
    .slice(0, PREVIEW_LENGTH)
    .replace(/\s+/g, ' ')

export function chatData(session: Session, projects: Project[], { link, plans, savedAt, now, open, glance, first, last }: {
  link: Link
  plans: PlanSummary[] | null
  savedAt: number | null
  now: number
  open: (name: string) => void
  glance: (name: string) => void
  first: boolean
  last: boolean
}): ChatData {
  const live = link === 'live'
  const claude = session.claude!
  const project = projects.find((p) => p.id === session.project) ?? null
  const plan = planOf(plans, session.name)
  const sig = signalFor(claude)
  const at = live ? now : savedAt ?? now
  const name = chatName(session, projects)
  const planWords = plan ? `plan, ${plan.done} of ${plan.total} tasks done${plan.waiting.length ? ', a question waits' : ''}` : ''
  return {
    ...name,
    word: sig.long,
    tint: toneTint[sig.tone],
    tone: sig.tone,
    shape: sig.shape,
    fill: sig.fill,
    tag: sig.tag,
    bold: sig.bold,
    faded: sig.dim && !AWAKE.includes(sig.id),
    duration: sig.going && sig.since ? SHARED_CHAT.spanText(at - sig.since) : '',
    chip: SHARED_CHAT.loadText(session.load),
    chipShort: SHARED_CHAT.loadText(session.load, true),
    chipHot: !!session.load?.hot,
    spoken: [name.title, SHARED_CHAT.signalTitle(sig, at, session.load), name.where, planWords].filter(Boolean).join(', '),
    preview: previewOf(claude, sig),
    age: sig.going ? '' : ageText(sig.since, at),
    glyph: techGlyph(project),
    org: project?.org ?? '',
    icon: iconOf(project) ?? '',
    owner: claude.account ? accountTint(claude.account) : null,
    project,
    live,
    lit: isLit(link),
    planPct: plan?.pct ?? null,
    planTint: plan?.waiting.length ? color.amber : plan?.complete ? color.green : color.accent,
    planWords,
    first,
    last,
    open: () => open(session.name),
    glance: () => glance(session.name),
  }
}

const orgCounts = (sessions: Session[]) => {
  const { you, fresh } = SHARED_CHAT.rollupOf(sessions.map((session) => keyed(session.claude!)))
  return { you, fresh, working: sessions.filter((session) => signalFor(session.claude!).id === 'working').length }
}

export function chatItems({ sessions, projects, plans, loaded, link, savedAt, now, swiped, removals, open, glance, grab, swipe, remove, retry, browser }: {
  sessions: Session[]
  projects: Project[]
  plans: PlanSummary[] | null
  loaded: boolean
  link: Link
  savedAt: number | null
  now: number
  swiped: string | null
  removals: Removals<Session>
  open: (name: string) => void
  glance: (name: string) => void
  retry: () => void
  browser?: () => void
} & SwipeActions): ListItem<Items>[] {
  const chats = listOrder(withLeaving(sessions, removals, nameOf), projects).map((session) => ({ session, org: projects.find((p) => p.id === session.project)?.org ?? '' }))
  const items: ListItem<Items>[] = []
  const banner = bannerOf(link, retry, browser, savedAt)
  items.push({ type: 'title', key: 'title', data: {} })
  if (banner) items.push({ type: 'banner', key: 'banner', data: banner })
  if (chats.length === 0) items.push({ type: 'empty', key: 'empty', data: { loaded } })
  chats.forEach(({ session, org }, i) => {
    const first = chats[i - 1]?.org !== org
    if (first) items.push({ type: 'org', key: `org:${org}`, data: { name: org || 'Other', ...orgCounts(chats.filter((chat) => chat.org === org).map((chat) => chat.session)), lit: isLit(link) } })
    items.push({
      type: 'chat',
      key: session.name,
      data: {
        ...chatData(session, projects, { link, plans, savedAt, now, open, glance, first, last: chats[i + 1]?.org !== org }),
        working: isWorking(session),
        ...swipeData(session.name, { swiped, removals, leaving: !sessions.includes(session), grab, swipe, remove }),
      },
    })
  })
  return items
}

export function bannerOf(link: Link, retry: () => void, browser?: () => void, savedAt?: number | null): { words: string; retry: () => void; browser?: () => void } | null {
  if (link === 'offline' && savedAt) return { words: `Offline · showing ${new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`, retry }
  return isBlocked(link) ? { words: linkWords[link], retry, browser: link === 'unpaired' ? undefined : browser } : null
}

export function sameItem(before: { data: object }, after: { data: object }): boolean {
  const next = after.data as Record<string, unknown>
  return Object.entries(before.data).every(([key, value]) => typeof value === 'function' || (typeof value === 'object' && value !== null) || next[key] === value)
}

function StatusButton({ title, shape, tone, fill, duration, lit, live, glance }: Pick<ChatData, 'title' | 'shape' | 'tone' | 'fill' | 'duration' | 'lit' | 'live' | 'glance'>) {
  const tap = useMemo(() => new TapGestureRecognizer(), [])
  const press = useRowFill()
  tap.onTap = () => glance()
  return (
    <Accessible label={`Status of ${title}`} role="button" ripple={color.ripple}>
      <View
        gestureRecognizers={[tap, ...press.holds]}
        style={{ background: press.fill }}
        layout={{ paddingLeft: space.md, paddingRight: 14, flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 4 }}
      >
        <Mark sig={{ shape, tone, fill }} size={18} dot={5} still={!live} />
        {duration ? <Text {...type.monoSm} color={lit ? color.muted : color.dim} numberOfLines={1} iosRenderer="core-text">{duration}</Text> : null}
      </View>
    </Accessible>
  )
}

export function ChatRow({ title, where, word, tint, tone, shape, fill, tag, bold, faded, duration, chip, chipShort, chipHot, spoken, preview, age, owner, project, live, lit, planPct, planTint, first, last, error, bare, open, glance }: ChatData & { error?: string; bare?: boolean }) {
  const tap = useMemo(() => new TapGestureRecognizer(), [])
  const row = useRowFill()
  const narrow = useWindowScene().windows[0]!.screen.size.width <= NARROW_ROW
  tap.onTap = () => open()
  const status = shape !== 'none'
  const corners = bare ? {} : cornersOf(first, last)
  const name = where.length > NAME_LENGTH ? `${where.slice(0, NAME_LENGTH - 1)}…` : where
  const second = error ? [<Text key="error" {...type.sub} color={color.red} numberOfLines={1} iosRenderer="core-text" layout={{ flexGrow: 1, flexShrink: 1 }}>{error}</Text>] : [
    !word ? null : tag ? <Tag key="word" word={word} color={tint} /> : <Text key="word" {...type.sub} fontWeight={weight('semibold')} color={tint} numberOfLines={1} iosRenderer="core-text">{word}</Text>,
    name ? <RichText key="where" runs={[{ text: name, code: true }]} size={type.monoSm.fontSize} lineHeight={type.sub.lineHeight} color={lit ? owner ?? color.muted : color.dim} isUserInteractionEnabled={false} /> : null,
    preview ? <Text key="preview" {...type.sub} color={color.dim} numberOfLines={1} iosRenderer="core-text" layout={{ flexGrow: 1, flexShrink: 1 }}>{preview}</Text> : null,
  ].filter((part) => part !== null)
  const line = type.sub.lineHeight * textScale()
  return (
    <View layout={{ paddingHorizontal: bare ? 0 : space.md }}>
      <Accessible label={spoken} role="button" ripple={color.ripple} style={corners}>
        <View
          gestureRecognizers={[tap, ...row.holds]}
          style={{ background: row.fill ?? color.surface, ...corners }}
          layout={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingLeft: 14, paddingRight: status ? 0 : 14, overflow: 'hidden' }}
        >
          {!bare && <Outline first={first} last={last} />}
          <View style={{ opacity: lit ? (faded ? FADED : 1) : OFFLINE }}>
            <Avatar project={project} size={36} live={lit} />
          </View>
          <View style={{ opacity: lit ? (faded ? FADED : 1) : OFFLINE }} layout={{ flex: 1, alignSelf: 'stretch', justifyContent: 'center', gap: 2, paddingVertical: space.sm }}>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: type.body.lineHeight }}>
              <Text {...type.body} fontWeight={weight(bold ? 'bold' : 'regular')} color={lit ? color.text : color.muted} numberOfLines={1} iosRenderer="core-text" layout={{ flex: 1 }}>{title}</Text>
              {chip ? <CpuChip text={narrow ? chipShort : chip} hot={chipHot} /> : null}
              {age ? <RichText runs={[{ text: age, code: true }]} size={type.monoSm.fontSize} lineHeight={type.monoSm.lineHeight} color={color.dim} isUserInteractionEnabled={false} /> : null}
            </View>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View layout={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5, height: Math.max(line, tag ? TAG_HEIGHT : 0, planPct === null ? 0 : RING), overflow: 'hidden' }}>
                {second.flatMap((part, i) => (i > (word && !error ? 1 : 0) ? [<Text key={`dot${i}`} {...type.sub} color={color.dim} numberOfLines={1} iosRenderer="core-text">·</Text>, part] : [part]))}
              </View>
              {planPct !== null && <Ring pct={planPct} size={RING} tint={lit ? planTint : color.dim} />}
            </View>
          </View>
          {status && <View style={{ opacity: lit ? (faded ? FADED : 1) : OFFLINE }} layout={{ alignSelf: 'stretch', flexDirection: 'row', marginLeft: -space.md }}>
            <StatusButton title={title} shape={shape} tone={tone} fill={fill} duration={duration} lit={lit} live={live} glance={glance} />
          </View>}
          {!last && <View style={{ background: color.line }} layout={{ position: 'absolute', left: 62, right: 0, bottom: 0, height: 1 }} />}
        </View>
      </Accessible>
    </View>
  )
}

const ORG_COUNTS = [
  { key: 'you', sig: { shape: 'bang', fill: true, tone: 'perm' }, words: (n: number) => `${n} ${n === 1 ? 'needs' : 'need'} you` },
  { key: 'fresh', sig: { shape: 'check', fill: true, tone: 'done' }, words: (n: number) => `${n} done` },
  { key: 'working', sig: { shape: 'dots', fill: true, tone: 'work' }, words: (n: number) => `${n} working` },
] as const

function OrgLabel({ name, lit, ...counts }: Items['org']) {
  const shown = ORG_COUNTS.filter(({ key }) => counts[key] > 0)
  return (
    <SectionLabel title={name} spoken={[name, ...shown.map(({ key, words }) => words(counts[key]))].join(', ')}>
      <View style={{ opacity: lit ? 1 : OFFLINE }} layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        {shown.map(({ key, sig }) => (
          <View key={key} layout={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Mark sig={sig} size={12} dot={3} still />
            <Text {...type.monoSm} color={color.muted} numberOfLines={1} iosRenderer="core-text">{String(counts[key])}</Text>
          </View>
        ))}
      </View>
    </SectionLabel>
  )
}

const renderers: ListRenderers<Items> = {
  banner: ({ item }) => <Banner words={item.data.words} onRetry={item.data.retry} onBrowser={item.data.browser} />,
  title: () => (
    <Accessible label="Chats" role="header">
      <View layout={{ paddingHorizontal: space.lg }}>
        <Text {...type.display} color={color.text}>Chats</Text>
      </View>
    </Accessible>
  ),
  empty: ({ item }) => (
    <View layout={{ paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.xs }}>
      {item.data.loaded ? (
        <>
          <Text {...type.headline} color={color.text}>No chats yet</Text>
          <Text {...type.body} color={color.dim}>Start one with New chat.</Text>
        </>
      ) : (
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Spinner color={color.dim} size={20} lineWidth={2} animating />
          <Text {...type.body} color={color.dim} layout={{ flexShrink: 1 }}>Waiting for the server…</Text>
        </View>
      )}
    </View>
  ),
  org: ({ item }) => <OrgLabel {...item.data} />,
  chat: ({ item }) => (
    <SwipeRow {...item.data} action="Kill" question={item.data.working ? 'Stop it?' : undefined} icon="power" tint={color.red}>
      <ChatRow {...item.data} bare />
    </SwipeRow>
  ),
}

const createSource = () =>
  new ListDataSource<Items>({
    isContentEqualByType: { banner: sameItem, title: sameItem, empty: sameItem, org: sameItem, chat: sameItem },
  })

export function useWhileShown<T>(shown: boolean, subscribe: (fn: () => void) => () => void, read: () => T): T {
  const gated = useCallback((fn: () => void) => (shown ? subscribe(fn) : () => {}), [shown, subscribe])
  return useSyncExternalStore(gated, read)
}

export function Chats({ shown, connection, plans, server, write, onOpen, onGlance }: { shown: boolean; connection: Connection; plans: PlanStore; server: Server; write: Write; onOpen: (name: string) => void; onGlance: (name: string) => void }) {
  const safe = useSafeAreaInsets()
  const projects = useWhileShown(shown, connection.subscribe, () => connection.state()?.projects)
  const loaded = useWhileShown(shown, connection.subscribe, () => connection.state() !== null)
  const sessions = useWhileShown(shown, connection.subscribe, connection.sessions)
  const planList = useWhileShown(shown, plans.subscribe, plans.list)
  const link = useWhileShown(shown, connection.subscribe, connection.link)
  const savedAt = useWhileShown(shown, connection.subscribe, connection.savedAt)
  const [source] = useState(createSource)
  const now = useNow(5000, shown)
  const { closes, onScroll, ...swipes } = useSwipes({ items: sessions, shown, idOf: nameOf, onOpen, onRemove: ({ name }) => killChat(write, link, name) })

  useLayoutEffect(() => {
    source.replaceData(
      chatItems({
        sessions,
        projects: projects ?? [],
        plans: planList,
        loaded,
        link,
        savedAt,
        now,
        ...swipes,
        glance: onGlance,
        retry: connection.retry,
        browser: server.url === DEMO_SERVER.url ? undefined : () => openLink(dashboardUrl(server)),
      }),
      closes(),
    )
  }, [sessions, projects, planList, loaded, link, savedAt, now, swipes.swiped, swipes.removals])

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

