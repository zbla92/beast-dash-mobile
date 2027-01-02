import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Accessible, BDChrome } from 'app-bdchrome'
import { useNavigation } from 'nitro-ui-navigation'
import { Text, useSafeAreaInsets, useWindowScene, View } from 'nitro-ui-renderer'
import type { Api } from '../core/api'
import type { Connection, KeyValue, Server } from '../core/contract'
import type { News } from '../core/news'
import type { Updates } from '../core/updates'
import type { Write } from '../core/outbox'
import type { Plans as PlanStore } from '../core/plans'
import { isLit } from './chatChrome'
import { Chats, OFFLINE, useWhileShown } from './Chats'
import { Downloads } from './Downloads'
import { Appear, BottomFade, DemoMark, Float, Icon, IconButton, LiveCapsule, NextCapsule, TopItems } from './kit'
import type { IconName } from './icons'
import { nextWaiting } from './next'
import { Overview } from './Overview'
import { Press } from './rows/parts'
import { textScale, weight } from './rows/tokens'
import { Shown } from './signal'
import { color, radius, space, TOUCH, type } from './theme'

function useFocused() {
  const navigation = useNavigation()
  const subscribe = useCallback((changed: () => void) => {
    const offs = [navigation.addListener('focus', changed), navigation.addListener('blur', changed)]
    return () => offs.forEach((off) => off())
  }, [navigation])
  return useSyncExternalStore(subscribe, navigation.isFocused)
}

const FAB = 56
const TAB_KEY = 'home.tab'
const LARGE_TEXT = 1.2
const NARROW_SCREEN = 380
const UNDO_MS = 8000

const tabs = [
  { key: 'overview', label: 'Mission Control', icon: 'gauge' },
  { key: 'chats', label: 'Chats', icon: 'chat' },
  { key: 'downloads', label: 'Downloads', icon: 'folder' },
] as const

export type HomeTab = (typeof tabs)[number]['key']

function TabItem({ label, icon, selected, count, onPress }: { label: string; icon: IconName; selected: boolean; count: number; onPress: () => void }) {
  return (
    <Accessible label={count > 0 ? `${label}, ${count} waiting` : label} role="button" selected={selected} ripple={color.ripple} style={{ cornerRadius: radius.pill }}>
      <Press
        onTap={onPress}
        style={{ background: selected ? color.panel2 : undefined, cornerRadius: radius.pill }}
        layout={{ width: 64, height: 48, alignItems: 'center', justifyContent: 'center' }}
      >
        <View>
          <Icon name={icon} size={24} color={selected ? color.text : color.dim} />
          {count > 0 && (
            <View style={{ background: color.amber, cornerRadius: radius.pill }} layout={{ position: 'absolute', top: -5, left: 16, minWidth: 16, minHeight: 16, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' }}>
              <Text fontSize={11 / textScale()} fontWeight={weight('bold')} color={color.onAmber} numberOfLines={1} iosRenderer="core-text">{String(count)}</Text>
            </View>
          )}
        </View>
      </Press>
    </Accessible>
  )
}

function UndoBar({ words, id, width, onUndo }: { words: string; id: string; width: number; onUndo: (id: string) => void }) {
  return (
    <Float shape="capsule" layout={{ maxWidth: width, paddingLeft: 14 }}>
      <Accessible label={words} role="text" layout={{ flexShrink: 1 }}>
        <Text {...type.callout} color={color.text} numberOfLines={1} iosRenderer="core-text">{words}</Text>
      </Accessible>
      <Accessible label="Undo" role="button" ripple={color.ripple} style={{ cornerRadius: radius.pill }}>
        <Press onTap={() => onUndo(id)} layout={{ minHeight: TOUCH, paddingHorizontal: 14, justifyContent: 'center' }}>
          <Text {...type.callout} fontWeight={weight('semibold')} color={color.accent} numberOfLines={1} iosRenderer="core-text">Undo</Text>
        </Press>
      </Accessible>
    </Float>
  )
}

export function Home({ connection, plans, kv, news, updates, server, api, write, onOpen, onGlance, onNewChat, onFolder, onFile, onSettings, onNews, onUpdates, onPlan, onSignIn, onBackTo, onLeaveDemo }: {
  connection: Connection
  plans: PlanStore
  kv: KeyValue
  news: News
  updates: Updates
  server: Server
  api: Pick<Api, 'tree'>
  write: Write
  onOpen: (name: string) => void
  onGlance: (name: string) => void
  onNewChat: () => void
  onFolder: (path: string) => void
  onFile: (path: string) => void
  onSettings: () => void
  onNews: () => void
  onUpdates: () => void
  onPlan: (id: string) => void
  onSignIn: (account: string) => void
  onBackTo: (back: (() => void) | undefined) => void
  onLeaveDemo?: () => void
}) {
  const safe = useSafeAreaInsets()
  const large = textScale() > LARGE_TEXT
  const scene = useWindowScene()
  const tight = large || scene.windows[0]!.screen.size.width < NARROW_SCREEN
  const focused = useFocused()
  const projects = useWhileShown(focused, connection.subscribe, () => connection.state()?.projects)
  const sessions = useWhileShown(focused, connection.subscribe, connection.sessions)
  const link = useWhileShown(focused, connection.subscribe, connection.link)
  const savedAt = useWhileShown(focused, connection.subscribe, connection.savedAt)
  const slow = useWhileShown(focused, connection.subscribe, connection.slow)
  const updated = useSyncExternalStore(news.subscribe, news.unread) && !onLeaveDemo
  const update = useSyncExternalStore(updates.subscribe, updates.status).kind
  const [tab, setTab] = useState<HomeTab>(() => tabs.find((one) => one.key === kv.get(TAB_KEY))?.key ?? 'overview')
  const [archived, setArchived] = useState<{ words: string; id: string } | null>(null)
  const [seen, setSeen] = useState<ReadonlySet<HomeTab>>(() => new Set([tab]))

  const show = (next: HomeTab) => {
    kv.set(TAB_KEY, next)
    setSeen((known) => (known.has(next) ? known : new Set([...known, next])))
    setTab(next)
  }

  const undo = (id: string) => {
    setArchived(null)
    void plans.unarchive(id).then((result) => {
      BDChrome.haptic(result.ok ? 'success' : 'warning')
      if (!result.ok) setArchived((now) => now ?? { words: result.error, id })
    })
  }

  useEffect(() => {
    if (!archived) return
    const timer = setTimeout(() => setArchived(null), UNDO_MS)
    return () => clearTimeout(timer)
  }, [archived])

  useEffect(() => {
    onBackTo(tab === 'overview' ? undefined : () => show('overview'))
  }, [tab])

  const waiting = nextWaiting(sessions, projects ?? [])
  const counts: Record<HomeTab, number> = { overview: 0, chats: isLit(link) || link === 'offline' ? waiting.count : 0, downloads: 0 }

  const content: Record<HomeTab, () => ReactNode> = {
    overview: () => (
      <Shown.Provider value={focused && tab === 'overview'}>
        <Overview connection={connection} plans={plans} server={server} onOpen={onOpen} onGlance={onGlance} onPlan={onPlan} onArchived={(title, id) => setArchived({ words: `Archived ${title}`, id })} onSignIn={onSignIn} onAllChats={() => show('chats')} />
      </Shown.Provider>
    ),
    chats: () => (
      <Shown.Provider value={focused && tab === 'chats'}>
        <Chats shown={focused && tab === 'chats'} connection={connection} plans={plans} server={server} write={write} onOpen={onOpen} onGlance={onGlance} />
      </Shown.Provider>
    ),
    downloads: () => <Downloads path="" shown={focused && tab === 'downloads'} connection={connection} api={api} onFolder={onFolder} onFile={onFile} />,
  }

  return (
    <View style={{ background: color.bg }} layout={{ flex: 1 }}>
      {tabs.filter((one) => seen.has(one.key)).map((one) => (
        <View
          key={one.key}
          isUserInteractionEnabled={one.key === tab}
          style={{ opacity: one.key === tab ? 1 : 0 }}
          layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
        >
          {content[one.key]()}
        </View>
      ))}
      <TopItems>
        {onLeaveDemo ? <DemoMark short={tight} onLeave={onLeaveDemo} /> : <LiveCapsule link={link} savedAt={savedAt} slow={slow} short={tight} mark />}
        <View layout={{ flex: 1 }} />
        <View style={{ opacity: link === 'offline' ? OFFLINE : 1 }}>
          <NextCapsule
            count={counts.chats}
            word={tight || slow || onLeaveDemo ? undefined : counts.chats === 1 ? 'needs you' : 'need you'}
            onPress={() => {
              BDChrome.haptic('light')
              if (waiting.name !== null) onOpen(waiting.name)
            }}
          />
        </View>
        <IconButton icon="sliders" label="Settings" onPress={onSettings} />
      </TopItems>
      <BottomFade />
      <View layout={{ position: 'absolute', left: safe.left + space.md, bottom: safe.bottom + space.md, alignItems: 'flex-start', gap: space.sm }}>
        {archived && (
          <Appear key={archived.id}>
            <UndoBar {...archived} width={scene.windows[0]!.screen.size.width - safe.left - safe.right - 2 * space.md} onUndo={undo} />
          </Appear>
        )}
        {(update === 'ready' || update === 'store') && (
          <Accessible label={update === 'ready' ? 'An update is ready' : 'A new version is in the store'} role="button" ripple={color.ripple} style={{ cornerRadius: radius.pill }}>
            <Float shape="capsule" onPress={onUpdates} layout={{ gap: 6, paddingLeft: 14, paddingRight: space.sm }}>
              <Text {...type.callout} fontWeight={weight('semibold')} color={color.text} numberOfLines={1} iosRenderer="core-text">{update === 'ready' ? 'Update ready' : 'Update the app'}</Text>
              <Icon name="chevron-right" size={14} color={color.text} />
            </Float>
          </Accessible>
        )}
        {updated && (
          <View layout={{ flexDirection: 'row', gap: space.sm }}>
            <Accessible label="Beast was updated, see what's new" role="button" ripple={color.ripple} style={{ cornerRadius: radius.pill }}>
              <Float shape="capsule" onPress={onNews} layout={{ gap: 6, paddingLeft: 14, paddingRight: space.sm }}>
                <Text {...type.callout} fontWeight={weight('semibold')} color={color.text} numberOfLines={1} iosRenderer="core-text">{large ? "What's new" : "Updated · See what's new"}</Text>
                <Icon name="chevron-right" size={14} color={color.text} />
              </Float>
            </Accessible>
            <IconButton icon="x" label="Hide what's new" onPress={news.read} />
          </View>
        )}
        <Float shape="dock" layout={{ padding: space.xs, gap: 2 }}>
          {tabs.map((one) => (
            <TabItem
              key={one.key}
              label={one.label}
              icon={one.icon}
              selected={one.key === tab}
              count={counts[one.key]}
              onPress={() => {
                BDChrome.haptic('light')
                show(one.key)
              }}
            />
          ))}
        </Float>
      </View>
      <View layout={{ position: 'absolute', right: safe.right + space.md, bottom: safe.bottom + space.md }}>
        <Accessible label="New chat" role="button" ripple={color.ripple} style={{ cornerRadius: radius.sheet }}>
          <Float shape="dock" onPress={onNewChat} layout={{ width: FAB, height: FAB }}>
            <Icon name="plus" size={24} color={color.accent} />
          </Float>
        </Accessible>
      </View>
    </View>
  )
}
