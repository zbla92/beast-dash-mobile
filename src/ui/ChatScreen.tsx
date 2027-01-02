import { useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Accessible, BDChrome, Spinner } from 'app-bdchrome'
import { Keyboard, Text, useKeyboardInset, useSafeAreaInsets, View } from 'nitro-ui-renderer'
import type { Api } from '../core/api'
import type { Asks } from '../core/ask'
import type { Attachments } from '../core/attachments'
import type { Chat, Connection, Ports, Server } from '../core/contract'
import { DEMO_SERVER } from '../core/demo'
import type { Dictation } from '../core/dictation'
import { createFinds, type Finds } from '../core/find'
import { isCodex, runsOn } from '../core/model'
import { dashboardUrl, loginName } from '../core/newchat'
import type { Outbox, WriteResult } from '../core/outbox'
import { pictureLoader } from '../core/pictures'
import { planOf, planRunOf, type Plans } from '../core/plans'
import { picturesOf, removedRowsOf, rowsOf } from '../core/rows'
import type { Sides } from '../core/side'
import SHARED_CHAT from '../core/shared-chat.cjs'
import { signInCard, type SignIns } from '../core/signin'
import type { Pickers } from './Attachments'
import { ChatLive, type Chrome, chromeOf, ComposerHeight, setWindowBottom, shownLink } from './chatChrome'
import { ChatList } from './ChatList'
import { chatName } from './Chats'
import { FindBar, useFind } from './Find'
import { Chip, Composer, Measured } from './Composer'
import { KeyboardInset } from './KeyboardInset'
import { Appear, Banner, DemoMark, Icon, IconButton, NextCapsule, PillButton, TitleCapsule, TOP_INSET, TopItems } from './kit'
import { nextWaiting, signalFor } from './next'
import { useOpening } from './opening'
import { PlanRunLine } from './PlanRun'
import { rowRenderers, type RowActions } from './rows'
import { openLink } from './rows/actions'
import { LongChatNotice } from './LongChat'
import { SignInNotice } from './SignIn'
import { FindContext } from './rows/found'
import { Ask, type AskActions } from './rows/Ask'
import { Press } from './rows/parts'
import { color, radius, space, TOUCH, type } from './theme'

export function ToEnd({ working, onPress }: { working: boolean; onPress: () => void }) {
  const safe = useSafeAreaInsets()
  const height = useContext(ComposerHeight)
  const composer = useSyncExternalStore(height.subscribe, height.get)
  return (
    <View layout={{ position: 'absolute', right: safe.right + 14, bottom: composer + space.lg }}>
      <Appear>
        <IconButton icon="arrow-down" label="Jump to latest" onPress={onPress} />
        {working && (
          <View isUserInteractionEnabled={false} style={{ background: color.bg, cornerRadius: radius.pill }} layout={{ position: 'absolute', top: 0, right: 0, width: 14, height: 14, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ background: color.cyan, cornerRadius: radius.pill }} layout={{ width: 10, height: 10 }} />
          </View>
        )}
      </Appear>
    </View>
  )
}

export function Middle({ show, error, onRetry, empty = 'Say what you need.' }: { show: Chrome['middle']; error: string | null; onRetry: () => void; empty?: string }) {
  if (show === null) return null
  return (
    <View isUserInteractionEnabled={show === 'error'} layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', gap: space.md, paddingHorizontal: space.xxl }}>
      {show === 'loading' && <Spinner color={color.cyan} size={20} lineWidth={2} animating />}
      {show === 'loading' && <Text {...type.sub} color={color.dim}>Loading…</Text>}
      {show === 'empty' && <Text {...type.body} color={color.dim} textAlign="center">{empty}</Text>}
      {show === 'error' && <Icon name="alert" size={24} color={color.red} />}
      {show === 'error' && <Text {...type.body} color={color.text} textAlign="center">{error ?? ''}</Text>}
      {show === 'error' && <PillButton title="Try again" kind="secondary" size={44} onPress={onRetry} />}
    </View>
  )
}

const REMOVED_AFTER_MS = 10_000

function useRemoved(missing: boolean): boolean {
  const [removed, setRemoved] = useState(false)
  useEffect(() => {
    if (!missing) {
      setRemoved(false)
      return
    }
    const timer = setTimeout(() => setRemoved(true), REMOVED_AFTER_MS)
    return () => clearTimeout(timer)
  }, [missing])
  return missing && removed
}

function Removed({ draft, copy, onBack }: { draft: string; copy: (text: string) => void; onBack: () => void }) {
  const safe = useSafeAreaInsets()
  const [copied, setCopied] = useState(false)
  return (
    <Measured>
      <View layout={{ paddingLeft: safe.left + space.md, paddingRight: safe.right + space.md, paddingBottom: 6 }}>
        <View
          style={{ background: color.surface2, borderColor: color.line2, cornerRadius: radius.card }}
          layout={{ borderWidth: 1, padding: space.lg, gap: space.md }}
        >
          <Text {...type.rowTitle} color={color.text} textAlign="center">This chat no longer exists</Text>
          {draft.trim() !== '' && (
            <>
              <Text {...type.caption} color={color.dim}>Not sent</Text>
              <Text {...type.body} color={color.muted} numberOfLines={4} ellipsizeMode="tail">{draft}</Text>
              <PillButton
                title={copied ? 'Copied' : 'Copy message'}
                kind="secondary"
                size={44}
                onPress={() => {
                  copy(draft)
                  setCopied(true)
                }}
              />
            </>
          )}
          <PillButton title="Back to chats" kind="primary" size={44} onPress={onBack} />
        </View>
      </View>
    </Measured>
  )
}

function WindowBottom() {
  const safe = useSafeAreaInsets()
  const keyboard = useKeyboardInset()
  useEffect(() => setWindowBottom(safe.bottom + keyboard), [safe.bottom, keyboard])
  return null
}

function UnderItems({ banner, chip, questions, header, error, onRetry, onBrowser, onOlder, onQuestions }: {
  banner: string | null
  chip: Chrome['chip']
  questions: number
  header: number
  error: string | null
  onRetry: () => void
  onBrowser?: () => void
  onOlder: () => void
  onQuestions: () => void
}) {
  const safe = useSafeAreaInsets()
  if (banner === null && chip === null && questions === 0) return null
  const asked = `${questions} open ${questions === 1 ? 'question' : 'questions'}`
  return (
    <View isUserInteractionEnabled={banner !== null || chip === 'failed' || chip === null} layout={{ position: 'absolute', top: safe.top + space.xs + header, left: safe.left, right: safe.right }}>
      {banner !== null ? (
        <Banner words={banner} onRetry={onRetry} onBrowser={onBrowser} />
      ) : (
        <View layout={{ alignItems: 'center', paddingTop: space.xs, paddingHorizontal: space.md }}>
          <Appear key={chip ?? 'questions'}>
            {chip === null ? (
              <Accessible label={asked} role="button" ripple={color.ripple} style={{ cornerRadius: radius.bubble }}>
                <Press onTap={onQuestions} layout={{ minHeight: TOUCH, justifyContent: 'center' }}>
                  <Chip words={asked} tall asks />
                </Press>
              </Accessible>
            ) : chip === 'failed' ? (
              <Accessible label="Couldn't load earlier messages · Try again" role="button" ripple={color.ripple} style={{ cornerRadius: radius.bubble }}>
                <Press onTap={onOlder} layout={{ minHeight: TOUCH, justifyContent: 'center' }}>
                  <Chip words="Couldn't load earlier messages · Try again" tall />
                </Press>
              </Accessible>
            ) : (
              <View layout={{ minHeight: TOUCH, justifyContent: 'center' }}>
                <Chip words={chip === 'error' ? error ?? '' : 'Loading earlier messages…'} tall busy={chip === 'loading'} alert={chip === 'error'} />
              </View>
            )}
          </Appear>
        </View>
      )}
    </View>
  )
}

export function useRows(chat: Chat) {
  const feed = useMemo(() => {
    let latest = rowsOf(chat.state())
    return {
      rows: () => latest,
      subscribe: (fn: () => void) =>
        chat.subscribe(() => {
          latest = rowsOf(chat.state())
          fn()
        }),
    }
  }, [chat])
  return useSyncExternalStore(feed.subscribe, feed.rows)
}

export function useRowRenderers({ name, page, ports, server, connection, chat, api, outbox, asks, copy, onNotice }: {
  name: string
  page: string | null
  ports: Ports
  server: Server
  connection: Connection
  chat: Chat
  api: Api
  outbox: Outbox
  asks: Asks
  copy: (text: string) => void
  onNotice: (words: string | null) => void
}) {
  return useMemo(() => {
    const run = (work: Promise<WriteResult>) => {
      onNotice(null)
      work.then((result) => {
        if (!result.ok) onNotice(result.error)
      })
    }
    const askActions: AskActions = {
      draft: (rid) => asks.draft(name, rid),
      setDraft: (rid, draft) => asks.setDraft(name, rid, draft),
      answer: (rid, decision, answers, message, scope, use) => chat.answer(rid, decision, answers, message, scope, use),
      openInBrowser: () => {
        if (page !== null) openLink(dashboardUrl(server, page))
      },
    }
    const actions: RowActions = {
      copy,
      loadImage: pictureLoader(ports, api, connection),
      pictures: () => picturesOf(chat.state()),
      async toolDetail(id) {
        const reply = await api.tool(id, { session: name })
        if (!reply.ok) throw new Error(reply.error)
        return reply.data
      },
      sendQueued: (id) => run(outbox.sendQueued(name, id)),
      dequeue: (id) => run(outbox.removeQueued(name, id)),
      editQueued: (item) => run(outbox.editQueued(name, item.id)),
      sendAgain: (item) => run(item.state === 'dropped' ? outbox.resend(name, item.id, item.text) : outbox.sendAgain(name, item.id)),
      discard: (item) => outbox.discard(name, item.id),
      stopTask: (id) => void outbox.stopTask(name, id),
      renderAsk: (data) => <Ask data={data} asks={askActions} actions={actions} />,
    }
    return rowRenderers(actions)
  }, [name, ports, server, connection, chat, api, outbox, asks, copy])
}

const holders = new WeakMap<Chat, number>()

export function useOpened(chat: Chat | null) {
  useEffect(() => {
    if (!chat) return
    const before = holders.get(chat) ?? 0
    holders.set(chat, before + 1)
    if (before === 0) chat.open()
    return () => {
      const left = holders.get(chat)! - 1
      holders.set(chat, left)
      if (left === 0) chat.close()
    }
  }, [chat])
}

const seen = new WeakMap<Chat, string>()
const seenListeners = new Set<() => void>()

const lastAnswerId = (chat: Chat) => chat.state().turns.findLast((turn) => turn.role === 'assistant')?.id

export function markSeen(chat: Chat) {
  const last = lastAnswerId(chat)
  if (last === undefined || seen.get(chat) === last) return
  seen.set(chat, last)
  for (const listener of [...seenListeners]) listener()
}

const dots = {
  work: { tint: color.cyan, words: 'answering' },
  ask: { tint: color.amber, words: 'asks you' },
  new: { tint: color.green, words: 'new answer' },
}

function dotOf(chat: Chat): keyof typeof dots | null {
  const { asks, working } = chat.state()
  if (asks.length) return 'ask'
  if (working) return 'work'
  const last = lastAnswerId(chat)
  return last !== undefined && seen.get(chat) !== last ? 'new' : null
}

export type ChatSide = {
  sides: Sides
  chatOf(name: string): Chat
  open(question: string): void
}

function SideButton({ parent, side, onPress }: { parent: string; side: ChatSide; onPress: () => void }) {
  const { phase, name } = useSyncExternalStore(side.sides.subscribe, () => side.sides.of(parent))
  const chat = phase === 'open' && name !== null ? side.chatOf(name) : null
  useOpened(chat)
  const subscribe = useCallback((fn: () => void) => {
    seenListeners.add(fn)
    const stop = chat?.subscribe(fn)
    return () => {
      seenListeners.delete(fn)
      stop?.()
    }
  }, [chat])
  const dot = useSyncExternalStore(subscribe, () => (phase === 'opening' ? 'work' : chat ? dotOf(chat) : null))
  return (
    <View>
      <IconButton icon="side-chat" label={dot === null ? 'Side chat' : `Side chat, ${dots[dot].words}`} onPress={onPress} />
      {dot !== null && (
        <View isUserInteractionEnabled={false} style={{ background: color.bg, cornerRadius: radius.pill }} layout={{ position: 'absolute', top: 2, right: 2, width: 14, height: 14, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ background: dots[dot].tint, cornerRadius: radius.pill }} layout={{ width: 10, height: 10 }} />
        </View>
      )}
    </View>
  )
}

export type ChatSignIn = {
  signIns: SignIns
  open(account: string): void
}

const NO_FINDS = createFinds()

export function ChatScreen({ name, ports, server, connection, plans, chat, api, outbox, asks, attachments, dictation, media, copy, onTitle, onBack, onMenu, onGlance, onNext, onQuestions, onLeaveDemo, side, signIn, finds = NO_FINDS, onBackTo }: {
  name: string
  ports: Ports
  server: Server
  connection: Connection
  plans: Plans
  chat: Chat
  api: Api
  outbox: Outbox
  asks: Asks
  attachments: Attachments
  dictation: Dictation
  media: Pickers
  copy: (text: string) => void
  onTitle: (title: string) => void
  onBack: () => void
  onMenu: () => void
  onGlance: () => void
  onNext: (name: string) => void
  onQuestions: (id: string) => void
  onLeaveDemo?: () => void
  side?: ChatSide
  signIn?: ChatSignIn
  finds?: Finds
  onBackTo?: (back: (() => void) | undefined) => void
}) {
  const safe = useSafeAreaInsets()
  const state = useSyncExternalStore(chat.subscribe, chat.state)
  const slow = useSyncExternalStore(connection.subscribe, connection.slow)
  const plan = planOf(useSyncExternalStore(plans.subscribe, plans.list), name)
  const answered = useSyncExternalStore(plans.subscribe, () => (plan ? plans.answered(plan.id) : 0))
  const [notice, setNotice] = useState<string | null>(null)
  const latest = useRows(chat)
  const { following, place, settled, moved, onDrag, onRest } = useOpening(chat, state, latest)

  useOpened(chat)
  useEffect(() => () => { Keyboard.dismiss() }, [chat])
  const finding = useSyncExternalStore(finds.subscribe, finds.of) === name
  useEffect(() => () => finds.close(), [finds, name])

  const picked = useSyncExternalStore(connection.subscribe, () => {
    const sessions = connection.sessions()
    const dash = connection.state()
    const session = sessions.find((s) => s.name === name)
    const projects = dash?.projects ?? []
    const card = signIn ? signInCard(dash, session) : null
    return JSON.stringify({
      gone: dash !== null && !session && connection.link() === 'live',
      codex: !!session && isCodex(dash, session),
      current: session ? chatName(session, projects).title : null,
      next: nextWaiting(sessions, projects, name),
      signal: session?.claude ? signalFor(session.claude) : null,
      project: projects.find((one) => one.id === session?.project),
      runs: runsOn(session),
      ctx: session?.claude?.ctx,
      sessionId: session?.claude?.sessionId,
      run: { ...planRunOf(dash, sessions, plan, name, state.working), claude: undefined },
      card,
      login: card && loginName(dash!, card.account),
      long: SHARED_CHAT.longChat(session?.claude),
      allowed: !!side && side.sides.allowed(name),
    })
  })
  const dash = useMemo(() => JSON.parse(picked), [picked])
  const codex: boolean = dash.codex
  const live = useMemo(() => ({ codex, connected: state.link === 'live' }), [codex, state.link])
  const removed = useRemoved(dash.gone && state.link !== 'live')
  const rows = useMemo(() => (removed ? removedRowsOf(state) : latest), [removed, state, latest])
  const [seen, setSeen] = useState<string | null>(null)
  const current: string | null = dash.current
  const title = current ?? seen ?? 'Chat'
  const next: ReturnType<typeof nextWaiting> = dash.next
  const { banner, middle, chip, right, toEnd } = chromeOf({ state, removed, rows: rows.length, following, demo: !!onLeaveDemo, waiting: next.count })

  const findOpen = finding && !removed
  useEffect(() => {
    onBackTo?.(findOpen ? finds.close : undefined)
  }, [findOpen])
  const find = useFind({ open: findOpen, rows, older: state.older, turns: state.turns.length, onOlder: () => void chat.older(), onJump: () => moved(false) })
  const header = find.open ? find.height : TOUCH

  useEffect(() => onTitle(title), [title])
  useEffect(() => {
    if (current !== null) setSeen(current)
  }, [current])

  const renderers = useRowRenderers({ name, page: onLeaveDemo ? null : name, ports, server, connection, chat, api, outbox, asks, copy, onNotice: setNotice })
  const questions = removed || !plan ? 0 : plan.waiting.length - answered
  const openQuestions = () => {
    Keyboard.dismiss()
    if (plan) onQuestions(plan.id)
  }
  const run: ReturnType<typeof planRunOf> = dash.run
  const card: ReturnType<typeof signInCard> = removed ? null : dash.card
  const long: ReturnType<typeof SHARED_CHAT.longChat> = card || removed ? null : dash.long
  const aside = !removed && dash.allowed ? side : undefined
  const openAside = (question: string) => {
    Keyboard.dismiss()
    aside?.open(question)
  }

  return (
    <KeyboardInset>
      <WindowBottom />
      <View layout={{ flex: 1 }}>
        <View layout={{ position: 'absolute', top: 0, right: 0, bottom: -safe.bottom, left: 0, paddingLeft: safe.left, paddingRight: safe.right }}>
          <ChatLive.Provider value={live}>
            <FindContext.Provider value={find.finding}>
              <ChatList
                rows={rows}
                renderers={renderers}
                onNearTop={() => void chat.older()}
                following={following}
                onFollowingChange={settled}
                topInset={safe.top + TOP_INSET - TOUCH + header + (questions > 0 ? TOUCH : 0)}
                place={find.place ?? place}
                onDrag={onDrag}
                onRest={onRest}
              />
            </FindContext.Provider>
          </ChatLive.Provider>
        </View>
        <Middle show={middle} error={state.error} onRetry={connection.retry} />
        <TopItems>
          {find.open ? <FindBar find={find} onClose={finds.close} /> : <>
          <IconButton icon="back" label="Back" onPress={onBack} />
          <TitleCapsule
            title={title}
            project={dash.project}
            runs={dash.runs}
            ctx={dash.ctx}
            link={shownLink(state)}
            savedAt={state.savedAt}
            slow={slow || state.slow}
            removed={removed}
            signal={dash.signal}
            onSignal={() => {
              Keyboard.dismiss()
              onGlance()
            }}
            onPress={removed ? undefined : () => {
              Keyboard.dismiss()
              onMenu()
            }}
          />
          {right === 'demo' && onLeaveDemo && <DemoMark short onLeave={onLeaveDemo} />}
          {right === 'next' && (
            <NextCapsule
              count={next.count}
              onPress={() => {
                BDChrome.haptic('light')
                if (next.name !== null) onNext(next.name)
              }}
            />
          )}
          {aside && <SideButton parent={name} side={aside} onPress={() => openAside('')} />}
          </>}
        </TopItems>
        <UnderItems
          banner={banner}
          chip={chip}
          questions={questions}
          header={header}
          error={state.error}
          onRetry={connection.retry}
          onBrowser={state.link === 'unpaired' || server.url === DEMO_SERVER.url ? undefined : () => openLink(dashboardUrl(server, name))}
          onOlder={() => void chat.older()}
          onQuestions={openQuestions}
        />
        {toEnd && !find.open && <ToEnd working={state.working || state.background !== null} onPress={() => moved(true)} />}
        <View isUserInteractionEnabled={!find.open} style={{ opacity: find.open ? 0 : 1 }} layout={{ position: 'absolute', right: 0, bottom: 0, left: 0 }}>
          {removed ? <Removed draft={outbox.draft(name)} copy={copy} onBack={onBack} /> : (
            <Composer
              key={name}
              session={name}
              chat={chat}
              outbox={outbox}
              attachments={attachments}
              dictation={dictation}
              media={media}
              working={state.working}
              demo={!!onLeaveDemo}
              problem={notice}
              onAside={aside ? openAside : null}
              answers={plan?.topic ? { count: answered, total: plan.waiting.length, send: plans.send, onOpen: openQuestions, onDiscard: () => plans.discard(plan.id) } : null}
              onSend={() => {
                setNotice(null)
                moved(true)
              }}
              above={<>
                {run.auto && <PlanRunLine plans={plans} name={name} run={run} topic={run.auto.topic} live={state.link === 'live'} again={!!plan} />}
                {card && <SignInNotice
                  key={`${card.account}:${card.kind}`}
                  signIns={signIn!.signIns}
                  session={name}
                  card={card}
                  name={dash.login}
                  codex={codex}
                  onOpen={(account) => {
                    Keyboard.dismiss()
                    signIn!.open(account)
                  }}
                />}
                {long && <LongChatNotice key={`${name}:${dash.sessionId}`} api={api} outbox={outbox} session={name} card={long} link={connection.link} />}
              </>}
            />
          )}
        </View>
      </View>
    </KeyboardInset>
  )
}
