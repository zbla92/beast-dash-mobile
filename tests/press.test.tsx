import { afterEach, describe, expect, mock, test } from 'bun:test'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { ReactNode } from 'react'

type Node = { type: string; props: Record<string, any>; children: Node[] }

const State = { Possible: 0, Began: 1, Changed: 2, Ended: 3, Cancelled: 4, Failed: 5 }
const frame = { x: 40, y: 300, width: 300, height: 52 }
const view = { getFrameInWindow: () => ({ ...frame }) }

class Tap {
  onTap?: () => void
}

class Hold {
  state = State.Possible
  at = { x: 0, y: 0 }
  onLongPress?: (recognizer: Hold, on: typeof view) => void
  location() {
    return this.at
  }
  send(state: number, x: number, y: number) {
    this.state = state
    this.at = { x, y }
    this.onLongPress?.(this, view)
  }
}

mock.module('nitro-ui-core', () => ({ Platform: { OS: 'android' } }))
mock.module('nitro-ui-glass', () => ({ isLiquidGlassSupported: false, LiquidGlassContainerView: 'View', LiquidGlassView: 'View' }))
mock.module('nitro-links', () => ({ Linking: {} }))
mock.module('app-bdtext', () => ({ RichText: 'RichText' }))
mock.module('app-bdchrome', () => ({
  Accessible: 'Accessible', Shimmer: 'Shimmer', ShowPage: 'ShowPage', Spinner: 'Spinner',
  BDChrome: { osVersion: () => 36, fontScale: () => 1, reduceMotion: () => false, reduceTransparency: () => false },
}))
mock.module('nitro-ui-renderer/hybrids', () => ({ ImageFactory: {}, ImageLoader: class {} }))
mock.module('nitro-ui-renderer', () => ({
  AnimationCurve: {}, GestureRecognizerState: State, Keyboard: {}, ListDataSource: class {},
  Image: 'Image', List: 'List', ScrollView: 'ScrollView', ScrollViewContent: 'ScrollViewContent', Text: 'Text', TextInput: 'TextInput', View: 'View',
  LongPressGestureRecognizer: Hold, TapGestureRecognizer: Tap,
  useKeyboardInset: () => 0, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))

const { PillButton } = await import('../src/ui/kit')
const fromRenderer = createRequire(realpathSync(new URL('../node_modules/nitro-ui-renderer/package.json', import.meta.url).pathname))
const createReconciler = fromRenderer('react-reconciler')

const put = (parent: Node, child: Node) => void parent.children.push(child)
const nothing = () => {}
const reconciler = createReconciler({
  supportsMutation: true, supportsMicrotasks: true, isPrimaryRenderer: true, noTimeout: -1, NotPendingTransition: null, HostTransitionContext: { $$typeof: Symbol.for('react.context'), _currentValue: null, _currentValue2: null },
  createInstance: (type: string, props: Node['props']): Node => ({ type, props, children: [] }),
  shouldSetTextContent: (type: string) => type === 'Text',
  appendInitialChild: put, appendChild: put, appendChildToContainer: put, insertBefore: put, insertInContainerBefore: put,
  removeChild: nothing, removeChildFromContainer: nothing,
  clearContainer: (root: Node) => { root.children = [] },
  commitUpdate: (node: Node, _type: string, _before: unknown, props: Node['props']) => { node.props = props },
  finalizeInitialChildren: () => false, getRootHostContext: () => ({}), getChildHostContext: (parent: unknown) => parent, getPublicInstance: (node: Node) => node,
  prepareForCommit: () => null, resetAfterCommit: nothing, detachDeletedInstance: nothing, preparePortalMount: nothing,
  scheduleTimeout: setTimeout, cancelTimeout: clearTimeout, scheduleMicrotask: queueMicrotask,
  setCurrentUpdatePriority: nothing, getCurrentUpdatePriority: () => 32, resolveUpdatePriority: () => 32,
  shouldAttemptEagerTransition: () => false, trackSchedulerEvent: nothing, resolveEventTimeStamp: () => -1.1, resolveEventType: () => null, requestPostPaintCallback: nothing,
  maySuspendCommit: () => false, preloadInstance: () => true, startSuspendingCommit: nothing, suspendInstance: nothing, waitForCommitToBeReady: () => null,
})

const every = (node: Node): Node[] => [node, ...node.children.flatMap(every)]
const press = mock(() => {})

afterEach(() => {
  press.mockClear()
  frame.y = 300
})

function button(disabled = false) {
  const root: Node = { type: 'root', props: {}, children: [] }
  const fiber = reconciler.createContainer(root, 1, null, false, null, '', console.error, console.error, console.error, null)
  const show = (element: ReactNode) => {
    reconciler.updateContainerSync(element, fiber, null, null)
    reconciler.flushSyncWork()
  }
  show(<PillButton title="Restart now" kind="primary" disabled={disabled} onPress={press} />)
  const gestures = every(root).flatMap((node) => (node.props.gestureRecognizers ?? []) as unknown[])
  return { tap: gestures.find((one) => one instanceof Tap), hold: gestures.find((one) => one instanceof Hold) }
}

describe('a button on Android', () => {
  test('counts a press that Android does not take as a tap', () => {
    const { hold } = button()
    hold!.send(State.Began, 100, 20)
    hold!.send(State.Changed, 112, 32)
    expect(press).toHaveBeenCalledTimes(0)
    hold!.send(State.Ended, 112, 32)
    expect(press).toHaveBeenCalledTimes(1)
  })

  test('counts a tap once', () => {
    const { tap, hold } = button()
    hold!.send(State.Began, 100, 20)
    tap!.onTap!()
    hold!.send(State.Ended, 100, 20)
    expect(press).toHaveBeenCalledTimes(1)
  })

  test('counts a TalkBack activation once, and the slow press after it too', () => {
    const { tap, hold } = button()
    tap!.onTap!()
    hold!.send(State.Began, 150, 26)
    hold!.send(State.Ended, 150, 26)
    expect(press).toHaveBeenCalledTimes(1)
    hold!.send(State.Began, 100, 20)
    hold!.send(State.Ended, 100, 20)
    expect(press).toHaveBeenCalledTimes(2)
  })

  test('leaves out a finger that slides away, scrolls or is taken by another gesture', () => {
    const { hold } = button()
    hold!.send(State.Began, 100, 20)
    hold!.send(State.Ended, 100, 60)
    hold!.send(State.Began, 100, 20)
    frame.y = 285
    hold!.send(State.Ended, 100, 20)
    hold!.send(State.Began, 100, 20)
    hold!.send(State.Cancelled, 100, 20)
    expect(press).toHaveBeenCalledTimes(0)
  })

  test('does nothing while it is off', () => {
    expect(button(true)).toEqual({ tap: undefined, hold: undefined })
  })
})
