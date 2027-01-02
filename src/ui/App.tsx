import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { BDChrome } from 'app-bdchrome'
import { BDMedia } from 'app-bdmedia'
import { createNavigationContainerRef, type InitialState, type NavigationContainerRefWithCurrent } from '@react-navigation/core'
import { createStackNavigator, NavigationContainer, useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { Platform } from 'nitro-ui-core'
import { Keyboard, useKeyboardInset, View } from 'nitro-ui-renderer'
import type { Image } from 'nitro-ui-renderer/hybrids'
import { createApi, type Api } from '../core/api'
import { asksOf, createAsks } from '../core/ask'
import { createAttachments, type Attachments } from '../core/attachments'
import { createCache } from '../core/cache'
import { createChat, streamOver } from '../core/chat'
import { createConnection } from '../core/connection'
import { createCrashes } from '../core/crashes'
import type { Chat as ChatModel, Ports, Server, TranscriptPage } from '../core/contract'
import { createDemo } from '../core/demo'
import { createDictation, type Dictation, type Recorder } from '../core/dictation'
import { fileLink, filePath, rootsKey, type FileTarget } from '../core/files'
import { createFinds } from '../core/find'
import { createIcons, NO_ICONS, type IconRenderer, type Icons } from '../core/icons'
import { createPairLinks,moveSecrets, type PairLinks, type PendingLink } from '../core/link'
import { isWebLink } from '../core/markdown'
import { isCodex } from '../core/model'
import { createNewChat, disconnect, trackedKv } from '../core/newchat'
import { createOutbox, createWrite, type Write } from '../core/outbox'
import { fileSource, fullPath, isPicture, isVideo, pictureLoader, pictureUrl } from '../core/pictures'
import { BUILD, createNews, type News } from '../core/news'
import { createPlans, makePlanMessage, planOf } from '../core/plans'
import type { PushController, PushStatus } from '../core/push'
import { sendReport, type Report } from '../core/report'
import { createSaves } from '../core/saves'
import { showLoader } from '../core/shows'
import { createSides } from '../core/side'
import { createPulls, pullKey } from '../core/pulls'
import SHARED_CHAT from '../core/shared-chat.cjs'
import { createSignIns } from '../core/signin'
import { createImages, NO_IMAGES, siteIconLoader, type Images } from '../core/siteIcons'
import { iconRenderer } from '../platform/icons'
import { useLinks as usePhoneLinks } from '../platform/link'
import { createUpdates, NO_UPDATES, type Updates } from '../core/updates'
import { confirmStarted, installed, restart } from '../platform/ota'
import { copyText, ports } from '../platform/ports'
import { push, usePush, type PushScreen } from '../platform/push'
import { viewer, type Viewer } from '../platform/viewer'
import type { Pickers } from './Attachments'
import { ChatMenu } from './ChatMenu'
import { ChatScreen } from './ChatScreen'
import { Connect, PairingUnreadable, PairQuestion } from './Connect'
import { Downloads } from './Downloads'
import { FileScreen } from './FileScreen'
import { Glance } from './Glance'
import { Home } from './Home'
import { KeyboardInset } from './KeyboardInset'
import type { IconName } from './icons'
import { IconsContext } from './kit'
import { LinkMenu, type LinkAction } from './LinkMenu'
import { useSave } from './SaveButton'
import { NewChat } from './NewChat'
import { Plan } from './Plan'
import { Questions } from './Questions'
import { openLink } from './rows/actions'
import { PullsContext, usePull } from './pulls'
import { SiteIconsContext } from './rows/linkIcons'
import { FilesContext, type Files as FileActions } from './rows/parts'
import { Settings } from './Settings'
import { SideChat } from './SideChat'
import { SignIn } from './SignIn'
import { color, radius, space } from './theme'
import { Updates as UpdatesScreen } from './Updates'
import { WhatsNew } from './WhatsNew'

const APP_VERSION = '0.3.0'
const POSTER_EDGE = 960
const OPENING_MS = 600

export type Routes = {
  Chats: undefined
  Chat: { name: string }
  Menu: { name: string }
  Glance: { name: string; header?: boolean }
  Side: { name: string }
  NewChat: undefined
  Settings: undefined
  WhatsNew: undefined
  Updates: undefined
  Downloads: { path: string }
  Pair: undefined
  File: FileTarget
  Link: { link: string; tile?: boolean }
  Plan: { id: string; chat?: string }
  Questions: { id: string; start?: string; chat?: string }
  SignIn: { account: string; chat?: string }
}

export type Device = {
  ports: Ports
  media: Recorder & Pickers
  icons?: IconRenderer<Image>
  viewer?: Viewer
  scan?: () => Promise<string | undefined>
  copy: (text: string) => void
  report: (report: Report) => Promise<void>
  push: PushController
  usePush: (screen: PushScreen) => void
  updates?: Updates
}

export const crashes = createCrashes(ports, `Beast Dash app ${Platform.OS} ${APP_VERSION} (${BUILD})`)

const media = new BDMedia()
const phone: Device = { ports, media, icons: iconRenderer(), viewer, scan: () => media.scanCode(), copy: copyText, report: (report) => sendReport(ports, APP_VERSION, report), push, usePush, updates: createUpdates({ build: BUILD, installed, started: confirmStarted, restart }) }

const pushOff: PushStatus = { state: 'off', message: '' }
const demoPush: PushController = {
  start: () => () => {},
  setReady: () => {},
  showChat: () => {},
  enable: async () => pushOff,
  disable: async () => pushOff,
  forget: async () => pushOff,
  restore: () => {},
  status: () => pushOff,
  subscribe: () => () => {},
}

const Stack = createStackNavigator<Routes>()

export function createStore({ ports: base, media, icons: renderer }: Device) {
  const kv = trackedKv(base.kv)
  const scoped = { ...base, kv }
  const connection = createConnection(scoped)
  let server: Server | null = null

  const write: Write = (path, body) =>
    server ? createWrite(scoped, server)(path, body) : Promise.resolve({ kind: 'unpaired', error: 'Not paired' })
  const outbox = createOutbox({ ports: scoped, write, link: connection.link, onUnpaired: connection.retry })
  const chats = new Map<string, { chat: ChatModel; api: Api }>()
  const asks = createAsks({
    ports: scoped,
    write,
    link: (session, refusing) => (refusing ? undefined : chats.get(session)?.chat.state().link) ?? connection.link(),
    onUnpaired: connection.retry,
  })
  const cache = createCache(kv)
  const newChat = createNewChat({
    kv,
    api: { chatNew: (body) => createApi(scoped, server ?? { url: '', token: '' }).chatNew(body) },
    link: connection.link,
    onUnpaired: connection.retry,
  })
  const apiNow = () => createApi(scoped, server ?? { url: '', token: '' })
  const plans = createPlans({
    api: {
      plans: () => apiNow().plans(),
      plan: (id) => apiNow().plan(id),
      planAnswer: (id, q, text) => apiNow().planAnswer(id, q, text),
      planAuto: (session, topic, on) => apiNow().planAuto(session, topic, on),
      planArchive: (id) => apiNow().planArchive(id),
      planRestore: (id) => apiNow().planRestore(id),
    },
    connection,
    ports: scoped,
  })
  const sides = createSides({
    api: { sideOpen: (session) => apiNow().sideOpen(session) },
    connection,
    outbox,
    stop: (session) => write('stop', { session }),
    forget: (name) => {
      chats.get(name)?.chat.close()
      chats.delete(name)
      cache.dropChat(name)
    },
    after: scoped.after,
  })
  const signIns = createSignIns({
    api: {
      signInStart: (account) => apiNow().signInStart(account),
      signInCode: (account, id, code) => apiNow().signInCode(account, id, code),
      signInCancel: (account) => apiNow().signInCancel(account),
      sendFailed: (session, dismiss) => apiNow().sendFailed(session, dismiss),
    },
    connection,
    ports: scoped,
  })
  const finds = createFinds()
  const attachments = new Map<string, Attachments>()
  const dictations = new Map<string, Dictation>()
  const icons: Icons<Image> = renderer ? createIcons(scoped, (on) => createApi(scoped, on), renderer) : NO_ICONS
  const siteIcons: Images<Image> = renderer ? createImages(siteIconLoader(scoped, apiNow, renderer)) : NO_IMAGES
  const pulls = createPulls(apiNow)
  connection.subscribe(() => {
    const state = connection.state()
    if (server && state) icons.sync(server, state.projects ?? [], connection.link() === 'live')
  })

  return {
    kv,
    ports: scoped,
    connection,
    icons,
    siteIcons,
    pulls,
    write,
    outbox,
    asks,
    api: apiNow,
    newChat,
    plans,
    sides,
    signIns,
    finds,
    use(next: Server) {
      server = next
      chats.clear()
      plans.clear()
      sides.clear()
      signIns.clear()
      finds.close()
      siteIcons.clear()
      pulls.clear()
    },
    chatOf(name: string, on: Server) {
      const known = chats.get(name)
      if (known) return known
      const api = createApi(scoped, on)
      const side = Object.values(connection.state()?.runtime.sides ?? {}).find((one) => one.name === name)
      const chat = createChat(name, {
        ports: scoped,
        api,
        connection,
        stream: streamOver(scoped, on),
        outbox,
        ask: {
          asks: (pending, secrets, problems) => {
            const session = connection.sessions().find((one) => one.name === name)
            const list = asksOf(name, pending, secrets, problems, session && isCodex(connection.state(), session) ? 'Codex' : 'Claude')
            asks.set(name, list)
            return list
          },
          answer: (one) => asks.answer(one.session, one.rid, one.decision, one.answers, one.message, one.scope, one.use),
        },
        cache: {
          read: (session) => cache.chat<TranscriptPage>(on.url, session),
          write: (session, page, at) => cache.saveChat(on.url, session, page, at),
        },
        from: side?.at,
      })
      chats.set(name, { chat, api })
      return { chat, api }
    },
    attachmentsOf(name: string, upload = name) {
      const known = attachments.get(name) ?? createAttachments(upload, { media, server: () => server, newId: scoped.newId })
      attachments.set(name, known)
      return known
    },
    dictationOf(name: string, home = () => name) {
      const known =
        dictations.get(name) ??
        createDictation(name, {
          media,
          ports: scoped,
          server: () => server,
          deliver: (text) => outbox.setDraft(home(), [outbox.draft(home()).trimEnd(), text].filter(Boolean).join(' ')),
          read: () => outbox.draft(home()),
          write: (text) => outbox.setDraft(home(), text),
        })
      dictations.set(name, known)
      return known
    },
    end() {
      for (const { chat } of chats.values()) chat.close()
      for (const dictation of dictations.values()) dictation.dispose()
      for (const attached of attachments.values()) attached.clear()
      dictations.clear()
      attachments.clear()
      plans.clear()
      sides.clear()
      signIns.clear()
    },
  }
}

type Store = ReturnType<typeof createStore>
type Screen = { store: Store; server: Server; device: Device; onLeaveDemo?: () => void }

function ChatRoute({ store, server, device, onLeaveDemo, name }: Screen & { name: string }) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  const { chat, api } = store.chatOf(name, server)
  return (
    <ChatScreen
      name={name}
      ports={store.ports}
      server={server}
      connection={store.connection}
      plans={store.plans}
      chat={chat}
      api={api}
      outbox={store.outbox}
      asks={store.asks}
      attachments={store.attachmentsOf(name)}
      dictation={store.dictationOf(name)}
      media={device.media}
      copy={device.copy}
      onTitle={(title) => navigation.setOptions({ title })}
      onBack={navigation.goBack}
      onMenu={() => navigation.navigate('Menu', { name })}
      onGlance={() => navigation.navigate('Glance', { name, header: true })}
      onNext={(next) => navigation.replace('Chat', { name: next })}
      onQuestions={(id) => navigation.navigate('Questions', { id, chat: name })}
      onLeaveDemo={onLeaveDemo}
      signIn={{ signIns: store.signIns, open: (account) => navigation.navigate('SignIn', { account, chat: name }) }}
      finds={store.finds}
      onBackTo={(back) => navigation.setOptions({ onAndroidBackPress: back })}
      side={{
        sides: store.sides,
        chatOf: (side) => store.chatOf(side, server).chat,
        open: (question) => {
          if (question) void store.sides.ask(name, question)
          navigation.navigate('Side', { name })
        },
      }}
    />
  )
}

function SideRoute({ store, server, device, onLeaveDemo, name }: Screen & { name: string }) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  const blank = `side:${name}`
  return (
    <SideChat
      parent={name}
      ports={store.ports}
      server={server}
      connection={store.connection}
      sides={store.sides}
      chatOf={(side) => store.chatOf(side, server)}
      outbox={store.outbox}
      asks={store.asks}
      attachments={store.attachmentsOf(blank, name)}
      dictation={store.dictationOf(blank, () => {
        const side = store.sides.of(name)
        return side.phase === 'open' && side.name ? side.name : blank
      })}
      media={device.media}
      copy={device.copy}
      demo={!!onLeaveDemo}
      onClose={navigation.goBack}
    />
  )
}

function MenuRoute({ store, server, device, onLeaveDemo, name }: Screen & { name: string }) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  const state = useSyncExternalStore(store.connection.subscribe, store.connection.state)
  const sessions = useSyncExternalStore(store.connection.subscribe, store.connection.sessions)
  const link = useSyncExternalStore(store.connection.subscribe, store.connection.link)
  const savedAt = useSyncExternalStore(store.connection.subscribe, store.connection.savedAt)
  const { chat } = store.chatOf(name, server)
  const { turns, working, outbox, queued } = useSyncExternalStore(chat.subscribe, chat.state)
  const inset = useKeyboardInset()
  const session = sessions.find((s) => s.name === name) ?? { name }
  const plans = useSyncExternalStore(store.plans.subscribe, store.plans.list)
  const plan = planOf(plans, name)
  return (
    <View style={{ background: color.bg2 }} layout={{ flex: 1, paddingTop: space.md, paddingBottom: inset }}>
      <ChatMenu
        server={server}
        session={session}
        projects={state?.projects}
        turns={turns}
        link={link}
        savedAt={savedAt}
        write={store.write}
        copy={device.copy}
        report={device.report}
        demo={!!onLeaveDemo}
        codex={isCodex(state, session)}
        api={store.api}
        ports={store.ports}
        working={working}
        outbox={outbox}
        queued={queued}
        onClose={navigation.goBack}
        onKilled={() => {
          if (navigation.isFocused()) navigation.pop(2)
        }}
        plan={plan}
        onPlan={() => plan && navigation.replace('Plan', { id: plan.id, chat: name })}
        onMakePlan={plans && session.claude?.mode === 'chat' && session.claude.state !== 'ended' ? (note) => {
          void store.outbox.send(name, makePlanMessage(note), working ? 'queue' : 'now')
          navigation.goBack()
        } : undefined}
        onHere={(next) => {
          const { routes } = navigation.getState()
          const at = routes.findIndex(({ name: screen, params }) => screen === 'Chat' && (params as Routes['Chat']).name === name)
          if (at < 0) return
          const under = routes.slice(0, at).map(({ key, name: screen, params }) => ({ key, name: screen, params }))
          navigation.reset({ index: under.length, routes: [...under, { name: 'Chat', params: { name: next } }] })
        }}
        onReask={(text) => void store.outbox.send(name, text, 'now')}
        onFind={() => {
          store.finds.open(name)
          navigation.goBack()
        }}
      />
    </View>
  )
}

function GlanceRoute({ store, server, name, header }: Screen & Routes['Glance']) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  const [api] = useState(() => createApi(store.ports, server))
  const [calls] = useState(() => () => api)
  return <Glance name={name} header={header} connection={store.connection} api={calls} onOpen={() => navigation.replace('Chat', { name })} onClose={navigation.goBack} />
}

function FileRoute({ store, server, device, path, line }: Screen & FileTarget) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  const state = useSyncExternalStore(store.connection.subscribe, store.connection.state)
  const [api] = useState(() => createApi(store.ports, server))
  const [loadImage] = useState(() => pictureLoader(store.ports, api, store.connection))
  return (
    <FileScreen
      path={path}
      line={line}
      home={state?.host.home ?? ''}
      api={api}
      loadImage={loadImage}
      copy={device.copy}
      onClose={navigation.goBack}
    />
  )
}

function LinkRoute({ store, server, device, onLeaveDemo, link }: Screen & { link: string }) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  const files = useContext(FilesContext)
  const [file] = useState(() => (isWebLink(link) ? null : filePath(link, store.connection.state())))
  const web = SHARED_CHAT.linkOf(link)
  const pull = usePull(web ? pullKey(web) : undefined)
  const after = useRef(() => {})
  useEffect(() => () => void setTimeout(after.current), [])
  const close = (then = () => {}) => {
    after.current = then
    navigation.goBack()
  }
  const copy = (label: string, icon: IconName, text: string): LinkAction => ({
    label,
    icon,
    onPress: () => {
      BDChrome.haptic('light')
      device.copy(text)
      close()
    },
  })
  const open: LinkAction = { label: 'Open', icon: 'ext', onPress: () => close(file ? () => files.open(link) : () => openLink(link)) }
  const actions = file
    ? [open, copy('Copy path', 'copy', file.path), ...(onLeaveDemo ? [] : [copy('Copy link', 'link', fileLink(server, file))])]
    : [open, copy('Copy link', 'link', link), { label: 'Share', icon: 'share' as const, onPress: () => close(() => device.viewer?.shareText(link)) }]
  return <LinkMenu address={file ? file.path : link} actions={actions} pull={pull} />
}

function PictureRoute({ store, server, device, onLeaveDemo, link }: Screen & { link: string }) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  const files = useContext(FilesContext)
  const save = useSave(link)
  const [path] = useState(() => {
    const home = store.connection.state()?.host.home
    return link.startsWith('~/') && home ? home + link.slice(1) : link
  })
  const [busy, setBusy] = useState<string>()
  const [problem, setProblem] = useState<string>()
  const close = () => {
    if (navigation.isFocused()) navigation.goBack()
  }
  const copy = (label: string, icon: IconName, text: string): LinkAction => ({
    label,
    icon,
    onPress: () => {
      BDChrome.haptic('light')
      device.copy(text)
      close()
    },
  })
  const run = (label: string, icon: IconName, work: () => Promise<void>, failed: string): LinkAction => ({
    label,
    icon,
    value: busy === label ? 'Working…' : undefined,
    disabled: busy !== undefined,
    onPress: () => {
      BDChrome.haptic('light')
      setBusy(label)
      setProblem(undefined)
      work().then(() => setBusy(undefined), () => {
        setBusy(undefined)
        setProblem(failed)
      })
    },
  })
  const saved = save.now?.state === 'saving' ? `${save.now.pct} %` : save.now?.state === 'saved' ? 'Saved' : undefined
  const actions: LinkAction[] = [
    ...(isVideo(path) ? [] : [run('Copy picture', 'photo', () => files.copyPicture(link).then(close), "Couldn't copy the picture")]),
    ...(onLeaveDemo || path.startsWith('~') ? [] : [copy('Copy link', 'link', fileLink(server, { path }))]),
    copy('Copy path', 'copy', path),
    { label: 'Save', icon: 'download', value: saved, onPress: save.start },
    run('Share', 'share', () => files.sharePicture(link).then(close), "Couldn't share it"),
  ]
  return <LinkMenu address={path} actions={actions} problem={save.now?.state === 'failed' ? "Couldn't save it" : problem} />
}

function mediaOf(store: Store, viewer: Viewer | undefined, open: (file: FileTarget) => void, linked: Server | undefined) {
  const lengths = new Map<string, number>()
  const source = (path: string) => fileSource(store.api(), store.connection, path)
  const picture = async (path: string) => {
    if (isVideo(path)) return source(path)
    const api = store.api()
    return { url: await pictureUrl(api, store.connection, path), headers: api.headers(), name: path.slice(path.lastIndexOf('/') + 1) }
  }
  let opening = false
  const taken = () => {
    if (opening) return true
    opening = true
    store.ports.after(OPENING_MS, () => {
      opening = false
    })
    return false
  }
  return {
    show: async (pictures, index) => {
      if (taken()) return
      Keyboard.dismiss()
      const api = store.api()
      const items = await Promise.all(pictures.map(async (item) => ({
        ...item,
        url: await pictureUrl(api, store.connection, item.path),
        link: linked && fileLink(linked, { path: await fullPath(store.connection, item.path) }),
      })))
      viewer?.pictures(items, api.headers(), index)
    },
    copyPicture: async (path) => {
      if (!viewer) throw new Error('No viewer')
      const { url, headers, name } = await picture(path)
      await viewer.copyPicture(url, headers, name)
    },
    sharePicture: async (path) => {
      if (!viewer) throw new Error('No viewer')
      const { url, headers, name } = await picture(path)
      await viewer.sharePicture(url, headers, name)
    },
    play: (path) => {
      if (taken()) return
      Keyboard.dismiss()
      source(path).then(({ url, headers, name }) => viewer?.video(url, headers, name), () => open({ path }))
    },
    poster: async (path) => {
      if (!viewer) throw new Error('No viewer')
      const { url, headers } = await source(path)
      const { image, seconds } = await viewer.poster(url, headers, POSTER_EDGE)
      lengths.set(path, seconds)
      return image
    },
    seconds: (path) => lengths.get(path),
    page: showLoader(store.ports, store.api),
    saves: createSaves({
      save: async (path, onProgress) => {
        if (!viewer) throw new Error('No viewer')
        const { url, headers, name } = await source(path)
        return viewer.save(url, headers, name, onProgress)
      },
      after: store.ports.after,
    }),
  } satisfies Partial<FileActions>
}

function Files({ store, viewer, linked, open, menu, children }: { store: Store; viewer?: Viewer; linked?: Server; open: (file: FileTarget) => void; menu: (link: string, tile?: boolean) => void; children: ReactNode }) {
  const roots = useSyncExternalStore(store.connection.subscribe, () => rootsKey(store.connection.state()))
  const [media] = useState(() => mediaOf(store, viewer, open, linked))
  const files = useMemo<FileActions>(() => ({
    ...media,
    reaches: (link) => filePath(link, store.connection.state()) !== null,
    open: (link) => {
      const file = filePath(link, store.connection.state())
      if (!file) return
      if (isPicture(file.path)) media.show([{ path: file.path }], 0)
      else if (isVideo(file.path)) media.play(file.path)
      else open(file)
    },
    menu,
  }),[roots, store, media])
  return <FilesContext.Provider value={files}>{children}</FilesContext.Provider>
}

function ChatsRoute({ store, server, onLeaveDemo, news, updates }: Screen & { news: News; updates: Updates }) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  const [api] = useState(() => createApi(store.ports, server))
  return (
    <Home
      connection={store.connection}
      plans={store.plans}
      kv={store.ports.kv}
      news={news}
      updates={updates}
      server={server}
      api={api}
      write={store.write}
      onOpen={(name) => navigation.navigate('Chat', { name })}
      onGlance={(name) => navigation.navigate('Glance', { name })}
      onNewChat={() => navigation.navigate('NewChat')}
      onFolder={(path) => navigation.navigate('Downloads', { path })}
      onFile={(path) => navigation.navigate('File', { path })}
      onSettings={() => navigation.navigate('Settings')}
      onNews={() => navigation.navigate('WhatsNew')}
      onUpdates={() => navigation.navigate('Updates')}
      onPlan={(id) => navigation.navigate('Plan', { id })}
      onSignIn={(account) => navigation.navigate('SignIn', { account })}
      onBackTo={(back) => navigation.setOptions({ onAndroidBackPress: back })}
      onLeaveDemo={onLeaveDemo}
    />
  )
}

function DownloadsRoute({ store, server, path }: Screen & Routes['Downloads']) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  const [api] = useState(() => createApi(store.ports, server))
  return (
    <Downloads
      path={path}
      connection={store.connection}
      api={api}
      onFolder={(next) => navigation.push('Downloads', { path: next })}
      onFile={(file) => navigation.navigate('File', { path: file })}
      onBack={navigation.goBack}
    />
  )
}

function PlanRoute({ store, server, device, id, chat }: Screen & Routes['Plan']) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  const [actions] = useState(() => ({ copy: device.copy, loadImage: pictureLoader(store.ports, createApi(store.ports, server), store.connection) }))
  return <Plan id={id} chat={chat} connection={store.connection} plans={store.plans} write={store.write} outbox={store.outbox} newId={store.ports.newId} actions={actions} onBack={navigation.goBack} onQuestions={(start) => navigation.navigate('Questions', { id, start })} />
}

function QuestionsRoute({ store, server, device, id, start, chat }: Screen & Routes['Questions']) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  const [actions] = useState(() => ({ copy: device.copy, loadImage: pictureLoader(store.ports, createApi(store.ports, server), store.connection) }))
  return (
    <Questions
      id={id}
      start={start}
      connection={store.connection}
      plans={store.plans}
      actions={actions}
      onBack={navigation.goBack}
      onDone={(name) => (name === null || name === chat ? navigation.goBack() : navigation.replace('Chat', { name }))}
    />
  )
}

function SignInRoute({ store, device, account, chat }: Screen & Routes['SignIn']) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  return (
    <SignIn
      account={account}
      chat={chat}
      connection={store.connection}
      signIns={store.signIns}
      copy={device.copy}
      onClose={() => {
        if (navigation.isFocused()) navigation.goBack()
      }}
    />
  )
}

function NewChatRoute({ store }: Screen) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  return (
    <KeyboardInset keyboard={false}>
      <NewChat connection={store.connection} creator={store.newChat} onOpen={(name) => navigation.replace('Chat', { name })} />
    </KeyboardInset>
  )
}

function PairRoute({ store, server, device, onLeaveDemo, links, link, onPaired }: Screen & {
  links: PairLinks
  link: PendingLink
  onPaired: (server: Server) => void
}) {
  const navigation = useNavigation<StackNavigationProp<Routes>>()
  const [agreed, setAgreed] = useState(false)
  const [moving] = useState<Ports>(() => ({
    ...store.ports,
    secrets: moveSecrets({ ports: store.ports, from: server, pushOff: device.push.forget, pushBack: device.push.restore, wanted: () => links.current()?.id === link.id }),
  }))
  if (!agreed) {
    return <PairQuestion address={link.address} current={server.url} demo={!!onLeaveDemo} onYes={onLeaveDemo ?? (() => setAgreed(true))} onNo={navigation.goBack} />
  }
  return (
    <Connect
      ports={moving}
      unpaired={false}
      link={link}
      onRetry={store.connection.retry}
      onPaired={onPaired}
      onCancel={navigation.goBack}
      onBusy={links.setBusy}
      onEdit={links.edited}
    />
  )
}

function Root({ device, links, navigation, onDisconnected, onDemo, onLeaveDemo }: {
  device: Device
  links: PairLinks
  navigation?: NavigationContainerRefWithCurrent<Routes>
  onDisconnected: () => void
  onDemo?: () => void
  onLeaveDemo?: () => void
}) {
  const [store] = useState(() => createStore(device))
  const [news] = useState(() => createNews(device.ports.kv))
  const [server, setServer] = useState<Server | null | undefined>(undefined)
  const [unreadable, setUnreadable] = useState(false)
  const [unpaired, setUnpaired] = useState(false)
  const [supported, setSupported] = useState(false)
  const [own] = useState(() => createNavigationContainerRef<Routes>())
  const [mounted, setMounted] = useState(false)
  const [start, setStart] = useState<InitialState>()
  const [chat, setChat] = useState<string | null>(null)
  const link = useSyncExternalStore(store.connection.subscribe, store.connection.link)
  const pairLink = useSyncExternalStore(links.subscribe, links.current)
  const asking = useRef(false)
  const settled = useRef(false)
  const container = navigation ?? own
  const paired = !!server && !unpaired
  const updates = device.updates ?? NO_UPDATES
  const checkUpdate = () => {
    if (server) void updates.check(server, createApi(store.ports, server))
  }

  if (link === 'unpaired' && !unpaired) setUnpaired(true)
  if (link === 'live' && unpaired) setUnpaired(false)
  if (paired && link === 'live' && !supported) setSupported(true)
  if ((!paired || link === 'app-too-old' || link === 'server-too-old') && supported) setSupported(false)
  if (!paired && mounted) {
    setMounted(false)
    setStart(undefined)
  }

  device.usePush({
    ready: paired && mounted,
    supported,
    chat: paired ? chat : null,
    open: (session) => {
      if (!settled.current) {
        // UIKit drops a screen that is added while the first one is still appearing, so a waiting push starts the stack with its chat.
        if (session) setStart({ index: 1, routes: [{ name: 'Chats' }, { name: 'Chat', params: { name: session } }] })
        return
      }
      device.viewer?.close()
      const top = container.getCurrentRoute()
      const params = top?.params as { name?: string; chat?: string } | undefined
      if (session && ((top?.name === 'Chat' && params?.name === session) || (top?.name === 'SignIn' && params?.chat === session))) return
      const open = container.getRootState()?.routes ?? []
      const there = open.find((route) => route.name === 'Chat' && (route.params as Routes['Chat']).name === session)
      const list = { name: 'Chats' as const, key: open[0]?.key }
      const routes: InitialState['routes'] = session ? [list, there ?? { name: 'Chat' as const, params: { name: session } }] : [list]
      container.reset({ index: routes.length - 1, routes })
    },
  })

  useEffect(() => {
    settled.current = mounted
  }, [mounted])

  const track = () => {
    device.viewer?.close()
    const route = container.getCurrentRoute()
    if (route) crashes.at(route.name)
    const params = route?.params as { name?: string; chat?: string } | undefined
    const stays = route?.name === 'File' || route?.name === 'Link' || route?.name === 'SignIn' || (route?.name === 'Questions' && !params?.chat)
    if (!stays) setChat(params?.name ?? params?.chat ?? null)
    const open = container.getRootState()?.routes.some(({ name }) => name === 'Pair') ?? false
    if (asking.current && !open) links.clear()
    asking.current = open
  }

  useEffect(() => {
    if (pairLink && paired && mounted) container.navigate('Pair')
  }, [pairLink, paired, mounted, start])

  const use = (next: Server) => {
    store.use(next)
    setServer(next)
  }

  const load = () => {
    store.ports.secrets.read().then(
      (saved) => {
        if (saved) use(saved)
        else setServer(null)
        store.connection.start(saved?.url)
      },
      () => setUnreadable(true),
    )
  }

  useEffect(() => {
    load()
    return () => {
      store.connection.stop()
      store.end()
    }
  }, [store])

  const started = server !== undefined
  useEffect(() => {
    if (started) updates.started()
  }, [started])
  useEffect(() => {
    if (link === 'live' || link === 'app-too-old') checkUpdate()
  }, [server, link])

  const replaced = () => {
    links.clear()
    store.end()
    store.connection.stop()
    store.kv.wipe()
    onDisconnected()
  }

  if (unreadable) {
    return <PairingUnreadable onRetry={() => { setUnreadable(false); load() }} onPairAgain={() => void store.ports.secrets.write(null).then(replaced, () => {})} />
  }
  if (server === undefined) return <View style={{ background: color.bg }} layout={{ flex: 1 }} />

  if (server === null || unpaired) {
    return (
      <Connect
        key={pairLink?.id}
        ports={store.ports}
        unpaired={server !== null}
        known={server?.url}
        link={pairLink}
        scan={device.scan}
        onScanned={links.receive}
        onBusy={links.setBusy}
        onEdit={links.edited}
        onRetry={store.connection.retry}
        onPaired={(next) => {
          if (server && next.url !== server.url) {
            replaced()
            return
          }
          links.clear()
          if (server === null) news.firstRun()
          use(next)
          setUnpaired(false)
          store.connection.start(next.url)
          store.connection.retry()
        }}
        onDemo={server === null ? onDemo : undefined}
      />
    )
  }

  const leaveDemo = onLeaveDemo && (() => {
    store.end()
    store.connection.stop()
    onLeaveDemo()
  })
  const screen = { store, server, device, onLeaveDemo: leaveDemo }
  const forget = async () => {
    store.end()
    await disconnect(store.ports, store.connection, device.push.forget, () => createApi(store.ports, server).pairRemove(server.deviceId))
    onDisconnected()
  }
  const move = (next: Server) => {
    if (next.url !== server.url) {
      replaced()
      return
    }
    links.clear()
    setMounted(false)
    setStart(undefined)
    use(next)
    store.connection.retry()
  }

  return (
    <IconsContext.Provider value={store.icons}>
      <PullsContext.Provider value={store.pulls}>
      <SiteIconsContext.Provider value={store.siteIcons}>
        <Files
          store={store}
          viewer={device.viewer}
          linked={onLeaveDemo ? undefined : server}
          open={(file) => {
            Keyboard.dismiss()
            container.navigate('File', file)
          }}
          menu={(link, tile) => {
            Keyboard.dismiss()
            container.navigate('Link', { link, tile })
          }}
        >
          <NavigationContainer
            key={`${server.deviceId}:${start ? 'push' : ''}`}
            ref={container}
            initialState={start}
            onReady={() => {
              setMounted(true)
              asking.current = false
              track()
            }}
            onStateChange={track}
          >
            <Stack.Navigator screenOptions={{ headerShown: false }}>
              <Stack.Screen name="Chats">
                {() => <ChatsRoute {...screen} news={news} updates={updates} />}
              </Stack.Screen>
              <Stack.Screen name="Plan">
                {({ route }) => <PlanRoute key={route.params.id} {...screen} {...route.params} />}
              </Stack.Screen>
              <Stack.Screen name="Questions">
                {({ route }) => <QuestionsRoute key={route.params.id} {...screen} {...route.params} />}
              </Stack.Screen>
              <Stack.Screen name="Chat">
                {({ route }) => <ChatRoute key={route.params.name} {...screen} name={route.params.name} />}
              </Stack.Screen>
              <Stack.Screen name="Menu" options={{ presentation: 'modal', sheetAllowedDetents: [0.8, 1], sheetGrabberVisible: true, sheetCornerRadius: radius.sheet }}>
                {({ route }) => <MenuRoute {...screen} name={route.params.name} />}
              </Stack.Screen>
              <Stack.Screen name="Glance" options={{ presentation: 'modal', sheetAllowedDetents: [0.55, 1], sheetGrabberVisible: true, sheetCornerRadius: radius.sheet }}>
                {({ route }) => <GlanceRoute {...screen} {...route.params} />}
              </Stack.Screen>
              <Stack.Screen name="Side" options={{ presentation: 'modal', sheetAllowedDetents: [0.6, 1], sheetGrabberVisible: true, sheetCornerRadius: radius.sheet }}>
                {({ route }) => <SideRoute key={route.params.name} {...screen} name={route.params.name} />}
              </Stack.Screen>
              <Stack.Screen name="NewChat">
                {() => <NewChatRoute {...screen} />}
              </Stack.Screen>
              <Stack.Screen name="Settings">
                {() => (
                  <KeyboardInset keyboard={false}>
                    <Settings server={server} connection={store.connection} kv={store.ports.kv} appVersion={APP_VERSION} push={device.push} updates={updates} disconnect={forget} onLeaveDemo={leaveDemo} />
                  </KeyboardInset>
                )}
              </Stack.Screen>
              <Stack.Screen name="Downloads">
                {({ route }) => <DownloadsRoute {...screen} path={route.params.path} />}
              </Stack.Screen>
              <Stack.Screen name="Updates">
                {() => (
                  <KeyboardInset keyboard={false}>
                    <UpdatesScreen updates={updates} appVersion={APP_VERSION} onCheck={checkUpdate} />
                  </KeyboardInset>
                )}
              </Stack.Screen>
              <Stack.Screen name="WhatsNew">
                {() => (
                  <KeyboardInset keyboard={false}>
                    <WhatsNew news={news} />
                  </KeyboardInset>
                )}
              </Stack.Screen>
              <Stack.Screen name="Pair" options={{ presentation: 'modal', sheetAllowedDetents: [1], sheetGrabberVisible: true, sheetCornerRadius: radius.sheet }}>
                {() => pairLink && <PairRoute key={pairLink.id} {...screen} links={links} link={pairLink} onPaired={move} />}
              </Stack.Screen>
              <Stack.Screen name="File" options={{ presentation: 'modal', sheetAllowedDetents: [1], sheetGrabberVisible: true, sheetCornerRadius: radius.sheet }}>
                {({ route }) => <FileRoute key={`${route.params.path}:${route.params.line}`} {...screen} {...route.params} />}
              </Stack.Screen>
              <Stack.Screen name="Link" options={{ presentation: 'modal', sheetAllowedDetents: [0.4, 1], sheetGrabberVisible: true, sheetCornerRadius: radius.sheet }}>
                {({ route }) => (route.params.tile ? <PictureRoute {...screen} link={route.params.link} /> : <LinkRoute {...screen} link={route.params.link} />)}
              </Stack.Screen>
              <Stack.Screen name="SignIn" options={{ presentation: 'modal', sheetAllowedDetents: [0.8, 1], sheetGrabberVisible: true, sheetCornerRadius: radius.sheet }}>
                {({ route }) => <SignInRoute key={route.params.account} {...screen} {...route.params} />}
              </Stack.Screen>
            </Stack.Navigator>
          </NavigationContainer>
        </Files>
      </SiteIconsContext.Provider>
      </PullsContext.Provider>
    </IconsContext.Provider>
  )
}

export function App({ device = phone, navigation, useLinks = usePhoneLinks }: {
  device?: Device
  navigation?: NavigationContainerRefWithCurrent<Routes>
  useLinks?: (receive: (url: string) => void) => void
}) {
  const [links] = useState(createPairLinks)
  const [generation, setGeneration] = useState(0)
  const [demo, setDemo] = useState<{ device: Device; close: () => void } | null>(null)
  useLinks(links.receive)
  const startDemo = () => {
    links.clear()
    const made = createDemo(device.ports)
    setDemo({ device: { ...device, ports: made.ports, push: demoPush, usePush: () => {}, updates: undefined }, close: made.close })
  }
  const leaveDemo = () => {
    demo?.close()
    setDemo(null)
  }
  return (
    <Root
      key={demo ? 'demo' : generation}
      device={demo?.device ?? device}
      links={links}
      navigation={navigation}
      onDisconnected={() => setGeneration(generation + 1)}
      onDemo={demo ? undefined : startDemo}
      onLeaveDemo={demo ? leaveDemo : undefined}
    />
  )
}
