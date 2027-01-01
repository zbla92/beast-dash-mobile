import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { Accessible, BDChrome } from 'app-bdchrome'
import { Platform } from 'nitro-ui-core'
import { Text, useKeyboardInset, useSafeAreaInsets, useViewSize, useWindowScene, View, type ListRenderers, type TextInputRef, type ViewRef } from 'nitro-ui-renderer'
import type { Api } from '../core/api'
import type { Asks } from '../core/ask'
import type { Attachments } from '../core/attachments'
import type { Chat, ChatState, Connection, OutboxItem, Ports, Row, RowData, SendMode, Server } from '../core/contract'
import type { Dictation } from '../core/dictation'
import { isCodex } from '../core/model'
import { lastAnswer } from '../core/newchat'
import type { Outbox } from '../core/outbox'
import { rowsOf } from '../core/rows'
import { quoteInto, type Sides, type SideState } from '../core/side'
import type { Pickers } from './Attachments'
import { ChatList } from './ChatList'
import { ChatLive, chromeOf, ComposerHeight, createHeight, windowBottom } from './chatChrome'
import { markSeen, Middle, ToEnd, useOpened, useRowRenderers, useRows } from './ChatScreen'
import { Chip, Composer } from './Composer'
import type { IconName } from './icons'
import { Appear, Icon, IconButton, LinkState, PillButton, useCopied } from './kit'
import type { RowActions } from './rows/actions'
import { Press } from './rows/parts'
import { Bubble } from './rows/Turns'
import { weight } from './rows/tokens'
import { color, radius, space, TOUCH, type } from './theme'

const EMPTY = 'Ask a quick question. It runs in a copy of this chat.'
const GONE = 'This side chat is gone. Your next question starts a new one.'
const LIVE_SLACK = 3000
const LOWEST_DETENT = 0.6
const STILL_FRAMES = 30
const STILL_MS = 250
const android = Platform.OS === 'android'

const homes = new WeakMap<Outbox, Map<string, string>>()

// Android lays a sheet out past the bottom of the screen below its highest detent, and reports no keyboard or fresh safe area inside it.
function useSheetBottom() {
  const safe = useSafeAreaInsets()
  const keyboard = useKeyboardInset()
  const scene = useWindowScene()
  const [view, setView] = useState<ViewRef | null>(null)
  const [covered, setCovered] = useState(0)
  useEffect(() => {
    if (!android || !view) return
    const screen = scene.windows[0]!.screen.size.height
    let frame = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let last = -1
    let still = 0
    const measure = () => {
      const { y, height } = view.getFrameInWindow()
      const next = Math.round(Math.max(0, Math.min(screen * (1 - LOWEST_DETENT), y + height - screen) + windowBottom()))
      still = next === last ? still + 1 : 0
      last = next
      setCovered(next)
      if (still < STILL_FRAMES) frame = requestAnimationFrame(measure)
      else timer = setTimeout(measure, STILL_MS)
    }
    measure()
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [scene, view])
  return { ref: setView, bottom: android ? covered : safe.bottom + keyboard }
}

function answersOf(state: ChatState): Map<string, string> {
  const found = new Map<string, string>()
  const running = state.working ? state.turns.at(-1) : undefined
  for (const turn of state.turns) {
    if (turn === running || turn.role !== 'assistant') continue
    if (state.live && (turn.ts ?? 0) >= state.live.startedAt - LIVE_SLACK) continue
    const text = lastAnswer([turn])
    if (text) found.set(rowsOf({ ...state, turns: [turn], live: null, asks: [], outbox: [], queued: [] }).findLast((row) => !row.under && row.kind !== 'end')!.key, text)
  }
  return found
}

function Quiet({ icon, title, onPress }: { icon: IconName; title: string; onPress: () => void }) {
  return (
    <Accessible label={title} role="button" ripple={color.ripple} style={{ cornerRadius: radius.lg }}>
      <Press onTap={onPress} layout={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.sm }}>
        <Icon name={icon} size={14} color={color.muted} />
        <Text {...type.caption} fontWeight={weight('semibold')} color={color.muted} numberOfLines={1} iosRenderer="core-text">{title}</Text>
      </Press>
    </Accessible>
  )
}

function AnswerActions({ text, onPut, copy }: { text: string; onPut: (text: string) => void; copy: (text: string) => void }) {
  const [copied, setCopied] = useCopied()
  return (
    <View layout={{ flexDirection: 'row', gap: space.sm, paddingHorizontal: space.sm }}>
      <Quiet icon="arrow-up" title="Put into chat" onPress={() => onPut(text)} />
      <Quiet
        icon={copied ? 'check' : 'copy'}
        title={copied ? 'Copied' : 'Copy'}
        onPress={() => {
          copy(text)
          BDChrome.haptic('light')
          setCopied(true)
        }}
      />
    </View>
  )
}

type Answered = { answer?: string }

function Talk({ name, parent, chat, api, ports, server, connection, outbox, asks, copy, demo, following, onFollowingChange, onNotice, onPut, onTap, topInset, under }: {
  name: string
  parent: string
  chat: Chat
  api: Api
  ports: Ports
  server: Server
  connection: Connection
  outbox: Outbox
  asks: Asks
  copy: (text: string) => void
  demo: boolean
  following: boolean
  onFollowingChange: (following: boolean) => void
  onNotice: (words: string | null) => void
  onPut: (text: string) => void
  onTap: () => void
  topInset: number
  under: number
}) {
  const safe = useSafeAreaInsets()
  const state = useSyncExternalStore(chat.subscribe, chat.state)
  const latest = useRows(chat)
  const dash = useSyncExternalStore(connection.subscribe, connection.state)
  const session = useSyncExternalStore(connection.subscribe, connection.sessions).find((one) => one.name === parent)
  const codex = !!session && isCodex(dash, session)
  const live = useMemo(() => ({ codex, connected: state.link === 'live' }), [codex, state.link])
  const base = useRowRenderers({ name, page: demo ? null : parent, ports, server, connection, chat, api, outbox, asks, copy, onNotice })
  useOpened(chat)
  useEffect(() => markSeen(chat), [chat, state])

  const rows = useMemo(() => {
    const answers = answersOf(state)
    return latest.map((row) => {
      const answer = answers.get(row.key)
      return answer === undefined ? row : ({ ...row, hash: `${row.hash}+${answer.length}`, data: { ...row.data, answer } } as unknown as Row)
    })
  }, [latest, state])

  const renderers = useMemo(() => Object.fromEntries(Object.entries(base).map(([kind, render]) => {
    const plain = render as NonNullable<ListRenderers<RowData>['para']>
    const withActions: typeof plain = (info) => {
      const { answer } = info.item.data as Answered
      if (answer === undefined) return plain(info)
      return (
        <View key={info.item.key}>
          {plain(info)}
          <AnswerActions key={info.item.key} text={answer} onPut={onPut} copy={copy} />
        </View>
      )
    }
    return [kind, withActions]
  })) as unknown as ListRenderers<RowData>, [base, copy, onPut])

  const { middle, toEnd } = chromeOf({ state, rows: rows.length, following, demo, waiting: 0 })

  return (
    <>
      <View layout={{ position: 'absolute', top: 0, right: 0, bottom: -under, left: 0, paddingLeft: safe.left, paddingRight: safe.right }}>
        <ChatLive.Provider value={live}>
          <ChatList
            rows={rows}
            renderers={renderers}
            onNearTop={() => void chat.older()}
            following={following}
            onFollowingChange={onFollowingChange}
            onTap={onTap}
            topInset={topInset}
          />
        </ChatLive.Provider>
      </View>
      <Middle show={middle} error={state.error} onRetry={connection.retry} empty={EMPTY} />
      {toEnd && <ToEnd working={state.working} onPress={() => onFollowingChange(true)} />}
    </>
  )
}

function Waiting({ side, copy, topInset, composer }: { side: SideState; copy: (text: string) => void; topInset: number; composer: number }) {
  if (side.phase === 'opening') {
    const actions = { copy } as RowActions
    return (
      <View layout={{ paddingTop: topInset, paddingHorizontal: space.lg, gap: space.md }}>
        {side.asked !== null && <Bubble id="side-asked" text={side.asked} actions={actions} />}
        <View layout={{ alignItems: 'flex-start' }}>
          <Chip words="Starting a copy of this chat…" tall busy />
        </View>
      </View>
    )
  }
  return (
    <View layout={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: topInset, paddingBottom: composer, paddingHorizontal: space.xxl }}>
      <Appear key={side.phase}>
        <Text {...type.body} color={color.dim} textAlign="center">{side.phase === 'gone' ? GONE : EMPTY}</Text>
      </Appear>
    </View>
  )
}

function Head({ exists, working, connection, onDiscard, onClose }: {
  exists: boolean
  working: boolean
  connection: Connection
  onDiscard: () => void
  onClose: () => void
}) {
  const [asking, setAsking] = useState(false)
  const link = useSyncExternalStore(connection.subscribe, connection.link)
  const savedAt = useSyncExternalStore(connection.subscribe, connection.savedAt)

  useEffect(() => {
    if (!exists) setAsking(false)
  }, [exists])

  return (
    <View layout={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingTop: android ? 0 : space.lg, paddingHorizontal: space.md, paddingBottom: space.sm }}>
      <View layout={{ height: TOUCH, justifyContent: 'center', paddingLeft: space.xs }}>
        <Icon name="side-chat" size={20} color={color.muted} />
      </View>
      <View layout={{ flex: 1, minHeight: TOUCH, justifyContent: 'center', gap: 2 }}>
        <Accessible label={asking ? 'Discard this side chat?' : 'Side chat'} role="header">
          <Text {...type.headline} color={color.text} numberOfLines={1} iosRenderer="core-text">{asking ? 'Discard it?' : 'Side chat'}</Text>
        </Accessible>
        <Text {...type.caption} color={color.muted}>A copy of this chat. Nothing is written back.</Text>
        {link !== 'live' && <LinkState link={link} savedAt={savedAt} />}
        {link === 'live' && working && (
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ background: color.cyan, cornerRadius: radius.pill }} layout={{ width: 6, height: 6 }} />
            <Text {...type.caption} color={color.cyan}>Main chat is working</Text>
          </View>
        )}
      </View>
      {asking ? (
        <>
          <PillButton title="Keep" kind="secondary" size={44} onPress={() => setAsking(false)} />
          <PillButton title="Discard" kind="danger" size={44} onPress={onDiscard} />
        </>
      ) : (
        <>
          {exists && <PillButton title="Discard" kind="ghost" size={44} onPress={() => setAsking(true)} />}
          <IconButton icon="x" label="Close side chat" onPress={onClose} />
        </>
      )}
    </View>
  )
}

export function SideChat({ parent, ports, server, connection, sides, chatOf, outbox, asks, attachments, dictation, media, copy, demo, onClose, inputRef }: {
  parent: string
  ports: Ports
  server: Server
  connection: Connection
  sides: Sides
  chatOf: (name: string) => { chat: Chat; api: Api }
  outbox: Outbox
  asks: Asks
  attachments: Attachments
  dictation: Dictation
  media: Pickers
  copy: (text: string) => void
  demo: boolean
  onClose: () => void
  inputRef?: RefObject<TextInputRef | null>
}) {
  const safe = useSafeAreaInsets()
  const sheet = useSheetBottom()
  const head = useViewSize()
  const side = useSyncExternalStore(sides.subscribe, () => sides.of(parent))
  const sessions = useSyncExternalStore(connection.subscribe, connection.sessions)
  const [height] = useState(createHeight)
  const own = useRef<TextInputRef>(null)
  const input = inputRef ?? own
  // Keyboard.dismiss() does not reach the window of a sheet on Android.
  const hideKeyboard = useCallback(() => void input.current?.blur(), [input])
  const composer = useSyncExternalStore(height.subscribe, height.get)
  const [following, setFollowing] = useState(true)
  const [notice, setNotice] = useState<string | null>(null)
  const room = side.phase === 'open' && side.name !== null ? { name: side.name, ...chatOf(side.name) } : null
  const chat = room?.chat ?? null
  const subscribe = useMemo(() => (fn: () => void) => chat?.subscribe(fn) ?? (() => {}), [chat])
  const working = useSyncExternalStore(subscribe, () => chat?.state().working ?? false)
  const blank = `side:${parent}`
  const key = room?.name ?? blank
  const topInset = head.size?.height ?? TOUCH * 2

  useEffect(() => {
    const known = homes.get(outbox) ?? new Map<string, string>()
    homes.set(outbox, known)
    const last = known.get(parent) ?? blank
    known.set(parent, key)
    for (const from of [last, blank]) {
      const draft = outbox.draft(from)
      if (from === key || !draft) continue
      outbox.setDraft(key, [outbox.draft(key).trimEnd(), draft].filter(Boolean).join('\n\n'))
      outbox.setDraft(from, '')
    }
  }, [blank, key, outbox, parent])

  const talk = useMemo(() => ({
    async send(text: string, mode: SendMode): Promise<OutboxItem> {
      if (chat) return chat.send(text, mode)
      outbox.setDraft(blank, '')
      void sides.ask(parent, text)
      return { id: '', session: blank, text, mode, state: 'sent', at: 0, error: null }
    },
    stop: async () => chat?.stop(),
  }), [blank, chat, outbox, parent, sides])

  const put = useMemo(() => (text: string) => {
    quoteInto(outbox, parent, text)
    BDChrome.haptic('light')
    onClose()
  }, [outbox, parent])

  return (
    <ComposerHeight.Provider value={height}>
      <View ref={sheet.ref} style={{ background: color.bg2 }} layout={{ flex: 1, paddingBottom: sheet.bottom }}>
        <View layout={{ flex: 1 }}>
          {room ? (
            <Talk
              key={`${room.name} ${side.at}`}
              name={room.name}
              parent={parent}
              chat={room.chat}
              api={room.api}
              ports={ports}
              server={server}
              connection={connection}
              outbox={outbox}
              asks={asks}
              copy={copy}
              demo={demo}
              following={following}
              onFollowingChange={setFollowing}
              onNotice={setNotice}
              onPut={put}
              onTap={hideKeyboard}
              topInset={topInset}
              under={safe.bottom}
            />
          ) : (
            <Waiting side={side} copy={copy} topInset={topInset} composer={composer} />
          )}
          <View ref={head.ref} style={{ background: color.bg2 }} layout={{ position: 'absolute', top: 0, right: 0, left: 0, paddingLeft: safe.left, paddingRight: safe.right }}>
            <Head
              exists={side.phase === 'open' || side.phase === 'opening'}
              working={sessions.find((one) => one.name === parent)?.claude?.state === 'working'}
              connection={connection}
              onDiscard={() => void sides.discard(parent)}
              onClose={onClose}
            />
          </View>
          <View layout={{ position: 'absolute', right: 0, bottom: 0, left: 0 }}>
            <Composer
              session={key}
              chat={talk}
              outbox={outbox}
              attachments={attachments}
              dictation={dictation}
              media={media}
              working={working}
              demo={demo}
              inputRef={input}
              placeholder="Ask a side question…"
              problem={side.error ?? notice}
              onSend={() => {
                setNotice(null)
                setFollowing(true)
              }}
            />
          </View>
        </View>
      </View>
    </ComposerHeight.Provider>
  )
}
