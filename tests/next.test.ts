import { describe, expect, mock, test } from 'bun:test'
import type { ClaudeState, OutboxItem, Project, Session } from '../src/core/contract'

mock.module('nitro-ui-core', () => ({ Platform: { OS: 'ios' } }))
mock.module('app-bdchrome', () => ({ BDChrome: { osVersion: () => 26, fontScale: () => 1 } }))

const { isWorking, needOf, nextWaiting, signalFor, stateOf, unfinished } = await import('../src/ui/next')
const { default: SHARED_CHAT } = await import('../src/core/shared-chat.cjs')
const { default: rows } = await import('./signals-state.json')

const projects: Project[] = [
  { id: 'w', name: 'workshop-app', path: '/w', org: 'Workshop' },
  { id: 'h', name: 'home-app', path: '/h', org: 'Home' },
]

const chat = (name: string, project: string | null, state: ClaudeState, kind?: string): Session => ({
  name,
  project,
  claude: { state, ask: kind ? { rid: name, kind, at: 1 } : null },
})

const sessions = [
  chat('loose', null, 'permission'),
  chat('question', 'w', 'permission', 'question'),
  chat('busy', 'w', 'working'),
  chat('permission', 'h', 'permission', 'permission'),
]

describe('nextWaiting', () => {
  test('counts permissions and questions and opens the first in list order', () => {
    expect(nextWaiting(sessions, projects)).toEqual({ count: 3, name: 'permission' })
  })

  test('leaves the excluded chat out and goes on from it, around the end of the list', () => {
    expect(nextWaiting(sessions, projects, 'permission')).toEqual({ count: 2, name: 'question' })
    expect(nextWaiting(sessions, projects, 'question')).toEqual({ count: 2, name: 'loose' })
    expect(nextWaiting(sessions, projects, 'loose')).toEqual({ count: 2, name: 'permission' })
    expect(nextWaiting(sessions, projects, 'busy')).toEqual({ count: 3, name: 'loose' })
  })

  test('an unknown excluded chat changes nothing', () => {
    expect(nextWaiting(sessions, projects, 'gone')).toEqual({ count: 3, name: 'permission' })
  })

  test('the other states do not wait for you', () => {
    const states: ClaudeState[] = ['working', 'background', 'needs-you', 'limit', 'idle', 'ended', 'unknown']
    const others: Session[] = [...states.map((state) => chat(state, 'h', state)), { name: 'shell' }]
    expect(nextWaiting(others, projects)).toEqual({ count: 0, name: null })
  })

  test('a chat that works waits for you when a card of it is open', () => {
    const busy: Session = { name: 'mac', project: 'h', claude: { state: 'working', status: { key: 'working', needs: true } } }
    expect(nextWaiting([busy, chat('other', 'h', 'working')], projects)).toEqual({ count: 1, name: 'mac' })
  })

  test('the only waiting chat has no next one', () => {
    expect(nextWaiting([chat('only', 'h', 'permission')], projects, 'only')).toEqual({ count: 0, name: null })
  })
})

describe('signals', () => {
  test('state, need and working follow the shared signal for every row', () => {
    for (const { label, claude } of rows as unknown as { label: string; claude: NonNullable<Session['claude']> }[]) {
      const sig = SHARED_CHAT.signalOf(claude)
      expect([label, signalFor(claude).id]).toEqual([label, sig.id])
      expect([label, stateOf(claude).word]).toEqual([label, sig.long])
      expect([label, needOf(claude) !== null]).toEqual([label, sig.counts])
      expect([label, isWorking({ name: label, claude })]).toEqual([label, ['working', 'quiet', 'background'].includes(sig.id)])
    }
  })

  test('the waiting count is the you count of the rollup', () => {
    const list = (rows as unknown as { claude: NonNullable<Session['claude']> }[]).map(({ claude }, i): Session => ({ name: `c${i}`, project: 'h', claude }))
    expect(nextWaiting(list, projects).count).toBe(SHARED_CHAT.rollupOf(list.map((one) => one.claude!)).you)
  })
})

describe('unfinished', () => {
  const quiet = { working: false, outbox: [], queued: [] }
  const at = (key: string, extra = {}) => unfinished({ state: 'idle', status: { key, ...extra } }, quiet)

  test('a chat at rest can close at once', () => {
    expect(['done', 'idle', 'stopped', 'error', 'ended'].map((key) => at(key))).toEqual([null, null, null, null, null])
    expect(unfinished({ state: 'needs-you' }, quiet)).toBe(null)
  })

  test('everything else says why it is not finished', () => {
    expect(at('working')).toBe('it is working')
    expect(at('agents', { agents: 2 })).toBe('2 agents working')
    expect(at('command', { commands: 1 })).toBe('1 command running')
    expect(at('waiting', { queued: 1 })).toBe('a message is queued')
    expect(at('idle', { servers: 1 })).toBe('a server it started is running')
    expect(['permission', 'question', 'limit', 'waiting', 'new-key'].map((key) => at(key))).not.toContain(null)
    expect(unfinished(null, quiet)).toBe('its state is not known')
  })

  test('counts what only the phone knows yet', () => {
    const item: OutboxItem = { id: '1', session: 's', text: 'Go on', mode: 'now', state: 'sending', at: 1, error: null }
    expect(unfinished({ state: 'idle' }, { ...quiet, outbox: [item] })).toBe('a message has not gone out yet')
    expect(unfinished({ state: 'idle' }, { ...quiet, working: true })).toBe('it is working')
  })
})
