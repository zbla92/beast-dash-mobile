import { describe, expect, mock, test } from 'bun:test'
import type { ClaudeInfo, Glance, Session } from '../src/core/contract'

mock.module('nitro-ui-core', () => ({ Platform: { OS: 'ios' } }))
mock.module('app-bdchrome', () => ({ Accessible: null, Spinner: null, BDChrome: { osVersion: () => 26, fontScale: () => 1, reduceTransparency: () => false } }))
mock.module('app-bdtext', () => ({ RichText: null }))
mock.module('nitro-ui-glass', () => ({ isLiquidGlassSupported: false, LiquidGlassContainerView: null, LiquidGlassView: null }))
mock.module('nitro-links', () => ({ Linking: null }))
mock.module('nitro-ui-renderer', () => ({
  AnimationCurve: {}, Application: null, GestureRecognizerState: {}, Image: null, List: null, ListDataSource: null, PanGestureRecognizer: null, LongPressGestureRecognizer: null,
  ScrollView: null, ScrollViewContent: null, TapGestureRecognizer: null, Text: null, TextInput: null, useKeyboardInset: null, useSafeAreaInsets: null, useWindowScene: null, View: null,
}))

const { glanceModel, pollGlance } = await import('../src/ui/Glance')

const NOW = 1_000_000_000
const glance: Glance = { now: 'Running vitest run', nowAt: NOW - 120_000, steps: ['Read app.ts', 'Edit app.ts'], turnAt: NOW - 240_000, agents: [], commands: [], servers: [] }
const chat = (claude: Partial<ClaudeInfo>): Session => ({ name: 'worker-api', claude: { state: 'working', since: NOW - 240_000, ...claude } })
const labels = (model: ReturnType<typeof glanceModel>) => model!.rows.map((row) => row.label)

describe('the glance sheet', () => {
  test('a working chat shows what it does now and before', () => {
    const model = glanceModel(chat({}), glance, 'live', null, NOW)
    expect(model).toMatchObject({ time: '4m', unanswerable: false })
    expect(labels(model)).toEqual(['Now', 'Before', 'Turn'])
  })

  test('before the answer it shows the time and a skeleton, and an old server leaves the state rows', () => {
    expect(glanceModel(chat({}), undefined, 'live', null, NOW)!.rows.map((row) => [row.label, row.kind])).toEqual([['Now', 'big'], ['Before', 'skeleton'], ['Turn', 'plain']])
    expect(labels(glanceModel(chat({}), null, 'live', null, NOW))).toEqual(['Turn'])
  })

  test('offline shows the saved state and no steps', () => {
    const model = glanceModel(chat({}), glance, 'offline', NOW - 60_000, NOW + 600_000)
    expect(model!.time).toBe('3m')
    expect(labels(model)).toEqual(['Turn', ''])
    expect(model!.rows.at(-1)!.text).toStartWith('Offline · as of ')
  })

  test('a read question or failure can be closed without a reply, only on a server that says so', () => {
    const read = (status: ClaudeInfo['status']) => glanceModel(chat({ state: 'needs-you', status }), undefined, 'live', null, NOW)!.unanswerable
    expect(read({ key: 'idle', open: 'question', asks: 'Which one?' })).toBe(true)
    expect(read({ key: 'idle', open: 'failed' })).toBe(true)
    expect(read({ key: 'done', open: null, asks: 'Which one?' })).toBe(false)
    expect(glanceModel(chat({ state: 'error' }), undefined, 'live', null, NOW)!.unanswerable).toBe(false)
  })

  test('it polls one request at a time and stops when closed or when the server has no route', async () => {
    const waits: number[] = []
    const timers = spyOnTimers(waits)
    let status = 200
    let asked = 0
    const api = () => ({ glance: async () => {
      asked++
      return status === 200 ? { ok: true as const, status, data: glance } : { ok: false as const, failure: 'refused' as const, status, error: 'not found' }
    } }) as never
    const seen: (Glance | null)[] = []
    const stop = pollGlance('one', api, (next) => seen.push(next))
    await timers.settle()
    expect([asked, seen, waits]).toEqual([1, [glance], [3000]])
    stop()
    await timers.run()
    expect(asked).toBe(1)
    status = 404
    pollGlance('two', api, (next) => seen.push(next))
    await timers.settle()
    expect([asked, seen.at(-1), waits]).toEqual([2, null, [3000]])
    seen.length = 0
    status = 500
    pollGlance('three', api, (next) => seen.push(next))
    await timers.settle()
    expect([asked, seen.at(-1), waits]).toEqual([3, null, [3000, 3000]])
    timers.restore()
  })
})

function spyOnTimers(waits: number[]) {
  const { setTimeout: later, clearTimeout: cancel } = globalThis
  const due = new Map<number, () => unknown>()
  let id = 0
  globalThis.setTimeout = ((run: () => unknown, ms: number) => {
    waits.push(ms)
    due.set(++id, run)
    return id
  }) as unknown as typeof setTimeout
  globalThis.clearTimeout = ((timer: number) => void due.delete(timer)) as unknown as typeof clearTimeout
  return {
    settle: async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve()
    },
    run: async () => {
      for (const [timer, run] of [...due]) {
        due.delete(timer)
        await run()
      }
    },
    restore: () => Object.assign(globalThis, { setTimeout: later, clearTimeout: cancel }),
  }
}
