import { describe, expect, mock, test } from 'bun:test'
import type { ClaudeInfo, Link, PlanSummary, Project, Session } from '../src/core/contract'
import type { Removal } from '../src/ui/Swipe'

mock.module('nitro-ui-core', () => ({ Platform: { OS: 'ios' } }))
mock.module('app-bdchrome', () => ({ Accessible: null, Spinner: null, BDChrome: { osVersion: () => 26, fontScale: () => 1, reduceTransparency: () => false } }))
mock.module('app-bdtext', () => ({ RichText: null }))
mock.module('nitro-ui-glass', () => ({ isLiquidGlassSupported: false, LiquidGlassContainerView: null, LiquidGlassView: null }))
mock.module('nitro-links', () => ({ Linking: null }))
mock.module('nitro-ui-renderer', () => ({
  AnimationCurve: {},
  Application: null,
  useWindowScene: null,
  GestureRecognizerState: {},
  Image: null,
  List: null,
  ListDataSource: null,
  PanGestureRecognizer: null,
  LongPressGestureRecognizer: null,
  ScrollView: null,
  ScrollViewContent: null,
  TapGestureRecognizer: null,
  Text: null,
  TextInput: null,
  useKeyboardInset: null,
  useSafeAreaInsets: null,
  View: null,
}))

const { chatItems, sameItem } = await import('../src/ui/Chats')
const { dotLift, settledRemovals, staysOpen, swipeOffset } = await import('../src/ui/Swipe')
const nameOf = (session: Session) => session.name

const NOW = 1_000_000_000

const projects: Project[] = [
  { id: 'w', name: 'todo-api', path: '/w', org: 'Workshop', primary: 'backend' },
  { id: 'h', name: 'recipe-box', path: '/h', org: 'Home', framework: 'next' },
]

const chat = (name: string, project: string | null, claude: Partial<ClaudeInfo> = {}): Session => ({
  name,
  project,
  claude: { state: 'idle', since: NOW - 60_000, ...claude },
})

const sessions = [
  chat('loose', null),
  chat('ask', 'w', { state: 'permission', ask: { rid: 'r', kind: 'permission', tool: 'Bash', input: { command: 'npm test\nnpm run lint' }, at: 1 } }),
  chat('idle', 'w', { lastPrompt: 'Tone it down' }),
  chat('done', 'h', { state: 'needs-you', lastMessage: 'All done.' }),
]

const build = (over: { sessions?: Session[]; plans?: PlanSummary[]; link?: Link; savedAt?: number | null; loaded?: boolean; swiped?: string; removals?: ReadonlyMap<string, Removal<Session>>; now?: number } = {}) =>
  chatItems({ sessions, projects, plans: null, loaded: true, link: 'live', savedAt: null, now: NOW, swiped: null, removals: new Map(), open: () => {}, glance: () => {}, grab: () => {}, swipe: () => {}, remove: () => {}, retry: () => {}, browser: () => {}, ...over })

const rowOf = (items: ReturnType<typeof build>, key: string) => {
  const found = items.find((item) => item.type === 'chat' && item.key === key)
  if (found?.type !== 'chat') throw new Error(key)
  return found.data
}

describe('chat list items', () => {
  test('a group counts who needs you, what is new and what works, and a changed count redraws the label', () => {
    const counts = (list: Session[]) => build({ sessions: list }).flatMap((item) => (item.type === 'org' ? [[item.data.name, item.data.you, item.data.fresh, item.data.machine]] : []))
    const busy = chat('busy', 'w', { state: 'working' })
    expect(counts([...sessions, busy])).toEqual([['Home', 0, 1, 0], ['Workshop', 1, 0, 1], ['Other', 0, 0, 0]])
    const label = (list: Session[]) => build({ sessions: list }).find((item) => item.key === 'org:Workshop')!
    expect(sameItem(label(sessions), label(sessions))).toBe(true)
    expect(sameItem(label(sessions), label([...sessions, busy]))).toBe(false)
  })

  test('a title, then one labelled panel per org with the rest under Other', () => {
    expect(build().map((item) => item.key)).toEqual(['title', 'org:Home', 'done', 'org:Workshop', 'ask', 'idle', 'org:', 'loose'])
    expect(build().flatMap((item) => (item.type === 'org' ? [item.data.name] : []))).toEqual(['Home', 'Workshop', 'Other'])
    expect(['done', 'ask', 'idle', 'loose'].map((key) => [rowOf(build(), key).first, rowOf(build(), key).last])).toEqual([[true, true], [true, false], [false, true], [true, true]])
  })

  test('a saved list keeps its colours and only an offline one loses them', () => {
    const lit = (link: Link) => rowOf(build({ link, savedAt: NOW - 30_000 }), 'done')
    expect(lit('stale')).toMatchObject({ live: false, lit: true, age: '30s' })
    expect(lit('offline')).toMatchObject({ live: false, lit: false })
  })

  test('the preview is the ask, else the prompt of a working chat, else the last message, on one line', () => {
    expect(rowOf(build(), 'ask').preview).toBe('Bash: npm test npm run lint')
    expect(rowOf(build({ sessions: [chat('idle', 'w', { state: 'working', lastPrompt: 'Tone it down' })] }), 'idle').preview).toBe('Tone it down')
    expect(rowOf(build(), 'done').preview).toBe('All done.')
    expect(rowOf(build(), 'loose').preview).toBe('New chat')
  })

  test('a command or pasted text in the last prompt shows without its tags', () => {
    const preview = (lastPrompt: string) => rowOf(build({ sessions: [chat('one', 'w', { state: 'working', lastPrompt })] }), 'one').preview
    expect(preview('<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>')).toBe('/clear')
    expect(preview('<command-message>model</command-message>\n<command-name>/model</command-name>\n<command-args>opus</command-args>')).toBe('/model opus')
    expect(preview('Look at <pasted_content id="1">this log</pasted_content>')).toBe('Look at this log')
    expect(preview('Look at this <pasted_content id="1')).toBe('Look at this')
  })

  test('a notice from a background task is not your prompt: the last message shows, without its Markdown', () => {
    const preview = (claude: Partial<ClaudeInfo>) => rowOf(build({ sessions: [chat('one', 'w', claude)] }), 'one').preview
    const lastPrompt = '<task-notification> <task-id>bi0pjkexd</task-id> <tool-use-id>toolu_01'
    expect(preview({ lastPrompt, lastMessage: '**Reply "go"** to start:\n\n1. Open `app.ts`\n- see [the plan](docs/plan.md)' })).toBe('Reply "go" to start: Open app.ts see the plan')
    expect(preview({ lastPrompt: '[Cross-session idle notice] api is idle', lastMessage: 'Done.' })).toBe('Done.')
    expect(preview({ lastPrompt })).toBe('')
  })

  test('only a chat that waits for you has a filled tag', () => {
    expect(['ask', 'idle', 'done'].map((key) => [rowOf(build(), key).word, rowOf(build(), key).tag])).toEqual([['Allow', true], ['', false], ['Done', false]])
  })

  test('a chat that works while a card waits says it needs you', () => {
    const at = (needs: boolean) => build({ sessions: [chat('one', 'w', { state: 'working', status: { key: 'working', needs } })] })
    const row = (needs: boolean) => at(needs).find((item) => item.key === 'one')!
    expect(rowOf(at(true), 'one')).toMatchObject({ word: 'Needs you', tag: true, shape: 'bang' })
    expect(rowOf(at(false), 'one')).toMatchObject({ word: 'Working', tag: false, shape: 'dots' })
    expect(sameItem(row(false), row(true))).toBe(false)
  })

  test('a list that is not live says so on every row and counts the age from the save', () => {
    expect(rowOf(build({ link: 'offline', savedAt: NOW }), 'ask').live).toBe(false)
    expect(rowOf(build({ link: 'offline', savedAt: NOW - 30_000 }), 'idle').age).toBe('30s')
  })

  test('an offline list freezes the durations at the saved time and says so in a bar', () => {
    const busy = [chat('one', 'w', { state: 'working', since: NOW - 300_000 })]
    const at = (now: number) => build({ sessions: busy, link: 'offline', savedAt: NOW - 60_000, now })
    expect(rowOf(at(NOW), 'one').duration).toBe('4m')
    expect(rowOf(at(NOW + 600_000), 'one').duration).toBe('4m')
    const banner = at(NOW).find((item) => item.type === 'banner')
    expect(banner?.type === 'banner' && banner.data.words).toStartWith('Offline · showing ')
  })

  test('a server without the new fields still gives the words of each state', () => {
    const words = (claude: Partial<ClaudeInfo>) => rowOf(build({ sessions: [chat('one', 'w', claude)] }), 'one').word
    expect((['permission', 'working', 'needs-you', 'error', 'limit', 'idle'] as const).map((state) => words({ state }))).toEqual(['Allow', 'Working', 'Done', 'Failed', 'Limit', ''])
  })

  test('a change in one chat changes only its row and the count of its group', () => {
    const before = build()
    const after = build({ sessions: sessions.map((session) => (session.name === 'idle' ? chat('idle', 'w', { state: 'working', lastPrompt: 'Tone it down' }) : session)) })
    expect(after.filter((item, i) => !sameItem(before[i]!, item)).map((item) => item.key)).toEqual(['org:Workshop', 'idle'])
  })

  test('a chat that joins a group moves the panel corner off the old last row', () => {
    const before = build()
    const after = build({ sessions: [...sessions, chat('more', 'w')] })
    expect(sameItem(before[5]!, after[5]!)).toBe(false)
  })

  test('a chat with a plan carries its progress, amber while a question waits, and is drawn again when the plan moves', () => {
    const plan = { id: 'w/menu', sessions: ['idle'], archived: null, done: 2, total: 8, pct: 25, complete: false, waiting: [] } as unknown as PlanSummary
    const at = (over: Partial<PlanSummary>) => build({ plans: [{ ...plan, ...over }] })
    const row = (items: ReturnType<typeof build>) => items.find((item) => item.key === 'idle')!
    expect(rowOf(at({}), 'ask').planPct).toBeNull()
    expect(rowOf(at({}), 'idle')).toMatchObject({ planPct: 25, planTint: '#4f9dff', planWords: 'plan, 2 of 8 tasks done' })
    expect(rowOf(at({ waiting: [{}] as PlanSummary['waiting'] }), 'idle')).toMatchObject({ planTint: '#f5b342', planWords: 'plan, 2 of 8 tasks done, a question waits' })
    expect(rowOf(at({ done: 8, pct: 100, complete: true }), 'idle').planTint).toBe('#40c977')
    expect(rowOf(at({ archived: '2027-01-02' }), 'idle').planPct).toBeNull()
    expect(sameItem(row(at({})), row(at({ done: 3, pct: 38 })))).toBe(false)
  })

  test('a killed chat that the server dropped leaves from its own place, and a chat that ended elsewhere is just gone', () => {
    const at = sessions.findIndex((session) => session.name === 'ask')
    const rest = sessions.filter((session) => session.name !== 'ask')
    const keys = (items: ReturnType<typeof build>) => items.map((item) => item.key)
    const removals = new Map([['ask', { busy: true, error: '', item: sessions[at], before: sessions.slice(0, at).map((session) => session.name) }]])
    expect(rowOf(build({ removals }), 'ask')).toMatchObject({ busy: true, leaving: false })
    const leaving = build({ sessions: rest, removals })
    expect(keys(leaving)).toEqual(keys(build()))
    expect(rowOf(leaving, 'ask')).toMatchObject({ busy: true, leaving: true })
    expect(keys(build({ sessions: rest }))).not.toContain('ask')
  })

  test('chats killed together leave from their own places, whichever was killed first', () => {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((name) => ({ ...sessions[0]!, name }))
    const killA: [string, Removal<Session>] = ['a', { busy: true, error: '', item: a, before: [] }]
    const killB: [string, Removal<Session>] = ['b', { busy: true, error: '', item: b, before: ['a'] }]
    const names = (left: typeof sessions, removals: Parameters<typeof build>[0]) =>
      build({ sessions: left, ...removals }).flatMap((item) => (item.type === 'chat' ? [item.key] : []))
    expect(names([c!, d!], { removals: new Map([killB, killA]) })).toEqual(['a', 'b', 'c', 'd'])
    expect(names([c!, d!], { removals: new Map([killB]) })).toEqual(['b', 'c', 'd'])
  })

  test('a chat that comes back under a killed name starts clean', () => {
    const busy = new Map([['ask', { busy: true, error: '' }]])
    const rest = sessions.filter((session) => session.name !== 'ask')
    expect(settledRemovals(sessions, busy, nameOf)).toBe(busy)
    const gone = settledRemovals(rest, busy, nameOf)
    expect(gone.get('ask')).toMatchObject({ busy: true, gone: true })
    expect(settledRemovals(rest, gone, nameOf)).toBe(gone)
    expect(settledRemovals(sessions, gone, nameOf).size).toBe(0)
    const failed = new Map([['ask', { busy: false, error: 'Not confirmed' }]])
    expect(settledRemovals(sessions, failed, nameOf)).toBe(failed)
    expect(settledRemovals(rest, failed, nameOf).size).toBe(0)
  })

  test('a waiting dot rises once in each round and rests in between', () => {
    expect([-50, 0, 360, 720, 1000, 1560].map((ms) => Math.round(dotLift(ms) * 100) / 100)).toEqual([0, 0, 1, 0, 0, 1])
  })

  test('a swipe opens only its row, and a failed kill leaves its error there', () => {
    const before = build()
    const open = build({ swiped: 'idle' })
    const failed = build({ removals: new Map([['idle', { busy: false, error: 'Not live' }]]) })
    expect(open.filter((item, i) => !sameItem(before[i]!, item)).map((item) => item.key)).toEqual(['idle'])
    expect(rowOf(open, 'idle')).toMatchObject({ swiped: true, busy: false, error: '' })
    expect(rowOf(failed, 'idle')).toMatchObject({ swiped: false, error: 'Not live' })
  })

  test('a row follows the finger to the left as far as the button, and stays open past the half or after a flick', () => {
    expect([swipeOffset(0, 40), swipeOffset(0, -30), swipeOffset(0, -300), swipeOffset(-88, 30)]).toEqual([0, -30, -130.4, -58])
    expect([staysOpen(-40, 0), staysOpen(-50, 0), staysOpen(-20, -600), staysOpen(-60, 600)]).toEqual([false, true, true, false])
  })

  test('an outdated link has a banner with the browser, an unpaired one only retries', () => {
    const outdated = build({ link: 'app-too-old' })[1]!
    const unpaired = build({ link: 'unpaired' })[1]!
    expect(outdated.type === 'banner' && [outdated.data.words, typeof outdated.data.browser]).toEqual(['Update the app', 'function'])
    expect(unpaired.type === 'banner' && [unpaired.data.words, unpaired.data.browser]).toEqual(['Not paired', undefined])
    expect(build({ link: 'app-too-old' })[0]!.type).toBe('title')
    expect(build({ link: 'offline' }).some((item) => item.type === 'banner')).toBe(false)
  })

  test('an empty list knows whether the server has answered', () => {
    expect(build({ sessions: [], loaded: false })).toEqual([{ type: 'title', key: 'title', data: {} }, { type: 'empty', key: 'empty', data: { loaded: false } }])
  })
})
