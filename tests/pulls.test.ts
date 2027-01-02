import { describe, expect, test } from 'bun:test'
import type { Reply } from '../src/core/api'
import type { Pull } from '../src/core/contract'
import { createPulls, PULL_FRESH_MS, PULLS_AT_ONCE } from '../src/core/pulls'

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
const pull = (number: number, state: Pull['state'] = 'open'): Pull => ({ repo: 'a/b', number, title: 'Add a card', author: 'ann', state })
const refused = (status: number): Reply<Pull> => ({ ok: false, failure: 'refused', status, error: '' })
const good = (data: Pull): Reply<Pull> => ({ ok: true, status: 200, data })

function setup() {
  const asked: string[] = []
  const waiting = new Map<number, (reply: Reply<Pull>) => void>()
  const clock = { ms: 1e12 }
  let told = 0
  const pulls = createPulls(() => ({
    pull(repo, number) {
      asked.push(`${repo}/${number}`)
      return new Promise((resolve) => waiting.set(number, resolve))
    },
  }), () => clock.ms)
  pulls.subscribe(() => told++)
  const answer = async (number: number, reply: Reply<Pull>) => {
    waiting.get(number)!(reply)
    await settle()
  }
  return { pulls, asked, clock, answer, told: () => told }
}

describe('the state of a pull request', () => {
  test('is asked once, a few at a time, the last message first', async () => {
    const { pulls, asked, answer, told } = setup()
    for (const key of ['a/b#1', 'a/b#1', 'a/b#2', 'a/b#3', 'a/b#4', 'a/b#5']) pulls.ask(key)
    expect(asked).toEqual(['a/b/1', 'a/b/2', 'a/b/3'])
    expect(asked).toHaveLength(PULLS_AT_ONCE)
    await answer(1, good(pull(1)))
    expect(asked).toEqual(['a/b/1', 'a/b/2', 'a/b/3', 'a/b/5'])
    expect([pulls.get('a/b#1')?.state, pulls.get('a/b#2'), told()]).toEqual(['open', undefined, 1])
  })

  test('is asked again after a while, and the old one stays when the server does not know', async () => {
    const { pulls, asked, clock, answer } = setup()
    pulls.ask('a/b#1')
    await answer(1, good(pull(1)))
    clock.ms += PULL_FRESH_MS
    pulls.ask('a/b#1')
    await answer(1, refused(503))
    expect(pulls.get('a/b#1')?.state).toBe('open')
    clock.ms += PULL_FRESH_MS
    pulls.ask('a/b#1')
    await answer(1, good(pull(1, 'merged')))
    expect([pulls.get('a/b#1')?.state, asked.length]).toEqual(['merged', 3])
  })

  test('goes away when the pull request cannot be read any more, and an unknown state is not shown', async () => {
    const { pulls, clock, answer, told } = setup()
    pulls.ask('a/b#1')
    await answer(1, good(pull(1)))
    clock.ms += PULL_FRESH_MS
    pulls.ask('a/b#1')
    await answer(1, refused(404))
    expect([pulls.get('a/b#1'), told()]).toEqual([undefined, 2])
    pulls.ask('a/b#2')
    await answer(2, good(pull(2, 'locked' as Pull['state'])))
    expect([pulls.get('a/b#2'), told()]).toEqual([undefined, 2])
  })

  test('of another server does not come back after a clear', async () => {
    const { pulls, answer, told } = setup()
    pulls.ask('a/b#1')
    pulls.clear()
    await answer(1, good(pull(1)))
    expect([pulls.get('a/b#1'), told()]).toEqual([undefined, 0])
  })
})
