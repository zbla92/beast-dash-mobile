import { describe, expect, test } from 'bun:test'
import type { ChatState, Row, Step, ToolStep, Turn, WorkTask } from '../src/core/contract'
import { copyTextOf, countText, durationText, foldedAway, groupSummary, picturesOf, rowsOf, toolLook, unfolded } from '../src/core/rows'

let chats = 0
let turns = 0

const state = (more: Partial<ChatState> = {}): ChatState => ({
  name: `chat-${++chats}`,
  link: 'live',
  connected: true,
  loaded: true,
  savedAt: null, caughtUp: true, slow: false, remembered: false,
  error: null,
  sessionId: null,
  cwd: null,
  turns: [],
  older: 'none',
  live: null,
  working: false,
  toolRunning: false,
  tasks: [],
  since: null,
  background: null,
  asks: [],
  queued: [],
  outbox: [],
  ...more,
})

const user = (text: string, ts = 1000): Turn => ({ id: `u${++turns}`, role: 'user', ts, text })
const claude = (steps: Step[], more: Partial<Turn> = {}): Turn => ({ id: `a${++turns}`, role: 'assistant', ts: 100_000, steps, ...more })
const say = (text: string): Step => ({ k: 'text', text })
const tool = (id: string, name: string, more: Partial<ToolStep> = {}): ToolStep => ({ k: 'tool', id, name, what: name, done: true, ...more })
const keys = (rows: Row[]) => rows.map(r => r.key)
const kinds = (rows: Row[]) => rows.map(r => r.kind)

describe('rowsOf', () => {
  test('gives only the end row for an empty chat', () => {
    expect(rowsOf(state())).toEqual([{ key: 'end', kind: 'end', hash: expect.any(String), data: { working: false, since: null, background: null, tasks: [], toolRunning: false } }])
  })

  test('lists the pictures of a chat in order, each once and without videos', () => {
    const turns = [claude([say('![x](/a.png) and /clip.mp4'), tool('t1', 'Read'), say('> ![q](/b.jpg)')]), user('q'), claude([say('![x](/a.png) ![c](/c.webp)')])]
    expect(picturesOf(state({ turns })).map(p => p.path)).toEqual(['/a.png', '/b.jpg', '/c.webp'])
  })

  test('lists the pictures of user messages with their captions', () => {
    const turns = [user('/shot.png\n![Before](/old.png)'), claude([say('![After](/new.png)')])]
    expect(picturesOf(state({ turns }))).toEqual([{ path: '/shot.png', caption: undefined }, { path: '/old.png', caption: 'Before' }, { path: '/new.png', caption: 'After' }])
  })

  test('gives one tile row to a picture that a message names again after a step', () => {
    const turns = [claude([say('![x](/a.png)'), tool('t1', 'Read'), say('Again:\n/a.png\n\nand /a.png here')])]
    const rows = rowsOf(state({ turns }))
    expect(rows.filter(r => r.kind === 'image')).toHaveLength(1)
    expect(kinds(rows)).toEqual(['fold', 'image', 'tools', 'para', 'para', 'end'])
  })

  test('keeps the key of a group of pictures while more of them stream in', () => {
    const first = rowsOf(state({ turns: [claude([say('/a.png')])] }))
    const both = rowsOf(state({ turns: [claude([say('/a.png\n/b.png')])] }))
    expect(keys(both).filter(k => k.includes('img:')).map(k => k.replace(/^a\d+/, ''))).toEqual(keys(first).filter(k => k.includes('img:')).map(k => k.replace(/^a\d+/, '')))
  })

  test('has unique keys', () => {
    const rows = rowsOf(state({ turns: [user('q'), claude([say('a\n\nb ![x](/a.png) /b.png'), tool('t1', 'Read'), say('c'), { k: 'text', text: 'boom', failed: true }], { dur: 1000 })] }))
    expect(new Set(keys(rows)).size).toBe(rows.length)
  })

  test('keeps keys while an answer grows and changes only the last hash', () => {
    const source = 'First.\n\n```ts\nconst a = 1\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- x\n- y\n\nLast ![p](/p.png) words.'
    const s = state({ turns: [user('q')] })
    let before: Row[] = []
    for (let i = 1; i <= source.length; i++) {
      const rows = rowsOf({ ...s, live: { id: 'L1', startedAt: 100_000, steps: [say(source.slice(0, i))] } }).slice(0, -1)
      const stable = before.slice(0, -2)
      expect(keys(rows).slice(0, stable.length)).toEqual(keys(stable))
      expect(rows.slice(0, stable.length).map(r => r.hash)).toEqual(stable.map(r => r.hash))
      before = rows
    }
  })

  test('keeps keys and hashes when the live answer becomes a finished turn', () => {
    const s = state({ turns: [user('q')] })
    const steps: Step[] = [say('Looking.'), tool('t1', 'Read', { file: '/a/b.ts' }), tool('t2', 'Bash', { cmd: 'ls' }), say('Done.\n\n- a')]
    const live = rowsOf({ ...s, live: { id: 'L2', startedAt: 100_000, steps } })
    const done = rowsOf({ ...s, turns: [...s.turns, claude(steps, { ts: 99_000, dur: 5000 })] })
    expect(keys(done).slice(0, live.length - 1)).toEqual(keys(live).slice(0, -1))
    expect(done.slice(0, live.length - 1).map(r => r.hash)).toEqual(live.slice(0, -1).map(r => r.hash))
    expect(done.at(-2)).toMatchObject({ kind: 'event', data: { text: 'worked 5s' } })  })

  test('keeps the key of the finished turn after older turns come in', () => {
    const s = state({ turns: [user('q')] })
    rowsOf({ ...s, live: { id: 'L3', startedAt: 100_000, steps: [say('x')] } })
    const answer = claude([say('x')])
    const done = rowsOf({ ...s, turns: [...s.turns, answer] })
    const older = rowsOf({ ...s, turns: [user('old', 1), ...s.turns, answer] })
    expect(keys(older).slice(1)).toEqual(keys(done))
  })

  test('hides the half written turn of the transcript while the answer is live', () => {
    const rows = rowsOf(state({ turns: [user('q'), claude([say('half')])], live: { id: 'L4', startedAt: 100_000, steps: [say('half and more')] } }))
    expect(kinds(rows)).toEqual(['user', 'para', 'end'])
  })

  test('changes a hash only when its row changes', () => {
    const question = user('q')
    const answer = claude([say('a'), say('b')])
    const one = rowsOf(state({ turns: [question, answer] }))
    const two = rowsOf(state({ turns: [{ ...question }, { ...answer, steps: [say('a'), say('c')] }] }))
    expect(two.map((r, i) => r.hash === one[i]!.hash)).toEqual([true, true, false, true])
  })

  test('groups consecutive tools and leaves a single one alone', () => {
    const rows = rowsOf(state({ turns: [claude([tool('t1', 'Bash'), tool('t2', 'Read'), say('x'), tool('t3', 'Grep', { done: false })])] }))
    expect(rows.flatMap(r => (r.kind === 'tools' ? [[r.data.steps.length, r.data.live]] : []))).toEqual([[2, false], [1, true]])
  })

  test('keeps the key when a single tool grows into a group', () => {
    const s = state()
    const one = rowsOf({ ...s, live: { id: 'L5', startedAt: 1, steps: [tool('t1', 'Bash')] } })
    const two = rowsOf({ ...s, live: { id: 'L5', startedAt: 1, steps: [tool('t1', 'Bash'), tool('t2', 'Bash')] } })
    expect(two[0]!.key).toBe(one[0]!.key)
    expect(two[0]!.hash).not.toBe(one[0]!.hash)
  })

  test('a question that has no words yet makes no row, its card shows it', () => {
    const rows = rowsOf(state({ turns: [claude([tool('t1', 'AskUserQuestion')])] }))
    expect(rows.filter((r) => r.kind === 'tools')).toEqual([])
  })

  test('never folds a question or a to-do list', () => {
    const rows = rowsOf(state({ turns: [claude([tool('t1', 'Bash'), tool('t2', 'AskUserQuestion', { qs: ['?'] }), tool('t3', 'TodoWrite', { todos: [{ c: 'a', s: 'pending' }] }), tool('t4', 'Bash')])] }))
    expect(rows.filter(r => r.kind === 'tools').length).toBe(4)
  })

  test('shows a failed step as an error event and unknown kinds as plain text', () => {
    const rows = rowsOf(state({ turns: [claude([{ k: 'text', text: 'API Error', failed: true }, { k: 'mystery', text: '**raw**' } as unknown as Step, { k: 'other' } as unknown as Step])] }))
    expect(rows[0]).toMatchObject({ kind: 'event', data: { tone: 'error', text: 'API Error' } })
    expect(rows[1]).toMatchObject({ kind: 'para', data: { runs: [{ text: '**raw**' }] } })
    expect(rows[2]).toMatchObject({ kind: 'para', data: { runs: [{ text: 'other' }] } })
  })

  test('turns event, shell and unknown roles into rows', () => {
    const rows = rowsOf(state({
      turns: [
        { id: 'e1', role: 'event', text: 'Request interrupted', status: 'interrupted' },
        { id: 'e2', role: 'event', text: 'agent failed', status: 'failed' },
        { id: 's1', role: 'shell', text: 'ls', out: 'a' },
        { id: 'x1', role: 'other' as Turn['role'], text: 'hello' },
        { id: 'x2', role: 'other' as Turn['role'] },
      ],
    }))
    expect(rows.slice(0, -1)).toMatchObject([
      { data: { text: 'interrupted', tone: 'plain' } },
      { data: { text: 'agent failed', tone: 'error' } },
      { data: { text: '! ls', out: 'a', tone: 'shell' } },
      { kind: 'para' },
    ])
  })

  test('shortens a finished background command and keeps a failed one whole', () => {
    const rows = rowsOf(state({
      turns: [
        { id: 'e1', role: 'event', text: 'Background command "Wait for the upload" completed (exit code 0)' },
        { id: 'e2', role: 'event', text: 'Background command "Build" failed with exit code 1', status: 'failed' },
      ],
    }))
    expect(rows.slice(0, -1)).toMatchObject([
      { data: { text: 'Wait for the upload · done', tone: 'plain' } },
      { data: { text: 'Background command "Build" failed with exit code 1', tone: 'error' } },
    ])
  })

  test('orders sent messages, the live answer, requests and the queue', () => {
    const item = { id: 'o1', session: 's', text: 'now', mode: 'now' as const, state: 'sent' as const, at: 1, error: null }
    const s = state({
      turns: [user('q')],
      live: { id: 'L6', startedAt: 100_000, steps: [say('x')] },
      asks: [{ kind: 'secret', rid: 'r1', at: 1, what: 'a key', asks: 'value', note: null, paths: [], command: null, where: null, all: null, others: [] }],
      outbox: [item, { ...item, id: 'o2', mode: 'queue' }],
      queued: [{ id: 'm1', text: 'later', at: 2, from: 'schedule' }],
      link: 'stale',
    })
    const rows = rowsOf(s)
    expect(kinds(rows)).toEqual(['user', 'outbox', 'para', 'ask', 'outbox', 'outbox', 'end'])
    expect(rows[3]).toMatchObject({ key: 'ask:r1', data: { enabled: false, refusable: true } })
    expect(rowsOf({ ...s, link: 'offline', connected: false })[3]).toMatchObject({ data: { enabled: false, refusable: false } })
    expect(rowsOf({ ...s, link: 'live' })[3]!.hash).not.toBe(rows[3]!.hash)
  })

  test('gives the text a long press copies', () => {
    const rows = rowsOf(state({ turns: [user('hi'), claude([say('- a\n\n```\nb\nc\n```\n\n| x | y |\n|---|---|\n| 1 | 2 |'), tool('t1', 'Bash', { cmd: 'ls -l' })])] }))
    expect(rows.map(copyTextOf)).toEqual(['hi', '', '• a', 'b\nc', 'x\ty\n1\t2', 'ls -l', ''])
  })

})

describe('the working row', () => {
  const task = (kind: WorkTask['kind'], id: string): WorkTask => ({ id, kind, description: id, progress: null, startedAt: null, stoppable: true, stop: null })
  const endOf = (change: Partial<ChatState>) => rowsOf(state(change)).at(-1)!

  test('counts the tasks as the web does', () => {
    expect(countText([])).toBe('')
    expect(countText([task('agent', 'a')])).toBe('1 agent')
    expect(countText([task('agent', 'a'), task('shell', 'b'), task('agent', 'c'), task('monitor', 'd')])).toBe('2 agents, 1 command and 1 monitor')
    expect(countText([task('task', 'a'), task('task', 'b')])).toBe('2 tasks')
  })

  test('holds tasks and the running tool only while working', () => {
    const change = { tasks: [task('shell', 'b1')], toolRunning: true }
    expect(endOf({ ...change, working: true }).data).toMatchObject(change)
    expect(endOf(change).data).toMatchObject({ tasks: [], toolRunning: false })
    expect(endOf(change).hash).toBe(endOf({}).hash)
    expect(endOf({ ...change, working: true }).hash).not.toBe(endOf({ working: true }).hash)
  })
})

describe('folded turn', () => {
  const aside = (text: string): Step => ({ k: 'text', text, fold: true })
  const labels = (rows: Row[]) => rows.flatMap(r => (r.kind === 'fold' ? [r.data.label] : []))
  const texts = (rows: Row[]) => rows.map(r => (r.kind === 'fold' ? 'fold' : copyTextOf(r)))
  const steps = [aside('Looking.'), tool('t1', 'Read'), aside('Found it.'), tool('t2', 'TodoWrite', { todos: [{ c: 'a', s: 'pending' }] }), say('Done.')]
  const answered = (more: Partial<Turn> = {}) => claude(steps, { answered: true, dur: 414_000, ...more })

  test('puts one line first and everything said and done on the way under it, in order', () => {
    const turn = answered()
    const rows = rowsOf(state({ turns: [turn] }))
    expect(labels(rows)).toEqual(['Worked for 6m 54s · 2 steps'])
    expect(texts(unfolded(rows, () => false))).toEqual(['fold', 'Done.', ''])
    expect(texts(unfolded(rows, id => id === 's:t1'))).toEqual(['fold', 'Looking.', 'Read', 'Found it.', 'Updated the to-do list', 'Done.', ''])
  })

  test('says whether it is open and changes only the hash of its line', () => {
    const rows = rowsOf(state({ turns: [answered()] }))
    const [closed] = unfolded(rows, () => false)
    const [open] = unfolded(rows, () => true)
    expect([closed, open].map(r => r?.kind === 'fold' && r.data.open)).toEqual([false, true])
    expect(open!.key).toBe(closed!.key)
    expect(open!.hash).not.toBe(closed!.hash)
    expect(unfolded(rows, () => true)[0]).toBe(open!)
  })

  test('takes the time from took, says Worked without one and counts one step', () => {
    const line = (more: Partial<Turn>, list: Step[] = [tool('t1', 'Read'), say('Done.')]) => labels(rowsOf(state({ turns: [claude(list, { answered: true, ...more })] })))[0]
    expect(line({ took: 5000 })).toBe('Worked for 5s · 1 step')
    expect(line({})).toBe('Worked · 1 step')
    expect(line({ dur: 4000 }, [aside('Looking.'), say('Done.')])).toBe('Worked for 4s')
  })

  test('keeps questions, failed texts, images and plain texts in sight and does not count a question', () => {
    const turn = claude([say('Which one?'), tool('t1', 'AskUserQuestion', { qs: ['?'] }), { k: 'text', text: 'API Error', failed: true }, aside('See /a.png'), tool('t2', 'Bash', { cmd: 'ls' }), say('Done.')], { answered: true })
    const rows = rowsOf(state({ turns: [turn] }))
    expect(labels(rows)).toEqual(['Worked · 1 step'])
    expect(unfolded(rows, () => false).map(r => r.kind)).toEqual(['fold', 'para', 'tools', 'event', 'image', 'para', 'end'])
  })

  test('replaces the worked line at the end and keeps the stopped one', () => {
    const ends = (turn: Turn) => rowsOf(state({ turns: [turn] })).flatMap(r => (r.kind === 'event' ? [r.data.text] : []))
    expect(ends(answered())).toEqual([])
    expect(ends(answered({ dur: null, stopped: 3000 }))).toEqual(['you stopped it after 3s'])
    expect(ends(claude([say('Done.')], { answered: true, dur: 5000 }))).toEqual(['worked 5s'])
  })

  test('puts only the steps under the line without the server saying the turn is answered', () => {
    const rows = rowsOf(state({ turns: [claude([say('Looking.'), tool('t1', 'Read', { error: true }), say('Done.')], { dur: 5000 })] }))
    expect(labels(rows)).toEqual(['1 step'])
    expect(texts(unfolded(rows, () => false))).toEqual(['fold', 'Looking.', 'Done.', 'worked 5s', ''])
  })

  test('keeps only the latest and the running steps in sight while the answer is written', () => {
    const closed = (id: string, steps: Step[]) => texts(unfolded(rowsOf(state({ live: { id, startedAt: 500_000, steps } })), () => false))
    const list = [say('Looking.'), tool('t1', 'Read')]
    expect(closed('L8', list)).toEqual(['Looking.', 'Read', ''])
    expect(closed('L8', [...list, say('Found it.')])).toEqual(['fold', 'Looking.', 'Found it.', ''])
    expect(closed('L8', [...list, say('Found it.'), tool('t2', 'Grep', { done: false })])).toEqual(['fold', 'Looking.', 'Found it.', 'Grep', ''])
    expect(closed('L9', [say('Looking.'), tool('t1', 'Read', { done: false }), say('Found it.')])).toEqual(['Looking.', 'Read', 'Found it.', ''])
  })

  test('puts updates that a newer one replaced under one line, and everything in them shows when it is open', () => {
    const note = (id: string, more: Partial<Turn> = {}): Turn => ({ id, role: 'event', text: id, status: 'completed', ts: 1, ...more })
    const update = (id: string, text: string, more: Partial<Turn> = {}): Turn => claude([aside(`Reading ${id}.`), tool(`t-${id}`, 'Read'), say(text)], { id, answered: true, ...more })
    const old = { replaced: true }
    const turns = [note('n1', old), update('a1', 'One.', old), note('n2', old), update('a2', 'Two.', old), note('n3'), update('a3', 'Three.')]
    const rows = rowsOf(state({ turns }))
    expect(labels(rows)).toEqual(['2 earlier updates', 'Worked · 1 step'])
    expect(texts(unfolded(rows, () => false))).toEqual(['fold', 'n3', 'fold', 'Three.', ''])
    expect(texts(unfolded(rows, id => id === 'u:n1'))).toEqual(['fold', 'n1', 'Reading a1.', 'Read', 'One.', 'n2', 'Reading a2.', 'Read', 'Two.', 'n3', 'fold', 'Three.', ''])
    expect(unfolded(rowsOf(state({ turns: [note('n0', old), update('a0', 'Zero.', old), ...turns] })), id => id === 'u:n1').length).toBe(unfolded(rows, id => id === 'u:n1').length + 4)
    const before = rowsOf(state({ turns: [note('n1'), update('a1', 'One.')] }))
    expect(foldedAway(unfolded(before, () => false), rowsOf(state({ turns: turns.slice(0, 2).concat(turns.slice(4)) }))).map(copyTextOf)).toEqual(['n1', 'One.'])
  })

  test('keeps the keys of the live answer and tells which of its rows are folded away', () => {
    const s = state({ turns: [user('q')] })
    const live = rowsOf({ ...s, live: { id: 'L7', startedAt: 100_000, steps: [say('Looking.'), tool('t1', 'Read'), say('Done.')] } })
    const done = rowsOf({ ...s, turns: [...s.turns, claude([aside('Looking.'), tool('t1', 'Read'), say('Done.')], { ts: 99_000, answered: true, dur: 5000 })] })
    expect(foldedAway(unfolded(live, () => false), done).map(copyTextOf)).toEqual(['Looking.'])
    expect(foldedAway(unfolded(done, () => true), done)).toEqual([])
    expect(foldedAway(unfolded(done, () => false), done)).toEqual([])
    expect(foldedAway([], done)).toEqual([])
  })

  test('keeps the id of the fold when older turns come in', () => {
    const turn = answered()
    const id = (turns: Turn[]) => rowsOf(state({ turns })).flatMap(r => (r.kind === 'fold' ? [r.data.id] : []))
    expect(id([user('old', 1), turn])).toEqual(id([turn]))
  })
})

describe('tool wording', () => {
  test('matches the web', () => {
    expect(toolLook(tool('1', 'Edit', { file: '/a/b.ts' })).label).toBe('file edited: b.ts')
    expect(toolLook(tool('1', 'Write', { file: '/a/c.ts', created: true })).label).toBe('file created: c.ts')
    expect(toolLook(tool('1', 'WebFetch', { url: 'https://example.com/a?b' })).label).toBe('Fetch example.com')
    expect(toolLook(tool('1', 'mcp__claude_ai_Some_Docs__read_page')).label).toBe('Some Docs · read page')
    expect(toolLook(tool('1', 'Grep', { pattern: 'x', count: 3 })).meta).toBe('3 hits')
    expect(groupSummary([tool('1', 'Bash'), tool('2', 'Bash'), tool('3', 'Edit'), tool('4', 'Read'), tool('5', 'Grep'), tool('6', 'Skill'), tool('7', 'NewTool'), tool('8', 'Other')])).toBe('ran 2 commands · edited a file · read a file · searched · used a skill, NewTool +1')
  })

  test('names a running tool by the text the live stream sends', () => {
    const running = { Bash: 'Run the tests', Read: 'Read a.ts', Edit: 'Edit a.ts', Write: 'Write a.ts', NotebookEdit: 'NotebookEdit a.ipynb', Grep: 'Grep total', Glob: 'Glob *.ts', Agent: 'Agent: look around', WebSearch: 'Search bun test', WebFetch: 'Fetch example.com' }
    for (const [name, what] of Object.entries(running)) expect(toolLook({ k: 'tool', id: '1', name, what, done: false }).label).toBe(what)
  })

  test('writes durations', () => {
    expect([durationText(4000), durationText(125_000), durationText(3_720_000)]).toEqual(['4s', '2m 05s', '1h 2m'])
  })
})
