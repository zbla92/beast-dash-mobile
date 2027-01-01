import { describe, expect, test } from 'bun:test'
import type { ChatState, Turn } from '../src/core/contract'
import { openingOf, type Left, type Opening } from '../src/core/opening'
import { rowsOf } from '../src/core/rows'

const asked = (id: string): Turn => ({ id, role: 'user', text: id, ts: 1 })
const answer = (id: string, more: Partial<Turn> = {}): Turn => ({ id, role: 'assistant', ts: 2, answered: true, steps: [{ k: 'text', text: id, end: true }], ...more })
const event = (id: string, more: Partial<Turn> = {}): Turn => ({ id, role: 'event', text: id, status: 'completed', ts: 3, ...more })
const state = (turns: Turn[], more: Partial<ChatState> = {}): ChatState => ({ name: 'demo', loaded: true, turns, live: null, working: false, asks: [], queued: [], outbox: [], tasks: [], background: null, since: null, link: 'live', ...more }) as unknown as ChatState
const open = (now: ChatState, left?: Left, last: Opening | null = null) => openingOf(last, now, rowsOf(now), left)
const at = (now: ChatState, left?: Left) => open(now, left)?.at?.key ?? null

const talk = [asked('u1'), answer('a1'), asked('u2'), answer('a2')]
const updated = [...talk, event('e1', { replaced: true }), answer('a3', { replaced: true }), event('e2'), answer('a4')]

describe('where a chat opens', () => {
  test('at your last message once it is answered', () => {
    expect(open(state(talk))?.at).toEqual({ key: 'u2', type: 'user', alignment: 0 })
    expect(at(state(updated))).toBe('u2')
  })

  test('at the end when you read the last answer, and at the first new update when one came since', () => {
    expect(at(state(talk), { seen: 'a2' })).toBeNull()
    expect(at(state(updated), { seen: 'a2' })).toBe('e2')
    expect(at(state(updated), { seen: 'a1' })).toBe('u2')
  })

  test('at the end while Claude works or something waits for you', () => {
    expect(at(state([...talk, asked('u3')]))).toBeNull()
    expect(at(state(talk, { working: true }))).toBeNull()
    expect(at(state(talk, { asks: [{ rid: 'r', what: 'Run it?' }] as unknown as ChatState['asks'] }))).toBeNull()
    expect(at(state([asked('u1'), answer('a1', { answered: false })]))).toBeNull()
  })

  test('where you left it, if that row is still there', () => {
    const spot = { key: 'u1', type: 'user' as const, alignment: 0.4 }
    expect(open(state(talk), { at: spot })?.at).toEqual(spot)
    expect(at(state(talk), { at: { ...spot, key: 'gone' } })).toBe('u2')
  })

  test('moves on when a newer answer loads, and goes to the end when Claude turns out to be working', () => {
    const first = open(state(talk.slice(0, 2)))!
    expect(first.at?.key).toBe('u1')
    const next = open(state(talk), undefined, first)!
    expect(next.at?.key).toBe('u2')
    expect(open(state(talk, { working: true }), undefined, next)?.at).toBeNull()
    expect(open(state(talk), undefined, next)).toBe(next)
    expect(open(state([...talk, asked('u3')]), undefined, next)?.at).toBeNull()
  })

  test('waits for the messages to load', () => {
    expect(open(state([], { loaded: false }))).toBeNull()
  })
})
