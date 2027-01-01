import { afterAll, afterEach, describe, expect, mock, test } from 'bun:test'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createNavigationContainerRef } from '@react-navigation/core'
import { createElement, type ReactNode } from 'react'
import { ASK_GAP_MS } from '../src/core/ask'
import type { HttpRequest, Ports, Server } from '../src/core/contract'
import { autoSends } from '../src/core/dictation'
import { fileLink } from '../src/core/files'
import type { PushStatus } from '../src/core/push'
import type { PushScreen } from '../src/platform/push'
import type { Device, Routes } from '../src/ui/App'

type Node = { type: string; props: Record<string, any>; children: Node[] }
type Scene = { windows: { screen: { size: { width: number; height: number } } }[]; initialURLs: string[]; addOnOpenURLListener(fn: (url: string) => void): { remove(): void } }

const packageOf = (name: string) => createRequire(realpathSync(new URL(`../node_modules/${name}/package.json`, import.meta.url).pathname))
const { createNavigatorFactory, useNavigationBuilder, useNavigation, BaseNavigationContainer } = packageOf('nitro-ui-navigation')('@react-navigation/core')
const { StackRouter } = packageOf('nitro-ui-navigation')('@react-navigation/routers')

let scene: Scene

function Navigator(props: object) {
  const { state, descriptors, render } = useNavigationBuilder(StackRouter, props)
  return render(state.routes.map((route: { key: string; name: string }) => createElement('Screen', { key: route.key, name: route.name }, descriptors[route.key].render())))
}

mock.module('nitro-ui-core', () => ({ Platform: { OS: 'ios' }, Application: { state: 'active', addOnStateChangedListener: () => ({ remove() {} }) } }))
mock.module('nitro-ui-glass', () => ({ isLiquidGlassSupported: false, LiquidGlassContainerView: 'View', LiquidGlassView: 'View' }))
mock.module('nitro-links', () => ({ Linking: {} }))
mock.module('nitro-ota', () => ({ CallstackOTADriver: class {}, OTA: { configure() {} } }))
mock.module('nitro-mmkv', () => ({ MMKV: class {} }))
mock.module('nitro-ui-navigation', () => ({ NavigationContainer: BaseNavigationContainer, useNavigation, createStackNavigator: createNavigatorFactory(Navigator) }))
mock.module('app-bdmedia', () => ({ BDMedia: class {} }))
mock.module('app-bdviewer', () => ({ BDViewer: { close: () => {} } }))
mock.module('app-bdplatform', () => ({ BDPlatform: class {} }))
mock.module('app-bdpush', () => ({ BDPush: class {} }))
mock.module('app-bdtext', () => ({ RichText: 'RichText' }))
mock.module('app-bdchrome', () => ({
  Accessible: 'Accessible', Shimmer: 'Shimmer', ShowPage: 'ShowPage', Spinner: 'Spinner',
  BDChrome: { osVersion: () => 26, fontScale: () => 1, reduceMotion: () => true, reduceTransparency: () => false, haptic: () => {} },
}))
mock.module('nitro-ui-renderer/hybrids', () => ({ ImageFactory: {}, ImageLoader: class {} }))
mock.module('nitro-ui-renderer', () => ({
  AnimationCurve: {}, GestureRecognizerState: {}, Keyboard: { dismiss: () => {} }, ListDataSource: class { replaceData() {} },
  Image: 'Image', List: 'List', ScrollView: 'ScrollView', ScrollViewContent: 'ScrollViewContent', Text: 'Text', TextInput: 'TextInput', View: 'View',
  LongPressGestureRecognizer: class {}, TapGestureRecognizer: class {},
  useKeyboardInset: () => 0, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }), useViewSize: () => ({ ref: () => {}, size: { width: 390, height: 60 } }), useWindowScene: () => scene,
}))
const chatScreen = { ...(await import('../src/ui/ChatScreen')) }
mock.module('../src/ui/ChatScreen', () => ({ ChatScreen: 'ChatScreen' }))
afterAll(() => mock.module('../src/ui/ChatScreen', () => chatScreen))

const { App } = await import('../src/ui/App')
const { useLinks } = await import('../src/platform/link')
const createReconciler = packageOf('nitro-ui-renderer')('react-reconciler')

const put = (parent: Node, child: Node, before?: Node) => {
  const others = parent.children.filter(node => node !== child)
  others.splice(before ? others.indexOf(before) : others.length, 0, child)
  parent.children = others
}
const drop = (parent: Node, child: Node) => {
  parent.children = parent.children.filter(node => node !== child)
}
const nothing = () => {}
const reconciler = createReconciler({
  supportsMutation: true, supportsMicrotasks: true, isPrimaryRenderer: true, noTimeout: -1, NotPendingTransition: null, HostTransitionContext: { $$typeof: Symbol.for('react.context'), _currentValue: null, _currentValue2: null },
  createInstance: (type: string, props: Node['props']): Node => ({ type, props, children: [] }),
  shouldSetTextContent: (type: string) => type === 'Text',
  appendInitialChild: put, appendChild: put, appendChildToContainer: put, insertBefore: put, insertInContainerBefore: put,
  removeChild: drop, removeChildFromContainer: drop,
  clearContainer: (root: Node) => { root.children = [] },
  commitUpdate: (node: Node, _type: string, _before: unknown, props: Node['props']) => { node.props = props },
  finalizeInitialChildren: () => false, getRootHostContext: () => ({}), getChildHostContext: (parent: unknown) => parent, getPublicInstance: (node: Node) => Object.assign(node, { setTranslation: nothing, setScale: nothing, animate: () => ({ startAnimation: nothing }), animateSpring: () => ({ startAnimation: nothing }) }),
  prepareForCommit: () => null, resetAfterCommit: nothing, detachDeletedInstance: nothing, preparePortalMount: nothing,
  scheduleTimeout: setTimeout, cancelTimeout: clearTimeout, scheduleMicrotask: queueMicrotask,
  setCurrentUpdatePriority: nothing, getCurrentUpdatePriority: () => 32, resolveUpdatePriority: () => 32,
  shouldAttemptEagerTransition: () => false, trackSchedulerEvent: nothing, resolveEventTimeStamp: () => -1.1, resolveEventType: () => null, requestPostPaintCallback: nothing,
  maySuspendCommit: () => false, preloadInstance: () => true, startSuspendingCommit: nothing, suspendInstance: nothing, waitForCommitToBeReady: () => null,
})

const every = (node: Node): Node[] => [node, ...node.children.flatMap(every)]
const wait = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms))
const gap = () => wait(ASK_GAP_MS + 60)

const open: (() => void)[] = []
afterEach(() => {
  for (const close of open.splice(0)) close()
})

const HOME: Server = { url: 'https://home.ts.net', token: 'home', deviceId: 'home', name: 'home.ts.net' }
const NEW = 'https://new.ts.net'
const linkTo = (address: string, code = 'ABCD-2345') => `beastdash://pair?address=${encodeURIComponent(address)}&code=${code}`
const DRAFT = JSON.stringify({ draft: 'half a message', entries: [], receipts: [], pulls: [] })
const off: PushStatus = { state: 'off', message: '' }

async function start(saved: Server | null, initialURLs: string[] = [], { apiMin = 1, events, locked = false, pull, scan }: { apiMin?: number; events?: string; locked?: boolean; pull?: [number, object]; scan?: Device['scan'] } = {}) {
  const box = { saved, locked }
  const kv = new Map<string, string>([['outbox.work', DRAFT], ['kv.keys', JSON.stringify(['outbox.work'])]])
  const requests: HttpRequest[] = []
  const pushed: string[] = []
  let screen!: PushScreen
  const answer = { pair: async (): Promise<[number, object]> => [200, { ok: true, id: 'new', token: 'new' }] }
  const listeners = new Set<(url: string) => void>()
  scene = {
    windows: [{ screen: { size: { width: 390, height: 844 } } }],
    initialURLs,
    addOnOpenURLListener(fn) {
      listeners.add(fn)
      return { remove: () => void listeners.delete(fn) }
    },
  }
  const reply = (status: number, body: object) => ({ status, headers: {}, text: async () => JSON.stringify(body), stream: () => new ReadableStream<Uint8Array>() })
  const ports: Ports = {
    async http(request) {
      requests.push(request)
      if (request.url.endsWith('/api/version')) {
        if (JSON.stringify(request.headers ?? {}).includes('revoked')) return reply(401, { pair: true })
        return reply(200, { v: '9', api: 99, apiMin })
      }
      if (request.url.endsWith('/api/pair')) return reply(...(await answer.pair()))
      if (request.url.endsWith('/api/pair/remove')) return reply(200, { ok: true })
      if (pull && request.url.includes('/api/pull?')) return reply(...pull)
      if (events && request.url.endsWith('/api/events')) return { ...reply(200, {}), stream: () => new ReadableStream<Uint8Array>({ start: stream => stream.enqueue(new TextEncoder().encode(events)) }) }
      return new Promise(() => {})
    },
    now: () => Date.now(),
    after(ms, fn) {
      const timer = setTimeout(fn, ms)
      return () => clearTimeout(timer)
    },
    newId: () => 'id',
    kv: { get: key => kv.get(key) ?? null, set: (key, value) => void kv.set(key, value), remove: key => void kv.delete(key) },
    secrets: {
      async read() {
        if (box.locked) throw new Error('locked')
        return box.saved
      },
      async write(server) {
        box.saved = server
        box.locked = false
      },
    },
    phase: { current: () => 'active', onChange: () => () => {} },
  }
  let notifications = off
  const heard = new Set<() => void>()
  const turn = async (state: PushStatus['state']) => {
    notifications = { state, message: '' }
    for (const fn of heard) fn()
    return notifications
  }
  const media = { cancelUpload: mock(() => {}), discard: mock(() => {}) }
  const copied: string[] = []
  const viewer = { close: mock(() => {}) }
  const device = {
    ports,
    media,
    viewer,
    scan,
    copy: (text: string) => void copied.push(text),
    push: {
      start: () => () => {}, setReady: () => {}, showChat: () => {}, enable: () => turn('on'), disable: () => turn('off'), status: () => notifications,
      subscribe: (fn: () => void) => {
        heard.add(fn)
        return () => void heard.delete(fn)
      },
      forget: async () => {
        pushed.push(`forget with ${box.saved?.token}`)
        return off
      },
      restore: () => void pushed.push(`restore with ${box.saved?.token}`),
    },
    usePush: (next: PushScreen) => void (screen = next),
  } as unknown as Device
  const navigation = createNavigationContainerRef<Routes>()
  const root: Node = { type: 'root', props: {}, children: [] }
  const errors: unknown[] = []
  const failed = (error: unknown) => errors.push(error)
  const fiber = reconciler.createContainer(root, 1, null, false, null, '', failed, failed, failed, null)
  const show = (element: ReactNode) => {
    reconciler.updateContainerSync(element, fiber, null, null)
    reconciler.flushSyncWork()
    reconciler.flushPassiveEffects()
  }
  const mount = async () => {
    show(<App device={device} navigation={navigation} useLinks={useLinks} />)
    await wait()
  }
  open.push(() => {
    show(null)
    expect(errors).toEqual([])
  })
  await mount()

  const top = () => {
    const screens = every(root).filter(node => node.type === 'Screen')
    return every(screens.at(-1) ?? root)
  }
  const button = (label: string) => top().find(node => node.type === 'Accessible' && node.props.label === label && node.props.role === 'button')
  return {
    box, kv, ports, requests, pushed, answer, media, viewer, navigation, copied,
    push: () => screen,
    pairs: () => requests.filter(request => request.url.endsWith('/api/pair')).map(({ url, body }) => ({ url, code: JSON.parse(body as string).code })),
    touched: (origin: string) => requests.some(request => request.url.startsWith(origin)),
    async link(...urls: string[]) {
      for (const url of urls) for (const fn of [...listeners]) fn(url)
      await wait()
    },
    async remount() {
      show(null)
      await mount()
    },
    async tap(label: string) {
      const found = button(label)
      if (!found) throw new Error(`No button ${label} in ${top().filter(node => node.props.role === 'button').map(node => node.props.label)}`)
      for (const node of every(found)) for (const one of node.props.gestureRecognizers ?? []) one.onTap?.()
      await wait()
    },
    async type(placeholder: string, text: string) {
      top().find(node => node.type === 'TextInput' && node.props.placeholder === placeholder)!.props.onTextChanged({ text })
      await wait()
    },
    has: (label: string) => button(label) !== undefined,
    off: (label: string) => button(label)?.props.disabled === true,
    fields: () => top().filter(node => node.type === 'TextInput').map(node => node.props.defaultValue),
    reads: (text: string) => top().some(node => node.type === 'RichText' && node.props.runs[0].text === text),
    says: (text: string) => top().some(node => node.type === 'Text' && node.props.children === text),
    chat: () => every(root).find(node => node.type === 'ChatScreen'),
    async tapPush(session: string | null) {
      screen.open(session)
      await wait()
    },
    list: () => every(root).find(node => node.type === 'Screen' && node.props.name === 'Chats'),
    screens: () => every(root).filter(node => node.type === 'Screen').map(node => node.props.name),
  }
}

describe('a pairing that cannot be read', () => {
  test('is not taken for a phone without a server, and Try again opens the app', async () => {
    const p = await start(HOME, [], { locked: true })
    expect(p.has('Connect')).toBe(false)
    await p.tap('Try again')
    expect(p.has('Try again')).toBe(true)
    p.box.locked = false
    await p.tap('Try again')
    expect(p.screens()).toEqual(['Chats'])
    expect(p.kv.has('outbox.work')).toBe(true)
  })

  test('Pair again deletes what the old server left here', async () => {
    const p = await start(HOME, [], { locked: true })
    await p.tap('Pair again')
    expect(p.has('Connect')).toBe(true)
    expect(p.box.saved).toBeNull()
    expect(p.kv.has('outbox.work')).toBe(false)
  })
})

describe("what's new", () => {
  const NOTICE = "Beast was updated, see what's new"

  test('is announced after an update until it was opened', async () => {
    const p = await start(HOME)
    await p.tap(NOTICE)
    expect(p.screens()).toEqual(['Chats', 'WhatsNew'])
    p.navigation.goBack()
    await wait()
    expect(p.has(NOTICE)).toBe(false)
    await p.remount()
    expect(p.has(NOTICE)).toBe(false)
    p.navigation.navigate('Settings')
    await wait()
    expect(p.has("What's new")).toBe(true)
  })

  test('can be hidden without opening it', async () => {
    const p = await start(HOME)
    await p.tap("Hide what's new")
    expect([p.has(NOTICE), p.screens()]).toEqual([false, ['Chats']])
  })

  test('is not announced on a phone that was just paired for the first time', async () => {
    const p = await start(null, [linkTo(NEW)])
    await gap()
    await p.tap('Connect')
    expect([p.has('Settings'), p.has(NOTICE)]).toEqual([true, false])
  })
})

describe('settings', () => {
  test('notifications are a switch that follows the state of the phone', async () => {
    const p = await start(HOME)
    p.navigation.navigate('Settings')
    await wait()
    await p.tap('Notifications, off')
    expect(p.has('Notifications, on')).toBe(true)
    await p.tap('Notifications, on')
    expect(p.has('Notifications, off')).toBe(true)
  })

  test('auto-send after dictation is a switch that says and keeps its state', async () => {
    const p = await start(HOME)
    p.navigation.navigate('Settings')
    await wait()
    await p.tap('Auto-send after dictation, off')
    expect([p.has('Auto-send after dictation, on'), autoSends(p.ports.kv)]).toEqual([true, true])
    await p.tap('Auto-send after dictation, on')
    expect([p.has('Auto-send after dictation, off'), autoSends(p.ports.kv)]).toEqual([true, false])
  })
})

describe('a file of a chat', () => {
  test('a second tap on a path does not open a second sheet, and Close leaves it', async () => {
    const p = await start(HOME)
    p.navigation.navigate('File', { path: '/home/demo/Downloads/a.txt' })
    p.navigation.navigate('File', { path: '/home/demo/Downloads/a.txt' })
    await wait()
    expect(p.screens()).toEqual(['Chats', 'File'])
    expect(p.says('a.txt')).toBe(true)
    p.navigation.goBack()
    await wait()
    expect(p.screens()).toEqual(['Chats'])
  })
})

describe('the menu of a pull request', () => {
  const LINK = 'https://github.com/acme/shop/pull/12'
  const held = async (link: string, reply?: [number, object]) => {
    const p = await start(HOME, [], { pull: reply })
    p.navigation.navigate('Link', { link })
    await wait()
    return p
  }
  const asked = (p: Awaited<ReturnType<typeof held>>) => p.requests.filter(({ url }) => url.includes('/api/pull')).map(({ url }) => url)

  test('shows its state, title and author above the actions', async () => {
    const p = await held(LINK, [200, { repo: 'acme/shop', number: 12, title: 'Add a card', author: 'ann', state: 'merged' }])
    for (const text of ['acme/shop #12', 'Merged', 'Add a card', 'by ann', LINK, 'Open', 'Copy link', 'Share']) expect(p.says(text) || p.has(text)).toBe(true)
    expect(asked(p)).toEqual([`${HOME.url}/api/pull?repo=acme%2Fshop&number=12`])
  })

  test('is the plain menu when the server has no access, and another link asks nothing', async () => {
    const p = await held(LINK, [404, { error: 'no pull request' }])
    expect(p.says(LINK)).toBe(true)
    expect(p.says('acme/shop #12')).toBe(false)
    expect(asked(p)).toHaveLength(1)
    expect(asked(await held('https://github.com/acme/shop/issues/12'))).toEqual([])
  })
})

describe('the menu of a picture', () => {
  const ACTIONS = ['Copy picture', 'Copy link', 'Copy path', 'Save', 'Share']
  const held = async (link: string) => {
    const p = await start(HOME)
    p.navigation.navigate('Link', { link, tile: true })
    await wait()
    return p
  }

  test('offers all five for a picture and no Copy picture for a video', async () => {
    const picture = await held('/home/demo/Downloads/a.png')
    expect(ACTIONS.filter(picture.has)).toEqual(ACTIONS)
    const video = await held('/home/demo/Downloads/a.mp4')
    expect(ACTIONS.filter(video.has)).toEqual(ACTIONS.slice(1))
  })

  test('copies the path or the address of the file without the token, and closes', async () => {
    const p = await held('/home/demo/Downloads/a.png')
    await p.tap('Copy link')
    expect(p.screens()).toEqual(['Chats'])
    p.navigation.navigate('Link', { link: '/home/demo/Downloads/a.png', tile: true })
    await wait()
    await p.tap('Copy path')
    expect(p.copied).toEqual([fileLink(HOME, { path: '/home/demo/Downloads/a.png' }), '/home/demo/Downloads/a.png'])
    expect(p.copied[0]).not.toContain(HOME.token + '&')
    expect(p.copied[0]).not.toContain('token')
  })

  test('has no address for a path under a home that is not known yet', async () => {
    const p = await held('~/Downloads/a.png')
    expect(p.has('Copy link')).toBe(false)
  })

  test('says when a picture could not be copied or shared', async () => {
    const p = await held('/home/demo/Downloads/a.png')
    await p.tap('Copy picture')
    expect(p.says("Couldn't copy the picture")).toBe(true)
    await p.tap('Share')
    expect(p.says("Couldn't share it")).toBe(true)
    expect(p.screens()).toEqual(['Chats', 'Link'])
  })
})

describe('a tap on a notification', () => {
  test('changes only what is above the list, because iOS leaves a dead screen when the first one is replaced', async () => {
    const p = await start(HOME)
    const list = p.list()
    p.navigation.navigate('Chat', { name: 'one' })
    p.navigation.navigate('Menu', { name: 'one' })
    await wait()
    await p.tapPush('two')
    expect(p.screens()).toEqual(['Chats', 'Chat'])
    expect(p.navigation.getCurrentRoute()?.params).toEqual({ name: 'two' })
    expect(p.list()).toBe(list)
    await p.tapPush(null)
    expect(p.screens()).toEqual(['Chats'])
    expect(p.list()).toBe(list)
  })

  const inChat = async () => {
    const p = await start(HOME)
    p.navigation.navigate('Chat', { name: 'one' })
    await wait()
    return p
  }

  test('for the chat already open changes nothing', async () => {
    const p = await inChat()
    const chat = p.chat()
    const route = p.navigation.getCurrentRoute()
    p.viewer.close.mockClear()
    await p.tapPush('one')
    expect(p.chat()).toBe(chat)
    expect(p.navigation.getCurrentRoute()).toBe(route!)
    expect(p.viewer.close).toHaveBeenCalledTimes(1)
  })

  test('for a chat that is covered closes what is above it and keeps the chat', async () => {
    const covers: ((p: Awaited<ReturnType<typeof inChat>>) => void)[] = [
      (p) => p.navigation.navigate('Menu', { name: 'one' }),
      (p) => p.navigation.navigate('Link', { link: 'https://example.com' }),
      (p) => p.navigation.navigate('File', { path: '/home/demo/Downloads/a.txt' }),
      (p) => p.navigation.navigate('Plan', { id: 'shop', chat: 'one' }),
      (p) => p.navigation.navigate('Questions', { id: 'shop', chat: 'one' }),
    ]
    for (const cover of covers) {
      const p = await inChat()
      const chat = p.chat()
      cover(p)
      await wait()
      await p.tapPush('one')
      expect(p.screens()).toEqual(['Chats', 'Chat'])
      expect(p.chat()).toBe(chat)
    }
  })

  test('leaves the sign-in of that chat open, because the typed code would be lost', async () => {
    const p = await inChat()
    p.navigation.navigate('SignIn', { account: 'work', chat: 'one' })
    await wait()
    await p.tapPush('one')
    expect(p.screens()).toEqual(['Chats', 'Chat', 'SignIn'])
    await p.tapPush('two')
    expect(p.screens()).toEqual(['Chats', 'Chat'])
    expect(p.navigation.getCurrentRoute()?.params).toEqual({ name: 'two' })
  })
})

describe('the chat the phone does not ring for', () => {
  test('stays through its link menu, plan and questions, and is cleared at the list', async () => {
    const p = await start(HOME)
    const go = async (move: () => void) => {
      move()
      await wait()
      return p.push().chat
    }
    expect(await go(() => p.navigation.navigate('Chat', { name: 'one' }))).toBe('one')
    expect(await go(() => p.navigation.navigate('Link', { link: 'https://example.com' }))).toBe('one')
    expect(await go(() => p.navigation.goBack())).toBe('one')
    expect(await go(() => p.navigation.navigate('Plan', { id: 'shop', chat: 'one' }))).toBe('one')
    expect(await go(() => p.navigation.navigate('Questions', { id: 'shop' }))).toBe('one')
    expect(await go(() => p.navigation.goBack())).toBe('one')
    expect(await go(() => p.navigation.goBack())).toBe('one')
    expect(await go(() => p.navigation.goBack())).toBe(null)
    expect(await go(() => p.navigation.navigate('Plan', { id: 'shop' }))).toBe(null)
    expect(await go(() => p.navigation.navigate('Questions', { id: 'shop', chat: 'two' }))).toBe('two')
    expect(await go(() => p.navigation.goBack())).toBe(null)
  })
})

describe('a phone registers for notifications', () => {
  const events = `event: state\ndata: ${JSON.stringify({ seq: 1, host: {}, settings: {}, projects: [], runtime: { ts: 1, sessions: [] }, claude: {} })}\n\n`

  test('only after a server that takes this app answered', async () => {
    expect((await start(HOME)).push()).toMatchObject({ ready: true, supported: false })
    expect((await start(HOME, [], { events })).push()).toMatchObject({ ready: true, supported: true })
  })

  test('never with a server the app is too old for', async () => {
    expect((await start(HOME, [], { apiMin: 1000, events })).push()).toMatchObject({ ready: true, supported: false })
  })
})

describe('a phone that is not paired', () => {
  test('a cold start with a link fills Connect, sends nothing by itself, and one tap connects', async () => {
    const p = await start(null, [linkTo(NEW)])
    expect(p.fields()).toEqual([NEW, 'ABCD-2345'])
    expect(p.reads(NEW)).toBe(true)
    expect(p.off('Connect')).toBe(true)
    await gap()
    expect(p.off('Connect')).toBe(false)
    expect(p.requests).toEqual([])
    await p.tap('Connect')
    expect(p.pairs()).toEqual([{ url: `${NEW}/api/pair`, code: 'ABCD-2345' }])
    expect(p.box.saved?.url).toBe(NEW)
    expect(p.screens()).toEqual(['Chats'])
  })

  test('the link of the cold start does not come back after it was used or after a remount', async () => {
    const p = await start(null, [linkTo(NEW)])
    await gap()
    await p.tap('Connect')
    await p.remount()
    expect(p.screens()).toEqual(['Chats'])
    p.box.saved = null
    await p.remount()
    expect(p.fields()).toEqual(['', ''])
  })

  test('the link of the cold start does not come back after a disconnect', async () => {
    const p = await start(null, [linkTo(NEW)])
    await gap()
    await p.tap('Connect')
    p.navigation.navigate('Settings')
    await wait()
    await p.tap('Disconnect')
    await p.tap('Delete and disconnect')
    expect(p.box.saved).toBeNull()
    expect(p.fields()).toEqual(['', ''])
    const removed = p.requests.filter(request => request.url === `${NEW}/api/pair/remove`)
    expect(removed.map(({ body, headers }) => [body, headers?.authorization])).toEqual([['{"id":"new"}', 'Bearer new']])
  })

  test('a link changes the fields of an open Connect and guards the button for a moment', async () => {
    const p = await start(null)
    await p.type('Address', 'typed.ts.net')
    await p.type('Pairing code', 'typed')
    expect(p.off('Connect')).toBe(false)
    await p.link(linkTo(NEW))
    expect(p.fields()).toEqual([NEW, 'ABCD-2345'])
    expect(p.off('Connect')).toBe(true)
    await p.link('beastdash://pair?address=http%3A%2F%2Fevil.com&code=ABCD-2345')
    expect(p.fields()).toEqual([NEW, 'ABCD-2345'])
    await p.type('Address', 'https://mine.ts.net')
    expect(p.reads(NEW)).toBe(false)
    await p.link(linkTo(NEW))
    expect(p.fields()).toEqual([NEW, 'ABCD-2345'])
    expect(p.requests).toEqual([])
  })

  test('the QR code of the dashboard fills the fields, sends nothing by itself, and one tap connects', async () => {
    const p = await start(null, [], { scan: async () => linkTo(NEW) })
    await p.tap('Scan QR code')
    expect(p.fields()).toEqual([NEW, 'ABCD-2345'])
    expect(p.reads(NEW)).toBe(true)
    expect(p.requests).toEqual([])
    await gap()
    await p.tap('Connect')
    expect(p.pairs()).toEqual([{ url: `${NEW}/api/pair`, code: 'ABCD-2345' }])
    expect(p.box.saved?.url).toBe(NEW)
  })

  test('another QR code, a closed scanner and a refused camera keep what was typed', async () => {
    let scan = async (): Promise<string | undefined> => 'https://example.com'
    const p = await start(null, [], { scan: () => scan() })
    await p.type('Address', 'typed.ts.net')
    await p.type('Pairing code', 'typed')
    await p.tap('Scan QR code')
    expect(p.says('This is not the QR code for connecting a phone. Open Connect a phone on the dashboard and scan the code there.')).toBe(true)
    scan = async () => undefined
    await p.tap('Scan QR code')
    expect(p.says('This is not the QR code for connecting a phone. Open Connect a phone on the dashboard and scan the code there.')).toBe(false)
    scan = () => Promise.reject(new Error('Camera not allowed'))
    await p.tap('Scan QR code')
    expect(p.says('The camera could not be opened. Allow it for Beast Dash in the settings of the phone, or enter the address and the code.')).toBe(true)
    expect(p.off('Scan QR code')).toBe(false)
    expect(p.off('Connect')).toBe(false)
    expect(p.requests).toEqual([])
  })

  test('a link during a pairing request changes nothing', async () => {
    const p = await start(null, [linkTo(NEW)])
    const reply = Promise.withResolvers<[number, object]>()
    p.answer.pair = () => reply.promise
    await gap()
    await p.tap('Connect')
    await p.link(linkTo('https://evil.com', 'EVEL-2222'))
    expect(p.fields()).toEqual([NEW, 'ABCD-2345'])
    expect(p.has('Connecting…')).toBe(true)
    reply.resolve([400, { ok: false }])
    await wait()
    expect(p.says('Wrong or expired code.')).toBe(true)
    expect(p.fields()).toEqual([NEW, 'ABCD-2345'])
    expect(p.touched('https://evil.com')).toBe(false)
  })

  test('a phone the server removed gets Connect with the link', async () => {
    const p = await start({ ...HOME, token: 'revoked' }, [linkTo(NEW)])
    expect(p.fields()).toEqual([NEW, 'ABCD-2345'])
    expect(p.has('Try again')).toBe(true)
    expect(p.box.saved?.url).toBe(HOME.url)
  })

  test('a phone the server removed leaves nothing of it when it pairs with another one', async () => {
    const p = await start({ ...HOME, token: 'revoked' }, [linkTo(NEW)])
    expect(p.kv.get('outbox.work')).toBe(DRAFT)
    await gap()
    await p.tap('Connect')
    expect(p.box.saved).toMatchObject({ url: NEW, token: 'new' })
    expect(p.screens()).toEqual(['Chats'])
    expect(p.kv.has('outbox.work')).toBe(false)
  })

  test('a phone the server removed keeps its drafts when it pairs with it again', async () => {
    const p = await start({ ...HOME, token: 'revoked' }, [linkTo(HOME.url)])
    await gap()
    await p.tap('Connect')
    expect(p.box.saved).toMatchObject({ url: HOME.url, token: 'new' })
    expect(p.kv.get('outbox.work')).toBe(DRAFT)
  })
})

describe('a phone that is paired', () => {
  const inChat = async () => {
    const p = await start(HOME)
    p.navigation.navigate('Chat', { name: 'work' })
    await wait()
    return p
  }

  test('asks with the new address, and No changes nothing in the open chat', async () => {
    const p = await inChat()
    const chat = p.chat()
    const { attachments, outbox } = chat!.props
    attachments.add([{ uri: 'file:///a.png', name: 'a.png', size: 1e9, mime: 'image/png' }])
    await p.link(linkTo(NEW))
    expect(p.reads(NEW)).toBe(true)
    expect(p.reads(HOME.url)).toBe(true)
    expect(p.fields()).toEqual([])
    await p.tap('No')
    expect(p.navigation.getCurrentRoute()).toMatchObject({ name: 'Chat', params: { name: 'work' } })
    expect(p.chat()).toBe(chat)
    expect(attachments.list()).toHaveLength(1)
    expect(outbox.draft('work')).toBe('half a message')
    expect(p.box.saved).toEqual(HOME)
    expect(p.touched(NEW)).toBe(false)
    expect(p.pushed).toEqual([])
    expect(p.media.discard).not.toHaveBeenCalled()
  })

  test('the same link delivered twice asks once, and can ask again after No', async () => {
    const p = await inChat()
    await p.link(linkTo(NEW), linkTo(NEW))
    expect(p.screens()).toEqual(['Chats', 'Chat', 'Pair'])
    await p.tap('No')
    expect(p.screens()).toEqual(['Chats', 'Chat'])
    await p.link(linkTo(NEW))
    expect(p.screens()).toEqual(['Chats', 'Chat', 'Pair'])
  })

  test('a cold start with a link asks once and No is final', async () => {
    const p = await start(HOME, [linkTo(NEW)])
    expect(p.screens()).toEqual(['Chats', 'Pair'])
    await p.tap('No')
    expect(p.screens()).toEqual(['Chats'])
    await p.remount()
    expect(p.screens()).toEqual(['Chats'])
  })

  test('Yes keeps the old server until pairing worked, and Cancel goes back', async () => {
    const p = await inChat()
    const chat = p.chat()
    await p.link(linkTo(NEW))
    await gap()
    await p.tap('Yes, continue')
    expect(p.fields()).toEqual([NEW, 'ABCD-2345'])
    expect(p.touched(NEW)).toBe(false)
    p.answer.pair = async () => [400, { ok: false }]
    await gap()
    await p.tap('Connect')
    expect(p.says('Wrong or expired code.')).toBe(true)
    expect(p.box.saved).toEqual(HOME)
    expect(p.pushed).toEqual([])
    await p.tap('Cancel')
    expect(p.chat()).toBe(chat)
    expect(p.kv.get('outbox.work')).toBe(DRAFT)
  })

  test('a pairing that works moves the phone and leaves nothing of the old server', async () => {
    const p = await inChat()
    await p.link(linkTo(NEW))
    await gap()
    await p.tap('Yes, continue')
    await gap()
    await p.tap('Connect')
    expect(p.pushed).toEqual(['forget with home'])
    expect(p.box.saved).toMatchObject({ url: NEW, token: 'new' })
    expect(p.screens()).toEqual(['Chats'])
    expect(p.kv.has('outbox.work')).toBe(false)
  })

  test('Cancel during the request keeps the old server when the answer comes', async () => {
    const p = await inChat()
    const reply = Promise.withResolvers<[number, object]>()
    p.answer.pair = () => reply.promise
    await p.link(linkTo(NEW))
    await gap()
    await p.tap('Yes, continue')
    await gap()
    await p.tap('Connect')
    await p.tap('Cancel')
    reply.resolve([200, { ok: true, id: 'new', token: 'new' }])
    await wait()
    expect(p.box.saved).toEqual(HOME)
    expect(p.pushed).toEqual([])
    expect(p.screens()).toEqual(['Chats', 'Chat'])
    expect(p.kv.get('outbox.work')).toBe(DRAFT)
  })

  test('another link after Yes asks again, and Yes is off for a moment', async () => {
    const p = await inChat()
    await p.link(linkTo(NEW))
    await gap()
    await p.tap('Yes, continue')
    await p.link(linkTo('https://evil.com'))
    expect(p.reads('https://evil.com')).toBe(true)
    expect(p.fields()).toEqual([])
    expect(p.off('Yes, continue')).toBe(true)
    await p.tap('Yes, continue')
    expect(p.fields()).toEqual([])
    expect(p.screens()).toEqual(['Chats', 'Chat', 'Pair'])
  })

  test('pairing again with the same server keeps drafts, attachments and push', async () => {
    const p = await inChat()
    const { attachments } = p.chat()!.props
    attachments.add([{ uri: 'file:///a.png', name: 'a.png', size: 1e9, mime: 'image/png' }])
    await p.link(linkTo(HOME.url))
    expect(p.says('Pair this phone again?')).toBe(true)
    await gap()
    await p.tap('Yes, continue')
    await gap()
    await p.tap('Connect')
    expect(p.box.saved).toMatchObject({ url: HOME.url, token: 'new' })
    expect(p.pushed).toEqual([])
    expect(p.screens()).toEqual(['Chats'])
    p.navigation.navigate('Chat', { name: 'work' })
    await wait()
    expect(p.chat()!.props.attachments.list()).toHaveLength(1)
    expect(p.chat()!.props.outbox.draft('work')).toBe('half a message')
    expect(p.chat()!.props.server.token).toBe('new')
  })
})

describe('the demo', () => {
  test('a link asks before the demo is left, and Yes opens Connect with it', async () => {
    const p = await start(null)
    await p.tap('Try the demo')
    expect(p.screens()).toEqual(['Chats'])
    await p.link(linkTo(NEW))
    expect(p.says('Leave the demo?')).toBe(true)
    await p.tap('No')
    expect(p.screens()).toEqual(['Chats'])
    await p.link(linkTo(NEW))
    await gap()
    await p.tap('Yes, leave the demo')
    expect(p.fields()).toEqual([NEW, 'ABCD-2345'])
    expect(p.requests).toEqual([])
    await p.tap('Try the demo')
    expect(p.screens()).toEqual(['Chats'])
  })
})

test('the code is never stored', async () => {
  const p = await start(null, [linkTo(NEW)])
  await gap()
  await p.tap('Connect')
  expect(JSON.stringify([...p.kv, p.box.saved])).not.toContain('ABCD')
})
