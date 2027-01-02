import { afterEach, beforeEach, describe, expect, jest, mock, test } from 'bun:test'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { ComponentProps, ReactNode } from 'react'
import { createAttachments, type Attachment } from '../src/core/attachments'
import type { PlanTurned } from '../src/core/plans'
import type { ChatState, OutboxItem, Server } from '../src/core/contract'
import { createFinds } from '../src/core/find'
import type { SendAgain } from '../src/core/signin'
import type { RowActions } from '../src/ui/rows/actions'

type Node = { type: string; props: Record<string, any>; children: Node[] }

class Tap {
  onTap?: () => void
}
class Hold {
  onLongPress?: (event: { state: string }, view: unknown) => void
}

globalThis.requestAnimationFrame = (run) => Number(setTimeout(run, 1))
globalThis.cancelAnimationFrame = clearTimeout

const haptic = mock((_: string) => {})
const dismiss = mock(() => {})
const blur = mock(() => true)
let capsuleWidth = 390
let paste = (_: { uri: string; name: string }[]) => {}
const acceptPaste = (_: unknown, onFiles: typeof paste) => void (paste = onFiles)
const field = { text: '', composing: false, blur, focus() {}, setText(text: string) { if (!field.composing) field.text = text } }

mock.module('nitro-ui-core', () => ({ Platform: { OS: 'ios' } }))
mock.module('nitro-ui-glass', () => ({ isLiquidGlassSupported: false, LiquidGlassContainerView: 'View', LiquidGlassView: 'View' }))
mock.module('nitro-links', () => ({ Linking: {} }))
mock.module('app-bdtext', () => ({ RichText: 'RichText' }))
mock.module('app-bdchrome', () => ({
  Accessible: 'Accessible', Dots: 'Dots', PasteButton: 'PasteButton', Shimmer: 'Shimmer', ShowPage: 'ShowPage', Spinner: 'Spinner', Wave: 'Wave',
  BDChrome: { osVersion: () => 26, fontScale: () => 1, reduceMotion: () => false, reduceTransparency: () => false, haptic, caretToEnd: () => {}, acceptPaste, finishComposing: () => { field.composing = false } },
}))
mock.module('nitro-ui-renderer/hybrids', () => ({ ImageFactory: {}, ImageLoader: class {} }))
mock.module('nitro-ui-renderer', () => ({
  AnimationCurve: {}, Application: { state: 'active', addOnStateChangedListener: () => ({ remove: () => {} }) }, useWindowScene: () => ({ windows: [{ screen: { size: { width: 390 } } }] }), processColor: () => 0, GestureRecognizerState: { Began: 'began' }, Keyboard: { dismiss }, ListDataSource: class { items: unknown[] = []; replaceData(items: unknown[]) { this.items = items } },
  Image: 'Image', List: 'List', ScrollView: 'ScrollView', ScrollViewContent: 'ScrollViewContent', Text: 'Text', TextInput: 'TextInput', View: 'View',
  LongPressGestureRecognizer: Hold, TapGestureRecognizer: Tap,
  useKeyboardInset: () => 0, useSafeAreaInsets: () => ({ top: 59, right: 0, bottom: 34, left: 0 }), useViewSize: () => ({ ref: () => {}, size: { width: capsuleWidth, height: 60 } }),
}))

const { blocksOf } = await import('../src/core/markdown')
const { ChatScreen } = await import('../src/ui/ChatScreen')
const { ChatMenu } = await import('../src/ui/ChatMenu')
const { default: SHARED_CHAT } = await import('../src/core/shared-chat.cjs')
const { Composer } = await import('../src/ui/Composer')
const { Glance } = await import('../src/ui/Glance')
const { TitleCapsule } = await import('../src/ui/kit')
const { BlockView } = await import('../src/ui/rows/Blocks')
const { End } = await import('../src/ui/rows/End')
const { Tools } = await import('../src/ui/rows/Tools')
const { Outbox } = await import('../src/ui/rows/Messages')
const { ChatLive } = await import('../src/ui/chatChrome')
const { icons } = await import('../src/ui/icons')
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
const frame = { x: 0, y: 0, width: 390, height: 700 }
const animated = { getFrameInWindow: () => ({ ...frame }), animate: () => ({ startAnimation: nothing }), animateSpring: () => ({ startAnimation: nothing }), setScale: nothing, setTranslation: nothing }
const reconciler = createReconciler({
  supportsMutation: true, supportsMicrotasks: true, isPrimaryRenderer: true, noTimeout: -1, NotPendingTransition: null, HostTransitionContext: { $$typeof: Symbol.for('react.context'), _currentValue: null, _currentValue2: null },
  createInstance: (type: string, props: Node['props']): Node => ({ type, props, children: [] }),
  shouldSetTextContent: (type: string) => type === 'Text',
  appendInitialChild: put, appendChild: put, appendChildToContainer: put, insertBefore: put, insertInContainerBefore: put,
  removeChild: drop, removeChildFromContainer: drop,
  clearContainer: (root: Node) => { root.children = [] },
  commitUpdate: (node: Node, _type: string, _before: unknown, props: Node['props']) => { node.props = props },
  finalizeInitialChildren: () => false, getRootHostContext: () => ({}), getChildHostContext: (parent: unknown) => parent,
  getPublicInstance: (node: Node) => (node.type === 'TextInput' ? field : animated),
  prepareForCommit: () => null, resetAfterCommit: nothing, detachDeletedInstance: nothing, preparePortalMount: nothing,
  scheduleTimeout: setTimeout, cancelTimeout: clearTimeout, scheduleMicrotask: queueMicrotask,
  setCurrentUpdatePriority: nothing, getCurrentUpdatePriority: () => 2, resolveUpdatePriority: () => 2,
  shouldAttemptEagerTransition: () => false, trackSchedulerEvent: nothing, resolveEventTimeStamp: () => -1.1, resolveEventType: () => null, requestPostPaintCallback: nothing,
  maySuspendCommit: () => false, preloadInstance: () => true, startSuspendingCommit: nothing, suspendInstance: nothing, waitForCommitToBeReady: () => null,
})

const every = (node: Node): Node[] => [node, ...node.children.flatMap(every)]
const wait = (ms = 5) => new Promise(resolve => setTimeout(resolve, ms))

const open: (() => void)[] = []
afterEach(() => {
  for (const close of open.splice(0)) close()
  Object.assign(field, { text: '', composing: false })
  haptic.mockClear()
  dismiss.mockClear()
})

function mount(element: ReactNode) {
  const root: Node = { type: 'root', props: {}, children: [] }
  const fiber = reconciler.createContainer(root, 1, null, false, null, '', console.error, console.error, console.error, null)
  const show = (next: ReactNode) => {
    reconciler.updateContainerSync(next, fiber, null, null)
    reconciler.flushSyncWork()
    reconciler.flushPassiveEffects()
  }
  open.push(() => show(null))
  show(element)
  const nodes = () => every(root)
  const flush = () => {
    reconciler.flushSyncWork()
    reconciler.flushPassiveEffects()
  }
  const named = (label: string) => nodes().find(node => node.type === 'Accessible' && node.props.label === label)
  const gestures = (label: string) => every(named(label)!).flatMap(node => (node.props.gestureRecognizers ?? []) as unknown[])
  return {
    show,
    nodes,
    flush,
    named,
    gestures,
    says: (words: string) => nodes().some(node => node.type === 'Text' && node.props.children === words),
    tap(label: string) {
      for (const one of gestures(label)) if (one instanceof Tap) one.onTap?.()
      flush()
    },
  }
}

const S = 'claude-demo'
const item = (more: Partial<OutboxItem> = {}) => ({ id: '1', text: 'hi', mode: 'now', state: 'sent', error: null, ...more }) as OutboxItem

function phone({ state: first, waiting = 0, demo = false, draft = '', attached = 0, uploads = false, removed = false, questions = [], answers = 0, auth, claude, planAuto, codex = false, link = 'live' }: { link?: string; planAuto?: Record<string, unknown>; auth?: Record<string, unknown>; claude?: Record<string, unknown>; codex?: boolean; state?: Partial<ChatState>; waiting?: number; demo?: boolean; draft?: string; attached?: number; uploads?: boolean; removed?: boolean; questions?: string[]; answers?: number } = {}) {
  const listeners = new Set<(session: string) => void>()
  const changed = () => {
    for (const listener of [...listeners]) listener(S)
  }
  const subscribe = (fn: (session: string) => void) => {
    listeners.add(fn)
    return () => void listeners.delete(fn)
  }
  let state = {
    name: S, link: 'live', connected: true, loaded: true, savedAt: null, caughtUp: true, slow: false, remembered: false, error: null, sessionId: null, cwd: null, older: 'none', live: null, working: false, since: null, background: null, tasks: [], toolRunning: false, asks: [], queued: [], outbox: [],
    turns: [{ id: 't1', role: 'user', text: 'Hello', ts: 1 }],
    ...first,
  } as unknown as ChatState
  let text = draft
  const files = Array.from({ length: attached }, (_, id) => ({ id: String(id), name: 'a.png', mime: 'image/png', size: 1, state: 'done', progress: 1 })) as unknown as Attachment[]
  const calls = {
    send: mock(async (_: string, __: string) => item()),
    stop: mock(async () => {}), older: mock(async () => {}), cancel: mock(nothing), back: mock(nothing), menu: mock(nothing), next: mock((_: string) => {}), questions: mock((_: string) => {}), retry: mock(nothing), leave: mock(nothing), copy: mock((_: string) => {}),
    signIn: mock((_: string) => {}), sendAgain: mock(async (_: string[]) => ({ ok: true }) as SendAgain), dismiss: mock(async (_: string) => ({ ok: true }) as SendAgain),
    auto: mock(async (_: string, __: string, ___: boolean): Promise<PlanTurned> => ({ ok: true, note: null })),
    fresh: mock(async (_: string, __: string, ___: string) => item()), dismissLong: mock(async (_: string) => ({ ok: true, data: { ok: true } })),
  }
  const settings = { accountLabels: { personal: 'Personal' }, accounts: codex ? [{ id: 'personal', provider: 'codex' }] : [] }
  const dash = planAuto ? { projects: [], settings, claude: { planAuto: { [S]: { topic: 'cart', tries: 0, ...planAuto } } } } : auth ? { projects: [], settings, claude: { auth } } : removed ? { projects: [] } : null
  const sessions = [...(removed ? [] : [{ name: S, ...(claude && { claude: { mode: 'chat', account: 'personal', state: 'idle', ...claude } }) }]), ...Array.from({ length: waiting }, (_, i) => ({ name: `other-${i}`, claude: { state: 'permission' } }))]
  const planned = [{ id: 'other/plan', sessions: ['other'], archived: null, waiting: [{ id: 'q1' }] }, { id: 'shop/cart', sessions: [S], topic: 'cart', archived: null, waiting: questions.map(id => ({ id })) }]
  const finds = createFinds()
  let back: (() => void) | undefined
  let spoken = nothing
  let staged = answers
  const plans = {
    subscribe, list: () => planned, answered: (id: string) => (id === 'shop/cart' ? staged : 0), discard: () => { staged = 0; changed() }, auto: calls.auto,
    send: (_: string, message: string, deliver: (whole: string) => Promise<OutboxItem>) => deliver(staged ? ['ANSWERS', message].filter(Boolean).join(' ') : message),
  }
  const quiet = { phase: 'idle', startedAt: null, note: null, error: null, canRetry: false }
  const props = {
    name: S, ports: {}, server: { url: 'https://beast.invalid', token: '' }, api: { longDismiss: calls.dismissLong }, asks: {}, media: {}, copy: calls.copy,
    connection: { subscribe, sessions: () => sessions, state: () => dash, link: () => link, slow: () => false, retry: calls.retry },
    chat: { subscribe, state: () => state, open: nothing, close: nothing, older: calls.older, send: calls.send, stop: calls.stop },
    outbox: { draft: () => text, setDraft: (_: string, value: string) => { text = value; changed() }, subscribe, send: calls.fresh, items: () => [] },
    attachments: {
      subscribe, list: () => files, waiting: () => uploads, cancelSend: calls.cancel,
      send: async (read: () => string, deliver: (message: string) => Promise<unknown>) => { await deliver(read().trim()); return { sent: true } },
    },
    dictation: { subscribe, onDelivered: (fn: () => void) => { spoken = fn; return nothing }, state: () => quiet, interrupt: async () => {}, start: async () => {}, stop: async () => {} },
    finds, onBackTo: (next: (() => void) | undefined) => { back = next },
    signIn: { signIns: { subscribe, of: () => ({ sending: [] }), sendAgain: calls.sendAgain, dismiss: calls.dismiss }, open: calls.signIn },
    onTitle: nothing, onBack: calls.back, onMenu: calls.menu, onGlance: () => {}, onNext: calls.next, onQuestions: calls.questions, plans, onLeaveDemo: demo ? calls.leave : undefined,
  } as unknown as ComponentProps<typeof ChatScreen>

  const { show, nodes, flush, named, gestures, says, tap } = mount(<ChatScreen {...props} />)
  return {
    calls,
    finds,
    back: () => back,
    draft: () => text,
    dictate(words: string) {
      props.outbox.setDraft(S, words)
      spoken()
      flush()
    },
    names: () => nodes().filter(node => node.type === 'Accessible').map(node => node.props.label as string),
    off: (label: string) => named(label)!.props.disabled as boolean,
    says,
    tap,
    hold(label: string) {
      for (const one of gestures(label)) if (one instanceof Hold) one.onLongPress?.({ state: 'began' }, animated)
      flush()
    },
    type(value: string) {
      nodes().find(node => node.type === 'TextInput')!.props.onTextChanged({ text: value })
      flush()
    },
    list: () => nodes().find(node => node.type === 'List')!,
    set(more: Partial<ChatState>) {
      state = { ...state, ...more }
      changed()
      flush()
    },
    flush,
  }
}

describe('a chat that was removed', () => {
  beforeEach(() => void jest.useFakeTimers())
  afterEach(() => void jest.useRealTimers())
  const gone = 'This chat no longer exists'

  test('says so after a while and leads back to the list', () => {
    const p = phone({ removed: true, state: { link: 'stale' } })
    jest.advanceTimersByTime(9000)
    p.flush()
    expect(p.says(gone)).toBe(false)
    jest.advanceTimersByTime(1100)
    p.flush()
    expect(p.says(gone)).toBe(true)
    expect(p.names()).not.toContain('Send')
    expect(p.names()).not.toContain('Copy message')
    p.tap('Back to chats')
    expect(p.calls.back).toHaveBeenCalledTimes(1)
  })

  test('asks for nothing more and shows nothing as running', () => {
    const step = { k: 'tool', id: 't1', name: 'Bash', done: false }
    const p = phone({ removed: true, state: { link: 'stale', working: true, live: { id: 'l1', startedAt: 2, steps: [step] }, asks: [{ rid: 'r1' }] } as unknown as Partial<ChatState> })
    const rows = () => p.list().props.dataSource.items as { type: string; data: unknown }[]
    expect(rows().map(row => row.type)).toEqual(['user', 'tools', 'ask', 'end'])
    jest.advanceTimersByTime(10_100)
    p.flush()
    expect(rows().map(row => row.type)).toEqual(['user', 'fold', 'end'])
    expect(rows()[2]!.data).toMatchObject({ working: false })
  })

  test('a chat that is not in the list yet but answers is not removed', () => {
    const p = phone({ removed: true })
    jest.advanceTimersByTime(60_000)
    p.flush()
    expect(p.says(gone)).toBe(false)
  })

  test('a chat that comes back while waiting starts the wait again', () => {
    const p = phone({ removed: true, state: { link: 'stale' } })
    jest.advanceTimersByTime(9000)
    p.set({ link: 'live' })
    p.set({ link: 'stale' })
    jest.advanceTimersByTime(9000)
    p.flush()
    expect(p.says(gone)).toBe(false)
  })

  test('gives the back button back when find was open', () => {
    const p = phone({ removed: true, state: { link: 'stale' } })
    p.finds.open(S)
    p.flush()
    expect(p.back()).toBe(p.finds.close)
    jest.advanceTimersByTime(10_100)
    p.flush()
    expect(p.says(gone)).toBe(true)
    expect(p.back()).toBeUndefined()
  })

  test('keeps the message that was not sent within reach', () => {
    const p = phone({ removed: true, state: { link: 'stale' }, draft: 'half a message' })
    jest.advanceTimersByTime(10_100)
    p.flush()
    expect(p.says('half a message')).toBe(true)
    p.tap('Copy message')
    expect(p.calls.copy.mock.calls).toEqual([['half a message']])
    expect(p.names()).toContain('Copied')
  })
})

describe('a message that was not delivered', () => {
  test('says so and offers only Send again', () => {
    const sendAgain = mock((_: OutboxItem) => {})
    const lost = item({ id: 'far', state: 'dropped' })
    const row = mount(<Outbox id="o:far" data={{ from: 'outbox', item: lost }} actions={{ sendAgain, copy: nothing } as unknown as RowActions} />)
    expect(row.nodes().flatMap((node) => (node.props.runs ?? []) as { text: string }[]).map((run) => run.text)).toContain('Not delivered')
    expect(row.named('Discard')).toBeUndefined()
    row.tap('Send again')
    expect(sendAgain.mock.calls).toEqual([[lost]])
  })
})

describe('the composer', () => {
  test('one tap on Send sends once, a hold queues', async () => {
    const p = phone({ draft: 'hi' })
    p.tap('Send')
    await wait()
    expect(p.calls.send.mock.calls).toEqual([['hi', 'now']])
    expect(haptic.mock.calls).toEqual([['light']])
    p.hold('Send')
    await wait()
    expect(p.calls.send.mock.calls).toEqual([['hi', 'now'], ['hi', 'queue']])
    expect(haptic.mock.calls).toEqual([['light'], ['medium']])
  })

  test('dictated words are sent without a tap', async () => {
    const p = phone()
    p.dictate('fix the form')
    await wait()
    expect(p.calls.send.mock.calls).toEqual([['fix the form', 'now']])
  })

  test('a word the keyboard has not finished leaves the box with the message', () => {
    const p = phone({ draft: 'hello' })
    expect(field.text).toBe('hello')
    field.composing = true
    p.type('')
    expect(field.text).toBe('')
  })

  test('nothing to send looks off and sends nothing', async () => {
    const p = phone()
    expect(p.off('Send')).toBe(true)
    p.tap('Send')
    p.hold('Send')
    await wait()
    expect(p.calls.send).not.toHaveBeenCalled()
    expect(haptic).not.toHaveBeenCalled()
    p.type('hi')
    expect(p.off('Send')).toBe(false)
    expect(phone({ attached: 1 }).off('Send')).toBe(false)
  })

  test('Stop and the hint show only while the chat works', () => {
    const p = phone({ draft: 'hi' })
    expect(p.names()).not.toContain('Stop')
    expect(p.says('Hold Send to queue')).toBe(false)
    p.set({ working: true })
    expect(p.says('Hold Send to queue')).toBe(true)
    p.tap('Stop')
    expect(p.calls.stop).toHaveBeenCalledTimes(1)
    expect(haptic.mock.calls).toEqual([['medium']])
    p.type('')
    expect(p.says('Hold Send to queue')).toBe(false)
  })

  test('the answers wait above the box and go with the next message', async () => {
    const p = phone({ questions: ['q1', 'q2', 'q3'], answers: 2 })
    expect(p.says('2 of 3 answers')).toBe(true)
    p.tap('2 of 3 questions answered, open')
    expect(p.calls.questions.mock.calls).toEqual([['shop/cart']])
    expect(p.off('Send')).toBe(false)
    p.tap('Send')
    await wait()
    p.type('check them')
    p.hold('Send')
    await wait()
    expect(p.calls.send.mock.calls).toEqual([['ANSWERS', 'now'], ['ANSWERS check them', 'queue']])
  })

  test('a failed send gives back only my own words', async () => {
    const p = phone({ questions: ['q1'], answers: 1, draft: 'check it' })
    p.calls.send.mockResolvedValueOnce(item({ state: 'failed', error: 'No room' }))
    p.tap('Send')
    await wait()
    p.flush()
    expect(p.draft()).toBe('check it')
    expect(p.says('No room')).toBe(true)
  })

  test('the answers are deleted only after a second tap', () => {
    const p = phone({ questions: ['q1', 'q2'], answers: 2 })
    p.tap('Remove the answers')
    expect(p.says('Delete 2 answers?')).toBe(true)
    p.tap('Keep')
    expect(p.says('2 answers')).toBe(true)
    p.tap('Remove the answers')
    p.tap('Delete')
    expect(p.off('Send')).toBe(true)
  })

  test('Send becomes Cancel while uploads wait', () => {
    const p = phone({ draft: 'hi', attached: 1, uploads: true })
    expect(p.names()).not.toContain('Send')
    p.tap('Cancel')
    expect(p.calls.cancel).toHaveBeenCalledTimes(1)
  })

  test('a failed send says why', async () => {
    const p = phone({ draft: 'hi' })
    p.calls.send.mockResolvedValueOnce(item({ state: 'failed', error: 'No room' }))
    p.tap('Send')
    await wait()
    p.flush()
    expect(p.says('No room')).toBe(true)
    p.type('hi there')
    expect(p.says('No room')).toBe(false)
  })

  test('a side question where no side chat can be made stays in the box', async () => {
    const p = phone({ draft: '/side why' })
    p.tap('Send')
    await wait()
    p.flush()
    expect(p.calls.send).not.toHaveBeenCalled()
    expect(p.draft()).toBe('/side why')
    expect(p.says('Side chats are not available in this chat')).toBe(true)
  })

  test('btw where no side chat can be made goes to Claude', async () => {
    const p = phone({ draft: '/btw why' })
    p.tap('Send')
    await wait()
    p.flush()
    expect(p.calls.send).toHaveBeenCalled()
  })
})

describe('a side chat that opens while its first message uploads', () => {
  const blank = 'side:claude-demo'
  const SIDE = 'claude-side'

  function sheet(sideSend: (text: string) => Promise<OutboxItem>) {
    const drafts = new Map([[blank, 'Look']])
    const listeners = new Set<(session: string) => void>()
    const outbox = {
      draft: (session: string) => drafts.get(session) ?? '',
      setDraft(session: string, value: string) {
        drafts.set(session, value)
        for (const listener of [...listeners]) listener(session)
      },
      subscribe(fn: (session: string) => void) {
        listeners.add(fn)
        return () => void listeners.delete(fn)
      },
    }
    let finish = () => {}
    let ids = 0
    const attachments = createAttachments(blank, {
      media: {
        upload: () => new Promise(resolve => (finish = () => resolve({ status: 200, body: '{"ok":true,"path":"/tmp/a.png"}' }))),
        cancelUpload: nothing,
        discard: nothing,
      },
      server: () => ({ url: 'https://beast.invalid', token: '' }) as Server,
      newId: () => `a${++ids}`,
    })
    attachments.add([{ uri: 'file:///a.png', name: 'a.png', size: 1, mime: 'image/png' }])
    const quiet = { phase: 'idle', startedAt: null, note: null, error: null, canRetry: false }
    const dictation = { subscribe: () => () => {}, onDelivered: () => () => {}, state: () => quiet, interrupt: async () => {}, start: async () => {}, stop: async () => {} }
    const waiting = { send: mock(async (_: string) => item()), stop: async () => {} }
    const side = { send: mock(sideSend), stop: async () => {} }
    const composer = (session: string, chat: typeof waiting) => (
      <Composer {...({ session, chat, outbox, attachments, dictation, media: {}, working: false } as unknown as ComponentProps<typeof Composer>)} />
    )
    const view = mount(composer(blank, waiting))
    return {
      outbox,
      waiting,
      side,
      tap: () => view.tap('Send'),
      opens() {
        outbox.setDraft(SIDE, outbox.draft(blank))
        outbox.setDraft(blank, '')
        view.show(composer(SIDE, side))
      },
      ends() {
        outbox.setDraft(blank, outbox.draft(SIDE))
        outbox.setDraft(SIDE, '')
        view.show(composer(blank, waiting))
      },
      async uploaded() {
        finish()
        await wait()
        view.flush()
      },
    }
  }

  test('sends the words with the file to the new side chat', async () => {
    const s = sheet(async () => item())
    s.tap()
    s.opens()
    await s.uploaded()
    expect(s.waiting.send).not.toHaveBeenCalled()
    expect(s.side.send.mock.calls[0]![0]).toContain('Look')
    expect(s.side.send.mock.calls[0]![0]).toContain('/tmp/a.png')
  })

  test('what is typed after Send stays for the next message', async () => {
    const s = sheet(async () => item())
    s.tap()
    s.outbox.setDraft(blank, 'Look\nAnd the next one')
    await s.uploaded()
    expect(s.waiting.send.mock.calls[0]![0]).toBe('Look /tmp/a.png')
    expect(s.outbox.draft(blank)).toBe('And the next one')
  })

  test('a last word that was finished after Send goes whole', async () => {
    const s = sheet(async () => item())
    s.tap()
    s.outbox.setDraft(blank, 'Looks good')
    await s.uploaded()
    expect(s.waiting.send.mock.calls[0]![0]).toBe('Looks good /tmp/a.png')
  })

  test('a text that was changed after Send goes as it is now', async () => {
    const s = sheet(async () => item())
    s.tap()
    s.outbox.setDraft(blank, 'See this')
    await s.uploaded()
    expect(s.waiting.send.mock.calls[0]![0]).toBe('See this /tmp/a.png')
  })

  test('a side chat that is gone leaves the words without the file path in the next box', async () => {
    const s: ReturnType<typeof sheet> = sheet(async () => {
      s.ends()
      return item({ state: 'failed', error: 'unknown session' })
    })
    s.opens()
    s.tap()
    await s.uploaded()
    expect(s.outbox.draft(blank)).toBe('Look')
  })
})

describe('the floating items', () => {
  test('Back, Menu and Next do one thing each', () => {
    const p = phone({ waiting: 2 })
    p.tap('Back')
    expect(p.calls.back).toHaveBeenCalledTimes(1)
    p.tap(p.names().find(name => name.startsWith('Menu'))!)
    expect(dismiss).toHaveBeenCalledTimes(1)
    expect(p.calls.menu).toHaveBeenCalledTimes(1)
    p.tap('Next waiting chat, 2')
    expect(p.calls.next.mock.calls).toEqual([['other-0']])
  })

  test('the demo has its mark and its menu, and no Next, attach or mic', () => {
    const p = phone({ demo: true, waiting: 2 })
    expect(p.names()).toContain('Demo')
    expect(p.names().some(name => name.startsWith('Next'))).toBe(false)
    p.tap(p.names().find(name => name.startsWith('Menu'))!)
    expect(p.calls.menu).toHaveBeenCalledTimes(1)
    expect(p.says('Attach') || p.names().includes('Attach')).toBe(false)
    expect(p.says('Dictate') || p.names().includes('Dictate')).toBe(false)
    p.tap('Demo')
    p.tap('Leave demo')
    expect(p.calls.leave).toHaveBeenCalledTimes(1)
  })

  test('the list starts under the items', () => {
    expect(phone().list().props.contentPadding).toEqual({ top: 59 + 58 })
  })

  test('failed older messages are a button that asks again', () => {
    const p = phone({ state: { older: 'failed' } })
    p.tap("Couldn't load earlier messages · Try again")
    expect(p.calls.older).toHaveBeenCalledTimes(1)
  })

  test('the open questions of the chat\'s plan are one tap away', () => {
    const p = phone({ questions: ['q1', 'q2'] })
    p.tap('2 open questions')
    expect(p.calls.questions.mock.calls).toEqual([['shop/cart']])
    expect(phone({ questions: ['q1'] }).names()).toContain('1 open question')
    expect(phone({ questions: ['q1', 'q2'], answers: 1 }).names()).toContain('1 open question')
    expect(phone().names().some(name => name.includes('open question'))).toBe(false)
  })
})

test('scrolling up shows the button to the end, and its tap follows the end again', async () => {
  const p = phone()
  expect(p.names()).not.toContain('Jump to latest')
  p.list().props.onScroll({ contentOffset: { x: 0, y: 900 } })
  p.list().props.onScroll({ contentOffset: { x: 0, y: 500 } })
  await wait(30)
  p.flush()
  expect(p.names()).toContain('Jump to latest')
  expect(p.list().props.anchorItem).toBeUndefined()
  p.tap('Jump to latest')
  expect(p.names()).not.toContain('Jump to latest')
  expect(p.list().props.anchorItem).toMatchObject({ type: 'end', key: 'end' })
})

test('a list that moves because its height changed keeps following the end', async () => {
  const p = phone()
  p.list().props.onScroll({ contentOffset: { x: 0, y: 900 } })
  frame.height = 1000
  p.list().props.onScroll({ contentOffset: { x: 0, y: 600 } })
  frame.height = 700
  await wait(30)
  p.flush()
  expect(p.names()).not.toContain('Jump to latest')
  expect(p.list().props.anchorItem).toMatchObject({ type: 'end', key: 'end' })
})

test('an answered chat opens at my message, and the button to the end goes on from there', () => {
  const turns = [{ id: 't1', role: 'user', text: 'Hello', ts: 1 }, { id: 'a1', role: 'assistant', ts: 2, answered: true, steps: [{ k: 'text', text: 'Hi', end: true }] }] as ChatState['turns']
  const p = phone({ state: { turns } })
  expect(p.list().props.anchorItem).toEqual({ type: 'user', key: 't1', alignment: 0 })
  p.tap('Jump to latest')
  expect(p.list().props.anchorItem).toMatchObject({ type: 'end', key: 'end' })
  p.set({ turns: [...turns] })
  expect(p.list().props.anchorItem).toMatchObject({ type: 'end', key: 'end' })
})

test('an answer that ends while I am at the end does not move me', () => {
  const turns = [{ id: 't1', role: 'user', text: 'Hello', ts: 1 }, { id: 'a1', role: 'assistant', ts: 2, steps: [{ k: 'text', text: 'Hi' }] }] as ChatState['turns']
  const p = phone({ state: { turns, working: true } })
  p.set({ working: false, turns: [turns[0]!, { ...turns[1]!, answered: true } as ChatState['turns'][number]] })
  expect(p.list().props.anchorItem).toMatchObject({ type: 'end', key: 'end' })
})

test('a chat that was opened from an old page goes where the fresh one says, unless I scrolled', () => {
  const turns = [{ id: 't1', role: 'user', text: 'Hello', ts: 1 }, { id: 'a1', role: 'assistant', ts: 2, answered: true, steps: [{ k: 'text', text: 'Hi', end: true }] }] as ChatState['turns']
  const p = phone({ state: { turns, caughtUp: false } })
  expect(p.list().props.anchorItem).toMatchObject({ key: 't1' })
  p.set({ working: true, caughtUp: true })
  expect(p.list().props.anchorItem).toMatchObject({ type: 'end', key: 'end' })
  const q = phone({ state: { turns, caughtUp: false } })
  q.tap('Jump to latest')
  q.set({ caughtUp: true, slow: false, remembered: false, turns: [...turns, { ...turns[0]!, id: 't2' }, { ...turns[1]!, id: 'a2' }] as ChatState['turns'] })
  expect(q.list().props.anchorItem).toMatchObject({ type: 'end', key: 'end' })
})

test('the list exists in every state of the chat', () => {
  for (const state of [{ loaded: false, turns: [] }, { turns: [] }, { loaded: false, turns: [], error: 'HTTP 500' }]) expect(phone({ state }).list()).toBeDefined()
})

test('recording takes the place of the text field and closes the keyboard', async () => {
  blur.mockClear()
  const listeners = new Set<() => void>()
  const calls = { stop: mock(async () => {}), discard: mock(nothing) }
  const idle = { phase: 'idle', startedAt: null as number | null, note: null, error: null, canRetry: false }
  let state = idle
  let level = 0
  const dictation = {
    ...calls, onDelivered: () => nothing, state: () => state, level: () => level, start: async () => {}, interrupt: async () => {},
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
  }
  const outbox = { draft: () => '', setDraft: nothing, subscribe: () => nothing }
  const attachments = { subscribe: () => nothing, waiting: () => false, list: () => none }
  const none: never[] = []
  const view = mount(<Composer {...({ session: S, chat: {}, outbox, attachments, dictation, media: {}, working: false } as unknown as ComponentProps<typeof Composer>)} />)
  const become = (next: Partial<typeof idle>) => {
    state = { ...idle, ...next }
    for (const listener of [...listeners]) listener()
    view.flush()
  }
  const wave = () => view.nodes().find(node => node.type === 'Wave')
  expect(wave()).toBeUndefined()
  expect(blur).not.toHaveBeenCalled()

  become({ phase: 'recording', startedAt: Date.now() })
  expect(blur).toHaveBeenCalledTimes(1)
  expect(view.says('Ready, start talking')).toBe(true)
  level = 0.8
  await wait(90)
  view.flush()
  expect(wave()!.props.level).toBe(0.8)
  expect(view.says('Ready, start talking')).toBe(true)
  expect(haptic.mock.calls).toEqual([['success']])
  become({ phase: 'recording', startedAt: Date.now() - 1000 })
  await wait(90)
  view.flush()
  expect(view.says('Listening')).toBe(true)
  view.tap('Cancel recording')
  expect(calls.discard).toHaveBeenCalledTimes(1)
  view.tap('Done')
  expect(calls.stop).toHaveBeenCalledTimes(1)

  become({})
  expect(wave()).toBeUndefined()
  expect(view.nodes().some(node => node.type === 'TextInput')).toBe(true)
})

test('a pasted picture is attached with its thumbnail, and a paste that fails says so', async () => {
  const quiet = { phase: 'idle', startedAt: null, note: null, error: null, canRetry: false }
  const dictation = { subscribe: () => nothing, onDelivered: () => nothing, state: () => quiet, interrupt: async () => {}, start: async () => {}, stop: async () => {} }
  const outbox = { draft: () => '', setDraft: nothing, subscribe: () => nothing }
  const attachments = createAttachments(S, {
    media: { upload: () => new Promise(nothing), cancelUpload: nothing, discard: nothing },
    server: () => ({ url: 'https://beast.invalid', token: '' }) as Server,
    newId: () => 'a1',
  })
  const media = { keepCopied: async (uri: string, name: string) => {
    if (!uri) throw new Error('unreadable')
    return { uri: uri.replace('copied', 'kept'), name, size: 1, mime: name.endsWith('.svg') ? 'image/svg+xml' : 'image/jpeg' }
  } }
  const view = mount(<Composer {...({ session: S, chat: {}, outbox, attachments, dictation, media, working: false } as unknown as ComponentProps<typeof Composer>)} />)
  const thumbs = () => view.nodes().filter(node => node.type === 'Image' && node.props.recyclingKey === 'file:///kept.jpg')
  paste([{ uri: 'file:///copied.jpg', name: 'pasted.jpg' }, { uri: '', name: '' }, { uri: 'file:///logo.svg', name: 'logo.svg' }])
  await wait()
  view.flush()
  expect(attachments.list().map(({ name }) => name)).toEqual(['pasted.jpg', 'logo.svg'])
  expect(thumbs()).toHaveLength(1)
  expect(view.says('Not everything could be pasted')).toBe(true)
})

test('a live title says the model and effort, and any other link says its own state', () => {
  const capsule = (link: ComponentProps<typeof TitleCapsule>['link']) => mount(<TitleCapsule title="Fix the form" project={null} runs="Opus 5.6 · high" link={link} savedAt={null} />)
  const live = capsule('live')
  expect(live.says('Opus 5.6 · high')).toBe(true)
  expect(live.named('Fix the form, Opus 5.6 · high, Live')).toBeDefined()
  const updating = capsule('stale')
  expect(updating.says('Opus 5.6 · high')).toBe(true)
  expect(updating.named('Fix the form, Opus 5.6 · high, Updating')).toBeDefined()
  const offline = capsule('offline')
  expect(offline.says('Opus 5.6 · high')).toBe(false)
  expect(offline.says('Offline')).toBe(true)
})

test('a narrow title leaves the project name out and keeps the link state', () => {
  const names = () => {
    const view = mount(<TitleCapsule title="Fix the form" project={{ name: 'atlas-shop' } as ComponentProps<typeof TitleCapsule>['project']} link="live" savedAt={null} />)
    expect(view.says('Live')).toBe(true)
    return view.nodes().filter(node => node.type === 'RichText').map(node => node.props.runs[0].text)
  }
  expect(names()).toEqual(['atlas-shop'])
  capsuleWidth = 60
  try {
    expect(names()).toEqual([])
  } finally {
    capsuleWidth = 390
  }
})

describe('a plan that runs by itself', () => {
  test('is said above the message box and can be turned off there', async () => {
    const p = phone({ planAuto: {}, claude: { state: 'working' } })
    expect(p.says('Running to the end')).toBe(true)
    p.calls.auto.mockResolvedValueOnce({ ok: false, error: 'No answer' })
    p.tap('Turn off')
    await wait()
    p.flush()
    expect(p.calls.auto.mock.calls).toEqual([[S, 'cart', false]])
    expect(p.says('No answer')).toBe(true)
  })

  test('says when it is stuck, and starts again', () => {
    const p = phone({ planAuto: { tries: 5 }, claude: {} })
    expect(p.says('Stuck after 5 tries')).toBe(true)
    p.tap('Try again')
    expect(p.calls.auto.mock.calls).toEqual([[S, 'cart', true]])
  })

  test('that stops has nothing left to turn off', () => {
    const p = phone({ planAuto: { stopping: true }, claude: { state: 'working' } })
    expect(p.says('Stops after this step')).toBe(true)
    expect(p.names()).not.toContain('Turn off')
  })
})

describe('a login that expired', () => {
  const expired = { personal: { provider: 'claude', loggedIn: false, needsLogin: true, retry: [], login: null } }
  const running = { personal: { ...expired.personal, login: { id: 'l1', state: 'waiting' } } }
  const again = { personal: { ...expired.personal, loggedIn: true, needsLogin: false, retry: [S] } }

  test('is said above the message box, and Sign in opens it for the account', () => {
    const p = phone({ auth: expired, claude: {} })
    expect(p.says('Personal login expired')).toBe(true)
    expect(p.says("Claude can't answer until you sign in again.")).toBe(true)
    p.tap('Sign in')
    expect(p.calls.signIn.mock.calls).toEqual([['personal']])
  })

  test('names Codex for a Codex account', () => {
    expect(phone({ auth: expired, claude: {}, codex: true }).says("Codex can't answer until you sign in again.")).toBe(true)
  })

  test('that is being signed in again offers to continue', () => {
    const p = phone({ auth: running, claude: {} })
    expect(p.says('Sign-in is open')).toBe(true)
    expect(p.says('Finish it to go on with this chat.')).toBe(true)
    p.tap('Continue')
    expect(p.calls.signIn.mock.calls).toEqual([['personal']])
  })

  test('that works again sends the message of this chat once more, or lets it go', () => {
    const p = phone({ auth: again, claude: {} })
    expect(p.says('Signed in again')).toBe(true)
    expect(p.says('Your last message was not answered.')).toBe(true)
    p.tap('Send again')
    expect(p.calls.sendAgain.mock.calls).toEqual([[[S]]])
    p.tap('Dismiss')
    expect(p.calls.dismiss.mock.calls).toEqual([[S]])
  })

  test('a send that was refused says why', async () => {
    const p = phone({ auth: again, claude: {} })
    p.calls.sendAgain.mockResolvedValueOnce({ ok: false, error: 'The chat is busy' })
    p.tap('Send again')
    await wait()
    p.flush()
    expect(p.says('The chat is busy')).toBe(true)
  })

  test('says nothing without the logins of the server, or for a chat of an API provider', () => {
    expect(phone({ claude: {} }).names()).not.toContain('Sign in')
    expect(phone({ auth: expired, claude: { apiProvider: 'x' } }).names()).not.toContain('Sign in')
  })
})

describe('a chat that compacted too often', () => {
  const long = { long: { compacts: 4 } }

  test('says so above the message box, continues fresh once and then dismisses', async () => {
    const p = phone({ claude: long, draft: 'half a message' })
    expect(p.says('This chat is long')).toBe(true)
    expect(p.says('Compacted 4 times, so early details are lost.')).toBe(true)
    p.tap('Continue fresh')
    await wait()
    p.flush()
    p.tap('Continue fresh')
    await wait()
    expect(p.calls.fresh.mock.calls).toEqual([[S, SHARED_CHAT.CONTINUE_FRESH, 'now']])
    expect(p.calls.dismissLong.mock.calls).toEqual([[S]])
    expect(p.draft()).toBe('half a message')
  })

  test('is not dismissed when the message did not arrive, and says why', async () => {
    const p = phone({ claude: long })
    p.calls.fresh.mockResolvedValueOnce(item({ state: 'failed', error: 'The chat is busy' }))
    p.tap('Continue fresh')
    await wait()
    p.flush()
    expect(p.says('The chat is busy')).toBe(true)
    expect(p.calls.dismissLong).not.toHaveBeenCalled()
  })

  test('sends nothing without a connection and says so', () => {
    const p = phone({ claude: long, link: 'offline' })
    p.tap('Continue fresh')
    expect(p.says('No connection to the server')).toBe(true)
    expect(p.calls.fresh).not.toHaveBeenCalled()
  })

  test('can be dismissed, says nothing without the field and gives way to the sign-in row', () => {
    const p = phone({ claude: long })
    p.tap('Dismiss')
    expect(p.calls.dismissLong.mock.calls).toEqual([[S]])
    expect(phone({ claude: {} }).says('This chat is long')).toBe(false)
    const auth = { personal: { provider: 'claude', loggedIn: false, needsLogin: true, retry: [], login: null } }
    expect(phone({ auth, claude: long }).says('This chat is long')).toBe(false)
  })
})

describe('asking for the last answer again', () => {
  const turns = [{ id: 'a1', role: 'assistant', ts: 1000, answered: true, steps: [{ k: 'text', text: 'The total is right now.', end: true }] }]
  const menu = (link = 'live') => {
    const onReask = mock((_: string) => {})
    const onClose = mock(() => {})
    const props = {
      server: { url: 'https://beast.invalid', token: '' }, session: { name: S, claude: { mode: 'chat', state: 'idle' } }, turns, link, write: {}, copy: () => {}, report: async () => {}, demo: true,
      api: () => ({}), ports: {}, working: false, outbox: [], queued: [], onClose, onKilled: () => {}, onHere: () => {}, onReask,
    } as unknown as ComponentProps<typeof ChatMenu>
    return { ...mount(<ChatMenu {...props} />), onReask, onClose }
  }

  test('sends once, however often it is tapped, and closes the menu', () => {
    const view = menu()
    view.tap('Shorter answer')
    view.tap('Shorter answer')
    view.tap('Simpler answer')
    expect(view.onReask.mock.calls).toEqual([[SHARED_CHAT.reask('shorter', 'The total is right now.', true)]])
    expect(view.onClose).toHaveBeenCalledTimes(1)
  })

  test('says that there is no connection and sends nothing', () => {
    const view = menu('offline')
    view.tap('Simpler answer')
    expect(view.says('No connection to the server')).toBe(true)
    expect(view.onReask).not.toHaveBeenCalled()
    expect(view.onClose).not.toHaveBeenCalled()
  })
})

test('a copied table has the whole address and path, not the short label', () => {
  const copied: string[] = []
  const actions = { copy: (text: string) => void copied.push(text) } as unknown as ComponentProps<typeof BlockView>['actions']
  const [table] = blocksOf('| PR | File |\n|---|---|\n| https://github.com/acme/shop/pull/12 | /work/shop/cart.ts:12 |')
  mount(<BlockView id="t" block={table!} actions={actions} />).tap('Copy table')
  expect(copied).toEqual(['PR\tFile\nhttps://github.com/acme/shop/pull/12\t/work/shop/cart.ts:12'])
})

describe('work rows', () => {
  const inChat = (row: ReactNode, live: { codex?: boolean; connected?: boolean } = {}) => mount(<ChatLive.Provider value={{ codex: false, connected: true, ...live }}>{row}</ChatLive.Provider>)
  const sweeps = (view: ReturnType<typeof mount>) => view.nodes().filter(node => node.type === 'Shimmer' && node.props.active)
  const working = <End data={{ working: true, since: null, background: null, tasks: [], toolRunning: false }} actions={{ stopTask: () => {} }} />
  const tools = (done: boolean) => <Tools id="g" actions={{} as ComponentProps<typeof Tools>['actions']} data={{ turnId: 't', live: !done, steps: [{ k: 'tool', id: 'a', name: 'Bash', what: 'Run the tests', done }] }} />

  test('the working row has the Claude dots or the pulsing OpenAI logo, and both stop without a connection', () => {
    const dots = (view: ReturnType<typeof mount>) => view.nodes().filter(node => node.type === 'Dots').map(node => [node.props.square, node.props.active])
    const claude = inChat(working)
    expect(claude.says('Working…')).toBe(true)
    expect(dots(claude)).toEqual([[false, true]])
    expect(sweeps(claude)).toEqual([])
    expect(dots(inChat(<End data={{ working: true, since: null, background: null, tasks: [], toolRunning: true }} actions={{ stopTask: () => {} }} />, { connected: false }))).toEqual([[true, false]])
    const codex = inChat(working, { codex: true })
    expect(dots(codex)).toEqual([])
    expect(sweeps(codex).map(node => node.props.pulse)).toEqual([true])
    expect(codex.nodes().find(node => node.type === 'Image')!.props.image).toBe(icons.openai)
    expect(sweeps(inChat(working, { codex: true, connected: false }))).toEqual([])
  })

  test('the working row opens its tasks and stops the ones it can', () => {
    const stopped: string[] = []
    const task = { id: 'b1', kind: 'shell', description: 'Run the tests '.repeat(40), progress: '12 of 30', startedAt: Date.now() - 5_000, stoppable: true, stop: null } as const
    const row = (tasks: ComponentProps<typeof End>['data']['tasks']) => (
      <ChatLive.Provider value={{ codex: false, connected: true }}>
        <End data={{ working: true, since: null, background: null, tasks, toolRunning: false }} actions={{ stopTask: id => void stopped.push(id) }} />
      </ChatLive.Provider>
    )
    const view = mount(row([task, { ...task, id: 'a1', kind: 'agent', description: 'Review', progress: null, stoppable: false }]))
    const stop = `Stop command, ${task.description}`
    expect(view.named(stop)).toBeUndefined()
    view.tap('Working… · 1 agent and 1 command, collapsed')
    expect(view.named('Working… · 1 agent and 1 command, expanded')).toBeDefined()
    expect([view.says('12 of 30'), view.says('Review'), view.named('Stop agent, Review') === undefined]).toEqual([true, true, true])
    view.tap(stop)
    expect(stopped).toEqual(['b1'])
    view.show(row([{ ...task, stop: { state: 'stopping' } }]))
    view.tap(stop)
    expect(stopped).toEqual(['b1'])
    expect([view.says('Stopping…'), view.named(stop)!.props.disabled]).toEqual([true, true])
    view.show(row([{ ...task, stop: { state: 'failed', error: 'busy' } }]))
    expect(view.says('Could not stop: busy')).toBe(true)
    view.show(row([]))
    expect(view.says('Stop')).toBe(false)
    expect(view.gestures('Working…')).toEqual([])
    view.show(row([task]))
    expect(view.named('Working… · 1 command, collapsed')).toBeDefined()
  })

  test('a running tool has a sweep over its words, a finished or unreachable one does not', () => {
    expect(sweeps(inChat(tools(false)))).toHaveLength(1)
    expect(sweeps(inChat(tools(true)))).toEqual([])
    expect(sweeps(inChat(tools(false), { connected: false }))).toEqual([])
  })
})

describe('the glance sheet', () => {
  test('asks while the chat works, stops when it does not, and marks nothing seen', async () => {
    const asked: string[] = []
    const listeners = new Set<() => void>()
    let sessions = [{ name: S, claude: { state: 'working', since: Date.now() - 60_000 } }]
    const subscribe = (fn: () => void) => {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    }
    const connection = { subscribe, sessions: () => sessions, state: () => null, link: () => 'live', savedAt: () => null } as unknown as ComponentProps<typeof Glance>['connection']
    const calls = {
      glance: async (name: string) => {
        asked.push(name)
        return { ok: true, status: 200, data: { now: 'Running the tests', nowAt: null, steps: [], turnAt: null, agents: [], commands: [], servers: [] } }
      },
    } as unknown as ReturnType<ComponentProps<typeof Glance>['api']>
    const api = () => calls
    jest.useFakeTimers()
    try {
      const view = mount(<Glance name={S} connection={connection} api={api} header onOpen={() => {}} onClose={() => {}} />)
      await Promise.resolve()
      await Promise.resolve()
      view.flush()
      expect(view.says('Running the tests')).toBe(true)
      jest.advanceTimersByTime(SHARED_CHAT.GLANCE_POLL_MS)
      expect(asked).toHaveLength(2)
      await Promise.resolve()
      await Promise.resolve()
      sessions = [{ name: S, claude: { state: 'idle', since: Date.now() } }]
      for (const fn of listeners) fn()
      view.flush()
      jest.advanceTimersByTime(SHARED_CHAT.GLANCE_POLL_MS * 3)
      expect(asked).toHaveLength(2)
      expect(view.says('Running the tests')).toBe(false)
    } finally {
      jest.useRealTimers()
    }
  })
})
