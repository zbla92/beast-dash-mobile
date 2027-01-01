import { describe, expect, it } from 'bun:test'
import type { Row, ToolStep, Turn } from '../src/core/contract'
import { counterOf, createFinds, hitsOf, markRuns, partsOf, search, stepFind, type Find } from '../src/core/find'
import { rowsOf } from '../src/core/rows'

const para = (key: string, text: string): Row => ({ key, kind: 'para', hash: text, data: { kind: 'para', runs: [{ text }] } })
const user = (key: string, text: string): Row => ({ key, kind: 'user', hash: text, data: { turnId: key, text, ts: null, queued: false } })
const event = (key: string, text: string, out = ''): Row => ({ key, kind: 'event', hash: text, data: { turnId: key, text, out, ts: null, tone: 'shell' } })
const tool = (id: string, cmd: string): ToolStep => ({ k: 'tool', id, name: 'Bash', what: cmd, cmd, done: true })
const tools = (key: string, steps: ToolStep[]): Row => ({ key, kind: 'tools', hash: key, data: { turnId: key, steps, live: false } })
const end: Row = { key: 'end', kind: 'end', hash: '1', data: { working: false, since: null, background: null, tasks: [], toolRunning: false } }

const five = [para('a', 'cat one'), para('b', 'cat two'), para('c', 'cat three'), para('d', 'cat four'), para('e', 'cat five'), end]
const current = (find: Find) => find.hits[find.index]?.key

describe('find in chat', () => {
  it('says when nothing matches', () => {
    const find = search(null, five, 'zebra', false)
    expect(find.hits).toEqual([])
    expect(find.index).toBe(-1)
    expect(find.place).toBeNull()
    expect(counterOf(find)).toBe('No matches')
    expect(stepFind(find, five, 1)).toBe(find)
  })

  it('has nothing to say for an empty query', () => {
    const find = search(null, five, '', false)
    expect(find.hits).toEqual([])
    expect(counterOf(find)).toBe('')
    expect(find.place).toBeNull()
  })

  it('stays on a single hit both ways and asks to scroll to it again', () => {
    const first = search(null, five, 'three', false)
    expect(counterOf(first)).toBe('1/1')
    const next = stepFind(first, five, 1)
    const previous = stepFind(next, five, -1)
    expect([current(next), current(previous)]).toEqual(['c', 'c'])
    expect(next.place!.n).toBe(first.place!.n + 1)
    expect(next.place!.alignment).not.toBe(first.place!.alignment)
    expect(previous.place!.alignment).not.toBe(next.place!.alignment)
  })

  it('starts at the newest hit and wraps both ways', () => {
    const find = search(null, five, 'cat', false)
    expect(counterOf(find)).toBe('5/5')
    const next = stepFind(find, five, 1)
    expect([counterOf(next), current(next)]).toEqual(['1/5', 'a'])
    expect(counterOf(stepFind(next, five, -1))).toBe('5/5')
  })

  it('keeps the current hit while the query grows, and takes the newest one when it is gone', () => {
    let find = search(null, five, 'c', false)
    for (let i = 0; i < 4; i++) find = stepFind(find, five, 1)
    expect(current(find)).toBe('d')
    const longer = search(find, five, 'cat', false)
    expect(current(longer)).toBe('d')
    expect(longer.place).toBe(find.place)
    const gone = search(longer, five, 'cat t', false)
    expect([current(gone), counterOf(gone)]).toEqual(['c', '2/2'])
  })

  it('does not jump when the live answer grows or older turns arrive', () => {
    const find = stepFind(search(null, five, 'cat', false), five, -1)
    expect(current(find)).toBe('d')
    const grown = [para('older', 'an old cat'), ...five.slice(0, -1), para('live', 'another cat'), end]
    const after = search(find, grown, 'cat', false)
    expect([current(after), counterOf(after)]).toEqual(['d', '5/7'])
    expect(after.place).toBe(find.place)
    const streamed = search(after, [...grown.slice(0, 4), para('d', 'cat four and more cat'), ...grown.slice(5)], 'cat', false)
    expect([current(streamed), streamed.place]).toEqual(['d', after.place])
  })

  it('finds what arrives after a query with no hits', () => {
    const none = search(null, five, 'dog', false)
    const after = search(none, [...five, para('f', 'a dog')], 'dog', false)
    expect([current(after), counterOf(after)]).toEqual(['f', '1/1'])
    expect(after.place).toMatchObject({ key: 'f', type: 'para' })
  })

  it('stays at the same position when the current hit disappears', () => {
    const find = stepFind(search(null, five, 'cat', false), five, 1)
    const after = search(find, five.slice(1), 'cat', false)
    expect([current(after), counterOf(after)]).toEqual(['b', '1/4'])
  })

  it('reads the query as plain text', () => {
    const rows = [para('a', 'a.c and abc (x) [y] $1 \\d *'), para('b', 'abc')]
    expect(hitsOf(rows, 'a.c', false).map(h => [h.key, h.at])).toEqual([['a', 0]])
    for (const query of ['(x)', '[y]', '$1', '\\d', '*']) expect(hitsOf(rows, query, false)).toHaveLength(1)
    expect(hitsOf(rows, '.*', false)).toEqual([])
  })

  it('ignores case and keeps offsets past diacritics and emoji', () => {
    const text = '🙂 Šešir i İstanbul 👨‍👩‍👧 ŠEŠIR'
    const hits = hitsOf([para('a', text)], 'šešir', false)
    expect(hits.map(h => text.slice(h.at, h.at + 5))).toEqual(['Šešir', 'ŠEŠIR'])
    expect(hitsOf([para('a', text)], '👨', false)).toHaveLength(1)
    expect(hitsOf([para('a', text)], 'sesir', false)).toEqual([])
    expect(markRuns([{ text }], 'šešir', hits[1]!.at).filter(r => r.mark).map(r => [r.text, r.mark])).toEqual([['Šešir', 'hit'], ['ŠEŠIR', 'on']])
  })

  it('counts the words of a message as they are shown', () => {
    const rows = [user('u', '**cat** and `cat`\n\n- cat\n- [cat](https://example.com/dog)\n\n| h | cat |\n|---|---|\n| cat | |\n\n> cat\n\n```\ncat\n```')]
    expect(hitsOf(rows, 'cat', false)).toHaveLength(8)
    expect(hitsOf(rows, 'dog', false)).toEqual([])
    expect(partsOf(rows[0]!, false)).toHaveLength(9)
  })

  it('looks into tool calls and shell output only when asked', () => {
    const rows = [para('a', 'run it'), tools('g', [tool('1', 'ls'), tool('2', 'npm run build')]), event('s', '! run', 'running'), end]
    expect(hitsOf(rows, 'run', false).map(h => h.key)).toEqual(['a'])
    expect(hitsOf(rows, 'run', true).map(h => [h.key, h.part])).toEqual([['a', 0], ['g', 1], ['s', 0], ['s', 1]])
    const find = search(null, rows, 'run', false)
    const wider = search(find, rows, 'run', true)
    expect([current(find), current(wider), counterOf(wider)]).toEqual(['a', 'a', '1/4'])
  })

  it('places a hit where it stands in its row', () => {
    const rows = [para('a', `${'x'.repeat(90)}cat${'x'.repeat(7)}`)]
    expect(search(null, rows, 'cat', false).place!.alignment).toBeCloseTo(0.9, 4)
  })

  it('splits marked runs without losing text or style', () => {
    const runs = [{ text: 'a bo' }, { text: 'ld word', bold: true }]
    const marked = markRuns(runs, 'bold', 2)
    expect(marked).toEqual([{ text: 'a ' }, { text: 'bo', mark: 'on' }, { text: 'ld', bold: true, mark: 'on' }, { text: ' word', bold: true }])
    expect(markRuns(runs, 'zzz', null)).toBe(runs)
    expect(markRuns(runs, '', null)).toBe(runs)
  })

  it('finds a link by the text that is on the screen', () => {
    const row = user('l', 'see /x/deep/a.ts and https://github.com/a/b/pull/3')
    expect(hitsOf([row], 'b#3', false)).toHaveLength(1)
    expect(hitsOf([row], 'pull', false)).toHaveLength(0)
    expect(hitsOf([row], 'deep', false)).toHaveLength(0)
    expect(hitsOf([row], 'deep', false, () => false)).toHaveLength(1)
  })

  it('keeps one icon when a match cuts a link', () => {
    const marked = markRuns([{ text: 'readme', link: 'https://a.com', icon: 'site', host: 'a.com' }], 'dm', null)
    expect(marked.map(({ text, icon }) => [text, icon])).toEqual([['rea', 'site'], ['dm', undefined], ['e', undefined]])
  })

  it('stays quick in a very long chat', () => {
    const rows = Array.from({ length: 20_000 }, (_, i) => para(`p${i}`, `line ${i} ${'some words of an answer '.repeat(8)}${i % 1000 === 0 ? 'needle' : ''}`))
    let find = search(null, rows, 'n', false)
    const started = performance.now()
    for (const query of ['ne', 'nee', 'need', 'needl', 'needle']) find = search(find, rows, query, false)
    find = search(find, rows, 'needle', false)
    for (let i = 0; i < 20; i++) find = stepFind(find, rows, 1)
    expect(find.hits).toHaveLength(20)
    expect(performance.now() - started).toBeLessThan(1500)
  })

  it('counts the matches of a folded turn whether it is open or not, and none in its line', () => {
    const turn: Turn = {
      id: 'f1', role: 'assistant', ts: 1000, answered: true, dur: 5000,
      steps: [{ k: 'text', text: 'Worked on the cat.', fold: true }, tool('t9', 'cat notes'), { k: 'text', text: 'The cat is done.' }],
    }
    const rows = rowsOf({ name: 'claude-fold', link: 'live', connected: true, loaded: true, savedAt: null, caughtUp: true, slow: false, remembered: false, error: null, sessionId: null, cwd: null, turns: [turn], older: 'none', live: null, working: false, since: null, background: null, tasks: [], toolRunning: false, asks: [], queued: [], outbox: [] })
    const [first] = search(null, rows, 'cat', false).hits
    expect(rows.find(row => row.key === first!.key)!.under).toBe('s:t9')
    expect(search(null, rows, 'cat', false).hits).toHaveLength(2)
    expect(search(null, rows, 'cat', true).hits).toHaveLength(3)
    expect(search(null, rows, 'Worked', true).hits).toHaveLength(1)
  })

  it('opens for one chat and closes again', () => {
    const finds = createFinds()
    const seen: (string | null)[] = []
    finds.subscribe(() => seen.push(finds.of()))
    finds.open('a')
    finds.open('a')
    finds.close()
    finds.close()
    expect(seen).toEqual(['a', null])
  })
})
