import { afterEach, describe, expect, mock, test } from 'bun:test'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { ReactNode } from 'react'
import { ASK_GAP_MS, asksOf, createAsks } from '../src/core/ask'
import type { Link, PendingAsk, PendingRequest } from '../src/core/contract'
import type { WriteOutcome } from '../src/core/outbox'
import type { RowActions } from '../src/ui/rows/actions'

type Node = { type: string; props: Record<string, any>; children: Node[] }

class Recognizer {
  onTap?: () => void
}

const haptic = mock((_: string) => {})
const setMasked = mock((_input: unknown, _masked: boolean) => {})
const setText = mock((_: string) => {})

mock.module('nitro-ui-core', () => ({ Platform: { OS: 'ios' } }))
mock.module('nitro-ui-glass', () => ({ isLiquidGlassSupported: false, LiquidGlassContainerView: 'View', LiquidGlassView: 'View' }))
mock.module('nitro-links', () => ({ Linking: {} }))
mock.module('app-bdtext', () => ({ RichText: 'RichText' }))
mock.module('app-bdchrome', () => ({
  Accessible: 'Accessible', Shimmer: 'Shimmer', ShowPage: 'ShowPage', Spinner: 'Spinner',
  BDChrome: { osVersion: () => 26, fontScale: () => 1, reduceMotion: () => false, reduceTransparency: () => false, haptic, setMasked },
}))
mock.module('nitro-ui-renderer/hybrids', () => ({ ImageFactory: {}, ImageLoader: class {} }))
mock.module('nitro-ui-renderer', () => ({
  AnimationCurve: {}, GestureRecognizerState: {}, Keyboard: {}, ListDataSource: class {},
  Image: 'Image', List: 'List', ScrollView: 'ScrollView', ScrollViewContent: 'ScrollViewContent', Text: 'Text', TextInput: 'TextInput', View: 'View',
  LongPressGestureRecognizer: class {}, TapGestureRecognizer: Recognizer,
  useKeyboardInset: () => 0, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))

const { Ask } = await import('../src/ui/rows/Ask')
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
const reconciler = createReconciler({
  supportsMutation: true, supportsMicrotasks: true, isPrimaryRenderer: true, noTimeout: -1, NotPendingTransition: null, HostTransitionContext: { $$typeof: Symbol.for('react.context'), _currentValue: null, _currentValue2: null },
  createInstance: (type: string, props: Node['props']): Node => ({ type, props, children: [] }),
  shouldSetTextContent: (type: string) => type === 'Text',
  appendInitialChild: put, appendChild: put, appendChildToContainer: put, insertBefore: put, insertInContainerBefore: put,
  removeChild: drop, removeChildFromContainer: drop,
  clearContainer: (root: Node) => { root.children = [] },
  commitUpdate: (node: Node, _type: string, _before: unknown, props: Node['props']) => { node.props = props },
  finalizeInitialChildren: () => false, getRootHostContext: () => ({}), getChildHostContext: (parent: unknown) => parent, getPublicInstance: (node: Node) => ({ ...node, setText }),
  prepareForCommit: () => null, resetAfterCommit: nothing, detachDeletedInstance: nothing, preparePortalMount: nothing,
  scheduleTimeout: setTimeout, cancelTimeout: clearTimeout, scheduleMicrotask: queueMicrotask,
  setCurrentUpdatePriority: nothing, getCurrentUpdatePriority: () => 32, resolveUpdatePriority: () => 32,
  shouldAttemptEagerTransition: () => false, trackSchedulerEvent: nothing, resolveEventTimeStamp: () => -1.1, resolveEventType: () => null, requestPostPaintCallback: nothing,
  maySuspendCommit: () => false, preloadInstance: () => true, startSuspendingCommit: nothing, suspendInstance: nothing, waitForCommitToBeReady: () => null,
})

const every = (node: Node): Node[] => [node, ...node.children.flatMap(every)]
const wait = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
const gap = () => wait(ASK_GAP_MS + 40)

const open: (() => void)[] = []
afterEach(() => {
  for (const close of open.splice(0)) close()
  haptic.mockClear()
  setMasked.mockClear()
  setText.mockClear()
})

function screen() {
  const root: Node = { type: 'root', props: {}, children: [] }
  const fiber = reconciler.createContainer(root, 1, null, false, null, '', console.error, console.error, console.error, null)
  const show = (element: ReactNode) => {
    reconciler.updateContainerSync(element, fiber, null, null)
    reconciler.flushSyncWork()
    reconciler.flushPassiveEffects()
  }
  open.push(() => show(null))
  const nodes = () => every(root)
  const named = (label: string) => nodes().find(node => node.type === 'Accessible' && node.props.label === label)
  const tapsOf = (label: string) => every(named(label)!).flatMap(node => (node.props.gestureRecognizers ?? []) as Recognizer[]).filter(one => one instanceof Recognizer)
  return {
    show, named, tapsOf,
    tap: (label: string) => { for (const one of tapsOf(label)) one.onTap?.() },
    type: (placeholder: string, text: string) => nodes().find(node => node.type === 'TextInput' && node.props.placeholder === placeholder)!.props.onTextChanged({ text }),
    lines: () => nodes().filter(node => node.type === 'RichText').flatMap(node => node.props.runs.map((run: { text: string }) => run.text)),
    says: (text: string) =>nodes().some(node => node.type === 'Text' && node.props.children === text),
    buttons: () => nodes().filter(node => node.type === 'Accessible' && node.props.role === 'button').map(node => node.props.label),
  }
}

const S = 'claude-demo'
const OK: WriteOutcome = { kind: 'ok', reply: { ok: true } }
const LOST: WriteOutcome = { kind: 'unconfirmed', error: 'Not confirmed' }
const permission = (rid: string, command = 'ls -la'): PendingRequest => ({ rid, kind: 'permission', tool: 'Bash', input: { command }, at: Date.now() })
const question = (rid: string, count = 1): PendingRequest => ({
  rid, kind: 'question', tool: 'AskUserQuestion', at: Date.now(),
  questions: Array.from({ length: count }, (_, i) => ({ question: `Which ${i}?`, options: [{ label: `Red ${i}` }, { label: `Blue ${i}` }] })),
})

function phone(...requests: PendingRequest[]) {
  const writes: Record<string, unknown>[] = []
  const answers: (WriteOutcome | Promise<WriteOutcome>)[] = []
  const net = { link: 'live' as Link, refusing: null as Link | null }
  const core = createAsks({
    ports: { now: Date.now },
    write: async (_, body) => {
      writes.push(body)
      return answers.shift() ?? OK
    },
    link: (_, refusing) => (refusing ? net.refusing : null) ?? net.link,
  })
  const view = screen()
  const asks = {
    draft: (rid: string) => core.draft(S, rid),
    setDraft: (rid: string, draft: ReturnType<typeof core.draft>) => core.setDraft(S, rid, draft),
    answer: (rid: string, ...rest: [any, any?, any?, any?]) => core.answer(S, rid, ...rest),
    openInBrowser: nothing,
  }
  const draw = (ask: PendingAsk, enabled = net.link === 'live', refusable = enabled) => view.show(<Ask data={{ ask, enabled, refusable }} asks={asks} actions={{} as RowActions} />)
  const put = (...pending: PendingRequest[]) => {
    const cards = asksOf(S, pending)
    core.set(S, cards)
    if (cards[0]) draw(cards[0])
    return cards[0]!
  }
  return { ...view, writes, answers, net, core, draw, put, first: put(...requests) }
}

describe('one tap sends one answer to the request on the card', () => {
  test('Allow is left of Deny, and a double tap sends once', async () => {
    const p = phone(permission('r1'))
    await gap()
    expect(p.buttons()).toEqual(['Allow', 'Deny'])
    const [allow] = p.tapsOf('Allow')
    const [deny] = p.tapsOf('Deny')
    allow!.onTap!()
    allow!.onTap!()
    deny!.onTap!()
    await wait(20)
    expect(p.writes).toEqual([{ session: S, rid: 'r1', decision: 'allow' }])
    expect(p.says('Answered')).toBe(true)
    expect(p.buttons()).toEqual([])
  })

  test('a grant is listed and Allow for this chat sends the scope once', async () => {
    const p = phone({
      ...permission('g1'),
      grant: [
        { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'ls:*' }, { toolName: 'Read' }] },
        { type: 'addDirectories', directories: ['/tmp/x'] },
        { type: 'setMode' },
      ],
    })
    await gap()
    expect(p.says('Allow for this chat covers, until the chat restarts:')).toBe(true)
    expect(p.lines()).toEqual(expect.arrayContaining(['Bash(ls:*)', 'every Read call', 'files in /tmp/x', 'file edits and simple file commands (mkdir, touch, mv, cp, rm) in the folders of this chat']))
    expect(p.buttons()).toEqual(['Allow for this chat', 'Allow', 'Deny'])
    const [always] = p.tapsOf('Allow for this chat')
    const [once] = p.tapsOf('Allow')
    always!.onTap!()
    always!.onTap!()
    once!.onTap!()
    await wait(20)
    expect(p.writes).toEqual([{ session: S, rid: 'g1', decision: 'allow', scope: 'session' }])
    expect(p.says('Answered')).toBe(true)
    expect(p.buttons()).toEqual([])
  })

  test('the tapped button says Sending and nothing can be tapped until the answer is known', async () => {
    const p = phone(permission('r2'))
    const reply = Promise.withResolvers<WriteOutcome>()
    p.answers.push(reply.promise)
    await gap()
    p.type('Message with Deny (optional)', 'use the other folder')
    await wait(20)
    const [deny] = p.tapsOf('Deny')
    deny!.onTap!()
    deny!.onTap!()
    await wait(20)
    expect(p.says('Already answered')).toBe(false)
    expect(p.buttons()).toEqual(['Allow', 'Sending…'])
    expect([...p.tapsOf('Allow'), ...p.tapsOf('Sending…')]).toEqual([])
    expect(haptic).not.toHaveBeenCalledWith('success')
    reply.resolve(OK)
    await wait(20)
    expect(haptic).toHaveBeenCalledWith('success')
    expect(p.writes).toEqual([{ session: S, rid: 'r2', decision: 'deny', message: 'use the other folder' }])
  })

  test('a lost answer shows why and opens the buttons again', async () => {
    const p = phone(permission('r3'))
    p.answers.push(LOST)
    await gap()
    p.tap('Allow')
    await wait(20)
    expect(p.says('Not confirmed')).toBe(true)
    expect(p.named('Not confirmed')?.props.role).toBe('text')
    p.tap('Allow')
    await wait(20)
    expect(p.writes).toHaveLength(2)
    expect(p.says('Answered')).toBe(true)
  })

  test('a card answered on another device closes and sends nothing', async () => {
    const p = phone(permission('r4'))
    await gap()
    p.core.set(S, [])
    p.tap('Allow')
    await wait(20)
    expect(p.writes).toEqual([])
    expect(p.says('This request is not open any more')).toBe(true)
    expect(p.named('This request is not open any more')?.props.role).toBe('text')
    expect(p.tapsOf('Allow')).toEqual([])
    expect(p.named('Allow')!.props.disabled).toBe(true)
  })
})

describe('a card that may not send has no live buttons', () => {
  test('for the first moment after it appears and after its request changes', async () => {
    const p = phone(permission('r5'))
    expect([...p.tapsOf('Allow'), ...p.tapsOf('Deny')]).toEqual([])
    await gap()
    const [old] = p.tapsOf('Allow')
    p.put(permission('r5', 'rm -rf build'))
    expect(p.tapsOf('Allow')).toEqual([])
    expect(p.named('Allow')!.props.disabled).toBe(true)
    old!.onTap?.()
    await wait(20)
    expect(p.writes).toEqual([])
    await gap()
    expect(p.tapsOf('Allow')).toHaveLength(1)
  })

  test('a finger on the old request never answers the new one', async () => {
    const p = phone(permission('r6'))
    await gap()
    const [old] = p.tapsOf('Allow')
    p.put(permission('r7', 'rm -rf build'))
    await gap()
    old!.onTap?.()
    await wait(20)
    expect(p.writes).toEqual([])
  })

  test('while offline or not paired, with the command still readable', async () => {
    const p = phone(permission('r8'))
    await gap()
    for (const link of ['offline', 'unpaired'] as const) {
      const [late] = p.tapsOf('Allow')
      p.net.link = link
      late!.onTap!()
      await wait(20)
      p.draw(p.first)
      expect([...p.tapsOf('Allow'), ...p.tapsOf('Deny')]).toEqual([])
      expect(p.says('Still connecting, try again in a moment')).toBe(true)
      expect(p.named('Still connecting, try again in a moment')?.props.role).toBe('text')
      p.net.link = 'live'
      p.draw(p.first)
      expect(p.tapsOf('Allow')).toHaveLength(1)
    }
    expect(p.writes).toEqual([])
  })
})

describe('a request that is not shown whole is only refused', () => {
  const grant: PendingRequest['grant'] = [{ type: 'addDirectories', directories: ['/tmp/x'] }]
  const LOADING = 'The full command is still loading, so it cannot be allowed yet. If it does not appear, open the chat again, or press Deny and ask for it again.'

  test('while its input is loading, also before the stream of the chat is up', async () => {
    const p = phone()
    const { input: _, ...short } = { ...permission('l1'), what: 'List files', grant }
    p.net.link = 'connecting'
    p.net.refusing = 'live'
    const ask = p.put(short)
    p.draw(ask, false, true)
    await gap()
    expect(p.says(LOADING)).toBe(true)
    expect(p.says('In short: List files')).toBe(true)
    expect(p.says('Still connecting, try again in a moment')).toBe(false)
    expect([...p.tapsOf('Allow'), ...p.tapsOf('Allow for this chat')]).toEqual([])
    p.tap('Deny')
    await wait(20)
    expect(p.writes).toEqual([{ session: S, rid: 'l1', decision: 'deny', message: 'The user denied this.' }])
  })

  test('until the input comes, and the note typed before stays', async () => {
    const p = phone()
    const { input, ...short } = permission('l2')
    p.put(short)
    p.type('Message with Deny (optional)', 'the other folder')
    await gap()
    p.put({ ...short, input })
    expect(p.says(LOADING)).toBe(false)
    expect(p.lines()).toContain('ls -la')
    expect(p.tapsOf('Allow')).toEqual([])
    await gap()
    expect(p.tapsOf('Allow')).toHaveLength(1)
    p.tap('Deny')
    await wait(20)
    expect(p.writes).toEqual([{ session: S, rid: 'l2', decision: 'deny', message: 'the other folder' }])
  })

  test('when the input came but does not show the change', async () => {
    const p = phone({ ...permission('l3'), tool: 'Edit', input: { changes: [{ path: '/a' }] }, grant })
    await gap()
    expect(p.says('The full change cannot be shown here, so it cannot be allowed. Press Deny and ask for it in another way.')).toBe(true)
    expect([...p.tapsOf('Allow'), ...p.tapsOf('Allow for this chat')]).toEqual([])
    expect(p.tapsOf('Deny')).toHaveLength(1)
  })

  test('a plan waits for its text, and one without text says so and can be approved', async () => {
    const p = phone()
    const plan: PendingRequest = { rid: 'l4', kind: 'question', tool: 'ExitPlanMode', at: Date.now() }
    p.put(plan)
    await gap()
    expect(p.says('The full plan is still loading, so it cannot be allowed yet. If it does not appear, open the chat again, or press Keep planning and ask for it again.')).toBe(true)
    expect(p.tapsOf('Approve and start')).toEqual([])
    expect(p.tapsOf('Keep planning')).toHaveLength(1)
    p.put({ ...plan, input: {} })
    await gap()
    expect(p.says('Claude did not write a plan. It starts without one if you approve.')).toBe(true)
    p.tap('Approve and start')
    await wait(20)
    expect(p.writes).toEqual([{ session: S, rid: 'l4', decision: 'allow' }])
  })
})

test('a plan is drawn whole while it waits for an answer', async () => {
  const code = Array.from({ length: 60 }, (_, i) => `line ${i}`)
  const table = Array.from({ length: 80 }, (_, i) => `| cell ${i} |`)
  const plan = [...Array.from({ length: 40 }, (_, i) => `- Step ${i}`), '', '> ~~~', ...code.map(line => `> quoted ${line}`), '> ~~~', '', '~~~', ...code, '~~~', '', '| Name |', '|---|', ...table, '', '[x]: run.sh', '', '[label](run:it)'].join('\n')
  const p = phone({ rid: 'l5', kind: 'question', tool: 'ExitPlanMode', input: { plan }, at: Date.now() })
  await gap()
  const drawn = p.lines().join('\n')
  for (const text of ['Step 39', 'quoted line 59', '\nline 59', 'cell 79', '[x]: run.sh', '[label](run:it)']) expect(drawn).toContain(text)
  expect(p.buttons().filter(label => label.startsWith('Show'))).toEqual([])
  expect(p.tapsOf('Approve and start')).toHaveLength(1)
})

test('a card says in words what is asked and why', () => {
  const p = phone({ ...permission('t1'), tool: 'Network', input: { host: 'example.com' }, reason: 'To fetch the list' })
  expect(p.says('Claude wants to use the network')).toBe(true)
  expect(p.says('To fetch the list')).toBe(true)
  expect(p.lines()).toContain('Connect to example.com')
  p.put({ ...permission('t2'), tool: 'Edit', input: { changes: [{ path: '/a', kind: { type: 'delete' }, diff: '' }] } })
  expect(p.says('Claude wants to delete a file')).toBe(true)
  p.put({ ...permission('t3'), input: { command: 'ls', description: 'List\u202e files' } })
  expect(p.says('Claude says: List\\u202e files')).toBe(true)
})

test('a press on a card that was replaced sends nothing, also when the id is used again', async () => {
  const p = phone(permission('t4'))
  await gap()
  const [old] = p.tapsOf('Deny')
  p.put({ ...permission('t4', 'rm -rf build'), at: Date.now() + 1 })
  await gap()
  old!.onTap!()
  await wait(20)
  expect(p.writes).toEqual([])
})

test('hidden characters of a question are written out and the answer keeps its own text', async () => {
  const label = 'Red\u202e'
  const p = phone({ ...question('t5'), questions: [{ question: 'Which\u200b?', header: 'He\u200bad', options: [{ label, description: 'Wa\u200brm' }] }] })
  await gap()
  for (const text of ['Which\\u200b?', 'He\\u200bad', 'Red\\u202e', 'Wa\\u200brm']) expect(p.says(text)).toBe(true)
  p.tap('Red\\u202e, Wa\\u200brm')
  await wait(20)
  expect(p.writes).toEqual([{ session: S, rid: 't5', decision: 'allow', answers: { 'Which\u200b?': label } }])
})

describe('questions', () => {
  test('one question sends on the first option tapped, once', async () => {
    const p = phone(question('q1'))
    expect(p.tapsOf('Red 0')).toEqual([])
    await gap()
    const [red] = p.tapsOf('Red 0')
    const [blue] = p.tapsOf('Blue 0')
    red!.onTap!()
    blue!.onTap!()
    await wait(20)
    expect(p.writes).toEqual([{ session: S, rid: 'q1', decision: 'allow', answers: { 'Which 0?': 'Red 0' } }])
  })

  test('several questions wait for all answers and for Send', async () => {
    const p = phone(question('q2', 2))
    await gap()
    p.tap('Red 0')
    await wait(20)
    expect(p.tapsOf('Send answers')).toEqual([])
    p.tap('Blue 1')
    await wait(20)
    expect(p.writes).toEqual([])
    p.tap('Send answers')
    await wait(20)
    expect(p.writes).toEqual([{ session: S, rid: 'q2', decision: 'allow', answers: { 'Which 0?': 'Red 0', 'Which 1?': 'Blue 1' } }])
  })
})

test('a permission warns once, also when its row is drawn again', async () => {
  const p = phone(permission('w1'))
  p.show(null)
  p.draw(p.first)
  await wait()
  expect(haptic.mock.calls).toEqual([['warning']])
})

test('a secret is typed hidden in the app and leaves the draft empty', async () => {
  const p = phone()
  const cards = asksOf(S, [], [{ id: 'abc', kind: 'secret', session: S, name: 'API_KEY', file: '/p/.env', note: 'for the shop', at: Date.now() }])
  p.core.set(S, cards)
  p.draw(cards[0]!)
  expect(p.buttons()).toEqual(['Show', 'Save', 'Decline'])
  expect(p.says('for the shop')).toBe(true)
  expect(setMasked.mock.lastCall?.[1]).toBe(true)
  await gap()
  p.tap('Save')
  p.type('Value', 'k-123')
  p.draw(cards[0]!)
  p.tap('Show')
  p.draw(cards[0]!)
  expect(setMasked.mock.lastCall?.[1]).toBe(false)
  p.tap('Save')
  await wait()
  expect(p.writes).toEqual([{ value: 'k-123' }])
  expect(setText.mock.calls).toEqual([['']])
  expect(p.core.draft(S, 's:abc')).toEqual({ picks: [], note: '' })
})

test('a problem says how many times it happened, above one', () => {
  const p = phone()
  const card = (count?: number) => p.draw(asksOf(S, [], [], [{ id: '1', kind: 'login', session: S, text: 'Log in again', at: Date.now(), count }])[0]!)
  card(3)
  expect(p.says('3 times')).toBe(true)
  card(1)
  expect(p.says('1 times')).toBe(false)
  card()
  expect(p.says('1 times')).toBe(false)
})

test('deleting files on the Mac is only allowed or declined', async () => {
  const p = phone()
  const cards = asksOf(S, [], [{ id: 'mac', kind: 'mac', session: S, command: 'rm -r build', cwd: '/p', paths: ['/p/build'], note: 'old build', at: Date.now() }])
  p.core.set(S, cards)
  p.draw(cards[0]!)
  expect(p.buttons()).toEqual(['Allow', 'Decline'])
  expect(p.lines()).toEqual(expect.arrayContaining(['/p/build', 'rm -r build']))
  await gap()
  p.tap('Allow')
  await wait()
  expect(p.writes).toEqual([{}])
})

test('a card this app does not know can be declined or opened in the browser', () => {
  const p = phone()
  const cards = asksOf(S, [], [{ id: 'new', kind: 'later', session: S, at: Date.now() }])
  p.core.set(S, cards)
  p.draw(cards[0]!)
  expect(p.buttons()).toEqual(['Open in browser', 'Decline'])
})

test('a secret can come from another project and be kept for all of them', async () => {
  const p = phone()
  const cards = asksOf(S, [], [{ id: 'abc', kind: 'secret', session: S, name: 'API_KEY', file: '/p/.env', keep: true, all: false, others: [{ project: '/shop', name: 'shop' }], at: Date.now() }])
  p.core.set(S, cards)
  p.draw(cards[0]!)
  expect(p.buttons()).toEqual(['Use the one from shop', 'Show', 'Use in all my projects', 'Save', 'Decline'])
  await gap()
  p.tap('Use in all my projects')
  p.draw(cards[0]!)
  p.tap('Use the one from shop')
  await wait()
  expect(p.writes).toEqual([{ use: '/shop', all: true }])
})
