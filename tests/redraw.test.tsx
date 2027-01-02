import { afterEach, describe, expect, mock, test } from 'bun:test'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createElement, Profiler, type ComponentProps, type ReactNode } from 'react'
import type { Session } from '../src/core/contract'

type Node = { type: string; props: Record<string, any>; children: Node[] }

mock.module('nitro-ui-core', () => ({ Platform: { OS: 'ios' } }))
mock.module('nitro-ui-glass', () => ({ isLiquidGlassSupported: false, LiquidGlassContainerView: 'View', LiquidGlassView: 'View' }))
mock.module('nitro-links', () => ({ Linking: {} }))
mock.module('app-bdtext', () => ({ RichText: 'RichText' }))
mock.module('app-bdchrome', () => ({
  Accessible: 'Accessible', Dots: 'Dots', PasteButton: 'PasteButton', Shimmer: 'Shimmer', ShowPage: 'ShowPage', Spinner: 'Spinner', Wave: 'Wave',
  BDChrome: { osVersion: () => 26, fontScale: () => 1, reduceMotion: () => false, reduceTransparency: () => false, haptic: () => {}, caretToEnd: () => {}, acceptPaste: () => {}, finishComposing: () => {} },
}))
let focused = true
const focusListeners = new Set<() => void>()
const navigation = { isFocused: () => focused, addListener: (_: string, fn: () => void) => { focusListeners.add(fn); return () => void focusListeners.delete(fn) } }
mock.module('nitro-ui-navigation', () => ({ useNavigation: () => navigation }))
mock.module('nitro-ui-renderer/hybrids', () => ({ ImageFactory: {}, ImageLoader: class {} }))
mock.module('nitro-ui-renderer', () => ({
  AnimationCurve: {}, Application: { state: 'active', addOnStateChangedListener: () => ({ remove: () => {} }) }, processColor: () => 0, GestureRecognizerState: { Began: 'began' }, Keyboard: { dismiss: () => {} }, ListDataSource: class { items: unknown[] = []; replaceData(items: unknown[]) { this.items = items } },
  Image: 'Image', List: 'List', ScrollView: 'ScrollView', ScrollViewContent: 'ScrollViewContent', Text: 'Text', TextInput: 'TextInput', View: 'View',
  LongPressGestureRecognizer: class {}, TapGestureRecognizer: class {}, PanGestureRecognizer: class {},
  useKeyboardInset: () => 0, useSafeAreaInsets: () => ({ top: 59, right: 0, bottom: 34, left: 0 }), useViewSize: () => ({ ref: () => {}, size: { width: 390, height: 60 } }),
  useWindowScene: () => ({ windows: [{ screen: { size: { width: 390, height: 800 } } }] }),
}))

const { ChatScreen } = await import('../src/ui/ChatScreen')
const { Home } = await import('../src/ui/Home')
const { Dots, Shown } = await import('../src/ui/signal')
const { createFinds } = await import('../src/core/find')
const fromRenderer = createRequire(realpathSync(new URL('../node_modules/nitro-ui-renderer/package.json', import.meta.url).pathname))
const createReconciler = fromRenderer('react-reconciler')

const put = (parent: Node, child: Node, before?: Node) => {
  const others = parent.children.filter(node => node !== child)
  others.splice(before ? others.indexOf(before) : others.length, 0, child)
  parent.children = others
}
const drop = (parent: Node, child: Node) => {
  parent.children = parent.children.filter(node => node !== child)
}
const nothing = () => {}
const view = { text: '', setText: () => {}, blur: () => true, focus: () => {}, getFrameInWindow: () => ({ x: 0, y: 0, width: 390, height: 700 }), animate: () => ({ startAnimation: nothing }), animateSpring: () => ({ startAnimation: nothing }), setScale: nothing, setTranslation: nothing }
const reconciler = createReconciler({
  supportsMutation: true, supportsMicrotasks: true, isPrimaryRenderer: true, noTimeout: -1, NotPendingTransition: null, HostTransitionContext: { $$typeof: Symbol.for('react.context'), _currentValue: null, _currentValue2: null },
  createInstance: (type: string, props: Node['props']): Node => ({ type, props, children: [] }),
  shouldSetTextContent: (type: string) => type === 'Text',
  appendInitialChild: put, appendChild: put, appendChildToContainer: put, insertBefore: put, insertInContainerBefore: put,
  removeChild: drop, removeChildFromContainer: drop,
  clearContainer: (root: Node) => { root.children = [] },
  commitUpdate: (node: Node, _type: string, _before: unknown, props: Node['props']) => { node.props = props },
  finalizeInitialChildren: () => false, getRootHostContext: () => ({}), getChildHostContext: (parent: unknown) => parent,
  getPublicInstance: () => view,
  prepareForCommit: () => null, resetAfterCommit: nothing, detachDeletedInstance: nothing, preparePortalMount: nothing,
  scheduleTimeout: setTimeout, cancelTimeout: clearTimeout, scheduleMicrotask: queueMicrotask,
  setCurrentUpdatePriority: nothing, getCurrentUpdatePriority: () => 2, resolveUpdatePriority: () => 2,
  shouldAttemptEagerTransition: () => false, trackSchedulerEvent: nothing, resolveEventTimeStamp: () => -1.1, resolveEventType: () => null, requestPostPaintCallback: nothing,
  maySuspendCommit: () => false, preloadInstance: () => true, startSuspendingCommit: nothing, suspendInstance: nothing, waitForCommitToBeReady: () => null,
})

const every = (node: Node): Node[] => [node, ...node.children.flatMap(every)]

const open: (() => void)[] = []
afterEach(() => {
  for (const close of open.splice(0)) close()
  focused = true
})

function mount(element: ReactNode) {
  let renders = 0
  const root: Node = { type: 'root', props: {}, children: [] }
  const fiber = reconciler.createContainer(root, 1, null, false, null, '', console.error, console.error, console.error, null)
  const flush = () => {
    reconciler.flushSyncWork()
    reconciler.flushPassiveEffects()
    reconciler.flushSyncWork()
  }
  const show = (next: ReactNode) => {
    reconciler.updateContainerSync(next === null ? null : createElement(Profiler, { id: 'screen', onRender: () => void (renders += 1) }, next), fiber, null, null)
    flush()
  }
  open.push(() => show(null))
  show(element)
  return {
    flush,
    show,
    nodes: () => every(root),
    counted(work: () => void) {
      renders = 0
      work()
      return renders
    },
  }
}

const S = 'claude-mine'
const chat = (name: string, state: string, more = {}) => ({ name, claude: { mode: 'chat', account: 'personal', state, since: 1, ...more } }) as unknown as Session

function dashboard() {
  const listeners = new Set<() => void>()
  const subscribe = (fn: () => void) => {
    listeners.add(fn)
    return () => void listeners.delete(fn)
  }
  const mine = chat(S, 'idle', { title: 'Mine' })
  let sessions = [mine, chat('claude-other', 'idle', { title: 'Other' })]
  let state = { seq: 0, projects: [], settings: {}, host: { accounts: [] }, claude: {}, runtime: { sessions } }
  const patch = (more = {}) => {
    state = { ...state, ...more, seq: state.seq + 1 }
    for (const listener of [...listeners]) listener()
  }
  return {
    connection: { subscribe, subscribeStats: () => nothing, sessions: () => sessions, state: () => state, link: () => 'live', slow: () => false, savedAt: () => null, stats: () => null, history: () => null, retry: nothing },
    patch,
    other(value: string, more = {}) {
      sessions = [mine, chat('claude-other', value, { title: 'Other', ...more })]
      patch({ runtime: { sessions } })
    },
  }
}

const quiet = () => nothing
const noPlans = { subscribe: quiet, list: () => null, error: () => null, answered: () => 0 }

function chatScreen(dash: ReturnType<typeof dashboard>) {
  const state = { name: S, link: 'live', connected: true, loaded: true, savedAt: null, caughtUp: true, slow: false, error: null, older: 'none', live: null, working: false, background: null, tasks: [], asks: [], queued: [], outbox: [], turns: [] }
  const props = {
    name: S, ports: {}, server: { url: 'https://beast.invalid', token: '' }, api: {}, asks: {}, media: {}, copy: nothing,
    connection: dash.connection, plans: noPlans,
    chat: { subscribe: quiet, state: () => state, open: nothing, close: nothing },
    outbox: { draft: () => '', setDraft: nothing, subscribe: quiet, items: () => [] },
    attachments: { subscribe: quiet, list: () => nothingAttached, waiting: () => false },
    dictation: { subscribe: quiet, onDelivered: quiet, state: () => idle, interrupt: async () => {} },
    finds: createFinds(), onTitle: nothing, onBack: nothing, onMenu: nothing, onNext: nothing, onQuestions: nothing,
  } as unknown as ComponentProps<typeof ChatScreen>
  return mount(<ChatScreen {...props} />)
}
const nothingAttached: never[] = []
const idle = { phase: 'idle', startedAt: null, note: null, error: null, canRetry: false }

function home(dash: ReturnType<typeof dashboard>, tab: string) {
  const props = {
    connection: dash.connection, plans: noPlans, kv: { get: () => tab, set: nothing }, server: { url: 'https://beast.invalid', token: '' }, api: {},
    news: { subscribe: quiet, unread: () => false }, updates: { subscribe: quiet, status: () => none }, onBackTo: nothing,
  } as unknown as ComponentProps<typeof Home>
  const screen = mount(<Home {...props} />)
  const list = () => screen.nodes().find(node => node.type === 'List')!.props.dataSource.items as { key: string; data: { word?: string } }[]
  return {
    ...screen,
    list,
    cover(covered: boolean) {
      focused = !covered
      for (const listener of [...focusListeners]) listener()
      screen.flush()
    },
  }
}
const none = { kind: 'none' }

const patches = (screen: { counted(work: () => void): number; flush(): void }, work: (i: number) => void) =>
  screen.counted(() => {
    for (let i = 0; i < 27; i++) {
      work(i)
      screen.flush()
    }
  })

describe('screens redraw only for what they show', () => {
  test('the working dots move only where somebody sees them', () => {
    const { setInterval: every, clearInterval: cancel } = globalThis
    const loops = new Set<unknown>()
    globalThis.setInterval = ((run: () => void, ms: number) => {
      const loop = every(run, ms)
      loops.add(loop)
      return loop
    }) as typeof setInterval
    globalThis.clearInterval = ((loop: ReturnType<typeof setInterval>) => {
      loops.delete(loop)
      cancel(loop)
    }) as typeof clearInterval
    const dots = (shown: boolean) => <Shown.Provider value={shown}><Dots tint="#fff" size={4} still={false} /></Shown.Provider>
    const screen = mount(dots(true))
    expect(loops.size).toBe(1)
    screen.show(dots(false))
    expect(loops.size).toBe(0)
    screen.show(dots(true))
    expect(loops.size).toBe(1)
    screen.show(null)
    Object.assign(globalThis, { setInterval: every, clearInterval: cancel })
  })

  test('an open chat stays still while another chat works', () => {
    const dash = dashboard()
    const screen = chatScreen(dash)
    expect(patches(screen, (i) => dash.other('working', { lastMessage: `more ${i}` }))).toBe(0)
    expect(screen.counted(() => {
      dash.other('permission')
      screen.flush()
    })).toBeGreaterThan(0)
  })

  for (const tab of ['chats', 'overview']) {
    test(`a covered ${tab} tab stays still and is fresh when uncovered`, () => {
      const dash = dashboard()
      const screen = home(dash, tab)
      screen.cover(true)
      expect(patches(screen, (i) => dash.other('working', { lastMessage: `more ${i}` }))).toBe(0)
      dash.other('permission')
      screen.cover(false)
      expect(screen.list().find(item => item.key.endsWith('claude-other'))!.data.word).toBe('Allow')
    })

    test(`the shown ${tab} tab follows a chat that starts to work`, () => {
      const dash = dashboard()
      const screen = home(dash, tab)
      dash.other('working')
      screen.flush()
      expect(screen.list().find(item => item.key.endsWith('claude-other'))!.data.word).toBe('Working')
    })
  }
})
