import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ANSWER_MAX, answersInstantly, answersOf, answersReady, ASK_GAP_MS, askOf, asksOf, commandOf, createAsks, piecesOf, togglePick,
} from '../src/core/ask'
import type { Link, PendingRequest, Question } from '../src/core/contract'
import type { WriteOutcome } from '../src/core/outbox'

const S = 'claude-demo'
const T0 = 1_700_000_000_000
const OK: WriteOutcome = { kind: 'ok', reply: { ok: true } }
const refused = (status: number, error: string): WriteOutcome => ({ kind: 'refused', status, error, dropped: false })

const colour: Question = { question: 'Which colour?', options: [{ label: 'Red' }, { label: 'Blue' }] }
const parts: Question = { question: 'Which parts?', multiSelect: true, options: [{ label: 'Top' }, { label: 'Side' }, { label: 'Base' }] }

const permission = (rid = 'r1', command = 'ls -la'): PendingRequest => ({
  rid, kind: 'permission', tool: 'Bash', what: 'List files', input: { command, description: 'List files' }, at: T0,
})
const question = (questions: Question[]): PendingRequest => ({ rid: 'q1', kind: 'question', tool: 'AskUserQuestion', questions, at: T0 })
const plan: PendingRequest = { rid: 'p1', kind: 'question', tool: 'ExitPlanMode', input: { plan: '# Plan\nDo it' }, at: T0 }

function phone(...pending: PendingRequest[]) {
  const writes: { path: string; body: Record<string, unknown> }[] = []
  const answers: (WriteOutcome | Promise<WriteOutcome>)[] = []
  const clock = { now: T0 }
  const net = { link: 'live' as Link, refusing: null as Link | null }
  const count = { unpaired: 0 }
  const asks = createAsks({
    ports: { now: () => clock.now },
    write: async (path, body) => {
      writes.push({ path, body })
      const next = answers.shift()
      if (!next) throw new Error('no answer prepared')
      return next
    },
    link: (_, refusing) => (refusing ? net.refusing : null) ?? net.link,
    onUnpaired: () => void count.unpaired++,
  })
  asks.set(S, asksOf(S, pending))
  clock.now += ASK_GAP_MS
  return { writes, answers, clock, net, count, asks }
}

describe('an answer belongs to the request the person saw', () => {
  it('writes once for a double tap', async () => {
    const p = phone(permission())
    p.answers.push(OK)
    const results = await Promise.all([p.asks.answer(S, 'r1', 'allow'), p.asks.answer(S, 'r1', 'deny')])
    expect(results).toMatchObject([{ ok: true }, { ok: false, reason: 'already-answered' }])
    expect(await p.asks.answer(S, 'r1', 'allow')).toMatchObject({ ok: false, reason: 'already-answered' })
    expect(p.writes).toEqual([{ path: 'hl-answer', body: { session: S, rid: 'r1', decision: 'allow' } }])
  })

  it('turns a tap on a replaced or resolved request into nothing', async () => {
    const p = phone(permission('r1'))
    p.asks.set(S, asksOf(S, [permission('r2', 'rm -rf build')]))
    p.clock.now += ASK_GAP_MS
    expect(await p.asks.answer(S, 'r1', 'allow')).toMatchObject({ ok: false, reason: 'gone' })
    p.asks.set(S, [])
    expect(await p.asks.answer(S, 'r2', 'allow')).toMatchObject({ ok: false, reason: 'gone' })
    expect(p.writes).toEqual([])
  })

  it('ignores a tap that lands just as the card changes', async () => {
    const p = phone(permission('r1'))
    p.asks.set(S, asksOf(S, [permission('r1', 'rm -rf build')]))
    p.clock.now += ASK_GAP_MS - 1
    expect(await p.asks.answer(S, 'r1', 'allow')).toMatchObject({ ok: false, reason: 'refused' })
    expect(p.writes).toEqual([])
    p.clock.now += 1
    p.answers.push(OK)
    expect(await p.asks.answer(S, 'r1', 'allow')).toEqual({ ok: true })
    expect(p.writes).toHaveLength(1)
  })

  it('does not block a card when the phone clock was set back', async () => {
    const p = phone(permission())
    p.clock.now -= 3_600_000
    p.answers.push(OK)
    expect(await p.asks.answer(S, 'r1', 'allow')).toEqual({ ok: true })
    expect(p.writes).toHaveLength(1)
  })

  it('does not block a card that was only sent again unchanged', async () => {
    const p = phone(permission())
    p.asks.set(S, asksOf(S, [permission()]))
    p.answers.push(OK)
    expect(await p.asks.answer(S, 'r1', 'allow')).toEqual({ ok: true })
  })

  it('is off for every link but live', async () => {
    const p = phone(permission())
    for (const link of ['offline', 'connecting', 'stale', 'unpaired', 'app-too-old', 'server-too-old'] as Link[]) {
      p.net.link = link
      expect(p.asks.enabled(S, 'r1')).toBe(false)
      expect((await p.asks.answer(S, 'r1', 'allow')).ok).toBe(false)
    }
    expect(p.writes).toEqual([])
    p.net.link = 'live'
    expect(p.asks.enabled(S, 'r1')).toBe(true)
  })
})

describe('a request that is not shown whole', () => {
  const { input: _, ...short } = permission()

  it('is only refused, also with the scope of the chat', async () => {
    const p = phone(short, { ...plan, input: undefined }, { ...permission('r2'), input: {} })
    p.answers.push(OK, OK, OK)
    for (const rid of ['r1', 'p1', 'r2']) {
      expect(await p.asks.answer(S, rid, 'allow')).toMatchObject({ ok: false, reason: 'refused' })
      expect(await p.asks.answer(S, rid, 'allow', undefined, undefined, 'session')).toMatchObject({ ok: false, reason: 'refused' })
      expect(p.writes).toEqual([])
      expect(await p.asks.answer(S, rid, 'deny')).toEqual({ ok: true })
      expect(p.writes.splice(0)).toMatchObject([{ body: { rid, decision: 'deny' } }])
    }
  })

  it('can be refused while only the stream of the chat is down', async () => {
    const p = phone(short, question([colour]))
    p.net.link = 'connecting'
    p.net.refusing = 'live'
    expect(await p.asks.answer(S, 'r1', 'allow')).toMatchObject({ ok: false, reason: 'not-live' })
    expect(await p.asks.answer(S, 'q1', 'deny')).toMatchObject({ ok: false, reason: 'not-live' })
    p.answers.push(OK)
    expect(await p.asks.answer(S, 'r1', 'deny')).toEqual({ ok: true })
  })

  it('keeps the note when its input comes, and waits a moment before it can be allowed', async () => {
    const p = phone(short)
    p.asks.setDraft(S, 'r1', { picks: [], note: 'no' })
    p.asks.set(S, asksOf(S, [permission()]))
    expect(p.asks.draft(S, 'r1').note).toBe('no')
    expect(await p.asks.answer(S, 'r1', 'allow')).toMatchObject({ ok: false, reason: 'refused' })
    p.clock.now += ASK_GAP_MS
    p.answers.push(OK)
    expect(await p.asks.answer(S, 'r1', 'allow')).toEqual({ ok: true })
  })

  it('gives nothing to a later request with the same id', () => {
    const p = phone(short)
    p.asks.setDraft(S, 'r1', { picks: [], note: 'no' })
    p.asks.set(S, asksOf(S, [{ ...permission(), at: T0 + 1 }]))
    expect(p.asks.draft(S, 'r1').note).toBe('')
  })

  it('is refused once when its input comes while the answer is on the way', async () => {
    const p = phone(short)
    const reply = Promise.withResolvers<WriteOutcome>()
    p.answers.push(reply.promise)
    const first = p.asks.answer(S, 'r1', 'deny')
    p.asks.set(S, asksOf(S, [permission()]))
    p.clock.now += ASK_GAP_MS
    expect(await p.asks.answer(S, 'r1', 'allow')).toMatchObject({ ok: false, reason: 'already-answered' })
    reply.resolve(OK)
    expect(await first).toEqual({ ok: true })
    expect(p.writes).toHaveLength(1)
  })
})

it('a second tap does not answer the request that moved into the place of the first', async () => {
  const p = phone(permission('r1'), permission('r2', 'rm -rf build'))
  p.asks.set(S, asksOf(S, [permission('r2', 'rm -rf build')]))
  expect(await p.asks.answer(S, 'r2', 'allow')).toMatchObject({ ok: false, reason: 'refused' })
  p.clock.now += ASK_GAP_MS
  p.answers.push(OK)
  expect(await p.asks.answer(S, 'r2', 'allow')).toEqual({ ok: true })
})

describe('the answer of the server', () => {
  it('says already answered when the laptop was first', async () => {
    const p = phone(permission())
    p.answers.push(refused(409, 'no such request'))
    expect(await p.asks.answer(S, 'r1', 'allow')).toEqual({ ok: false, reason: 'already-answered', error: 'Already answered' })
    expect(p.asks.enabled(S, 'r1')).toBe(false)
    expect(p.writes).toHaveLength(1)
  })

  for (const error of ['chat runner is not reachable', 'answer already in progress']) {
    it(`opens the card again after a 409 with "${error}"`, async () => {
      const p = phone(permission())
      p.answers.push(refused(409, error))
      expect(await p.asks.answer(S, 'r1', 'allow')).toEqual({ ok: false, reason: 'refused', error })
      expect(p.asks.enabled(S, 'r1')).toBe(true)
      expect(p.writes).toHaveLength(1)
    })
  }

  it('does not repeat an answer that was lost', async () => {
    const p = phone(permission())
    p.answers.push({ kind: 'unconfirmed', error: 'Not confirmed' })
    expect(await p.asks.answer(S, 'r1', 'allow')).toMatchObject({ ok: false, reason: 'unconfirmed' })
    expect(p.asks.enabled(S, 'r1')).toBe(true)
    expect(p.writes).toHaveLength(1)
  })

  it('reports an unpaired phone', async () => {
    const p = phone(permission())
    p.answers.push({ kind: 'unpaired', error: 'not paired' })
    expect(await p.asks.answer(S, 'r1', 'allow')).toMatchObject({ ok: false, reason: 'unpaired' })
    expect(p.count.unpaired).toBe(1)
    expect(p.writes).toHaveLength(1)
  })
})

describe('what is sent', () => {
  it('sends the message with Deny, or a default one', async () => {
    const p = phone(permission('r1'), permission('r2'), plan)
    p.answers.push(OK, OK, OK)
    await p.asks.answer(S, 'r1', 'deny', undefined, ' use the other folder ')
    await p.asks.answer(S, 'r2', 'deny')
    await p.asks.answer(S, 'p1', 'deny')
    expect(p.writes.map(w => w.body.message)).toEqual(['use the other folder', 'The user denied this.', 'The user wants to keep planning.'])
  })

  it('sends the answers of several questions together', async () => {
    const p = phone(question([colour, parts]))
    const answers = answersOf([colour, parts], [{ picked: ['Blue'], other: '' }, { picked: ['Base', 'Top'], other: ' and the lid ' }])
    p.answers.push(OK)
    await p.asks.answer(S, 'q1', 'allow', answers)
    expect(p.writes[0]!.body).toEqual({
      session: S, rid: 'q1', decision: 'allow', answers: { 'Which colour?': 'Blue', 'Which parts?': 'Top, Base, and the lid' },
    })
  })

  it('holds back a missing answer and one that the server would cut', async () => {
    const p = phone(question([colour, parts]))
    expect((await p.asks.answer(S, 'q1', 'allow', { 'Which colour?': 'Blue' })).ok).toBe(false)
    const long = { 'Which colour?': 'Blue', 'Which parts?': 'x'.repeat(ANSWER_MAX + 1) }
    expect((await p.asks.answer(S, 'q1', 'allow', long)).ok).toBe(false)
    expect((await p.asks.answer(S, 'q1', 'deny', undefined, 'x'.repeat(ANSWER_MAX + 1))).ok).toBe(false)
    expect(p.writes).toEqual([])
  })

  const secrets = [
    { id: 'abc', kind: 'secret', session: S, name: 'API_KEY', file: '/p/.env', note: 'for the shop', keep: true, all: false, others: [{ project: '/blog', name: 'blog' }], at: T0 },
    { id: 'def', kind: 'sudo', session: S, command: 'apt install jq', cwd: '/p', at: T0 + 1 },
  ]
  const asked = () => {
    const p = phone()
    p.asks.set(S, asksOf(S, [], secrets))
    p.clock.now += ASK_GAP_MS
    return p
  }

  it('shows what a secret is for and where it goes', () => {
    expect(asksOf(S, [], secrets)).toEqual([
      { kind: 'secret', rid: 's:abc', at: T0, what: 'Claude needs API_KEY', asks: 'value', note: 'for the shop', paths: [], command: null, where: 'Saved to /p/.env, and kept so you are not asked again', all: false, others: [{ project: '/blog', name: 'blog' }] },
      { kind: 'secret', rid: 's:def', at: T0 + 1, what: 'Claude needs your sudo password', asks: 'password', note: null, paths: [], command: 'apt install jq', where: 'Runs in /p', all: null, others: [] },
    ])
  })

  it('asks only for a yes before files are deleted on the Mac, and sends no value', async () => {
    const mac = { id: 'mac', kind: 'mac', session: S, command: 'rm -r build', cwd: '/p', paths: ['/p/build'], note: 'old build', at: T0 }
    expect(asksOf(S, [], [mac])).toEqual([
      { kind: 'secret', rid: 's:mac', at: T0, what: 'Claude wants to delete files on your Mac', asks: 'yes', note: 'old build', paths: ['/p/build'], command: 'rm -r build', where: 'Runs in /p', all: null, others: [] },
    ])
    const p = phone()
    p.asks.set(S, asksOf(S, [], [mac]))
    p.answers.push(OK)
    p.clock.now += ASK_GAP_MS
    expect(await p.asks.answer(S, 's:mac', 'allow')).toEqual({ ok: true })
    expect(p.writes).toEqual([{ path: 'secret/mac/answer', body: {} }])
  })

  it('knows what every kind of card in the contract asks for', () => {
    const { shapes } = JSON.parse(readFileSync(join(import.meta.dir, '../fixtures/app-contract.json'), 'utf8'))
    const kinds: string[] = shapes.SecretCard.kind.split('|').map((kind: string) => kind.slice(1, -1))
    expect(kinds).toContain('mac')
    for (const kind of kinds) expect(asksOf(S, [], [{ id: kind, kind, session: S, at: T0 }])[0]).toMatchObject({ asks: expect.any(String) })
  })

  it('never allows a card of a kind it does not know', async () => {
    const p = phone()
    p.asks.set(S, asksOf(S, [], [{ id: 'new', kind: 'later', session: S, at: T0 }]))
    p.clock.now += ASK_GAP_MS
    expect(await p.asks.answer(S, 's:new', 'allow', undefined, 'typed')).toMatchObject({ ok: false, error: 'Open it in the browser' })
    expect(p.writes).toEqual([])
    p.answers.push(OK)
    expect(await p.asks.answer(S, 's:new', 'deny')).toEqual({ ok: true })
  })

  it('takes the value of another project, or keeps one for all projects', async () => {
    const p = asked()
    p.answers.push(refused(400, 'API_KEY is no longer kept for blog'), OK)
    expect(await p.asks.answer(S, 's:abc', 'allow', undefined, undefined, undefined, '/blog')).toMatchObject({ ok: false, reason: 'refused' })
    expect(await p.asks.answer(S, 's:abc', 'allow', undefined, 'v', 'all')).toEqual({ ok: true })
    expect(p.writes.map(write => write.body)).toEqual([{ use: '/blog' }, { value: 'v', all: true }])
  })

  it('offers no choice for all projects when the dashboard does not know it', () => {
    expect(asksOf(S, [], [{ id: 'old', kind: 'secret', session: S, name: 'API_KEY', keep: true, at: T0 }])[0]).toMatchObject({ all: null, others: [] })
  })

  it('sends a secret as it was typed to its own card, and a no without a value', async () => {
    const p = asked()
    p.answers.push(OK, OK)
    expect(await p.asks.answer(S, 's:abc', 'allow', undefined, '')).toMatchObject({ ok: false, reason: 'refused', error: 'Type a value first' })
    expect(await p.asks.answer(S, 's:abc', 'allow', undefined, ` ${'x'.repeat(ANSWER_MAX + 1)} `)).toEqual({ ok: true })
    expect(await p.asks.answer(S, 's:def', 'deny')).toEqual({ ok: true })
    expect(p.writes).toEqual([
      { path: 'secret/abc/answer', body: { value: ` ${'x'.repeat(ANSWER_MAX + 1)} ` } },
      { path: 'secret/def/decline', body: {} },
    ])
  })

  it('closes a secret answered elsewhere and keeps one that failed open', async () => {
    const p = asked()
    p.answers.push(refused(404, 'this request is no longer open'), refused(400, 'the value must be one line'), OK)
    expect(await p.asks.answer(S, 's:abc', 'allow', undefined, 'v')).toMatchObject({ ok: false, reason: 'already-answered' })
    expect(await p.asks.answer(S, 's:def', 'allow', undefined, 'v')).toMatchObject({ ok: false, reason: 'refused', error: 'the value must be one line' })
    expect(await p.asks.answer(S, 's:def', 'allow', undefined, 'v')).toEqual({ ok: true })
  })

  it('never answers a problem', async () => {
    const p = phone()
    p.asks.set(S, asksOf(
      S, [],
      [{ id: '1', kind: 'sudo', session: S, at: T0 }, { id: '2', kind: 'sudo', session: 'claude-other', at: T0 }],
      [{ id: '1', kind: 'login', session: S, text: 'Log in again', at: T0 }],
    ))
    p.clock.now += ASK_GAP_MS
    expect(await p.asks.answer(S, 'p:1', 'allow')).toMatchObject({ ok: false, reason: 'refused' })
    expect(await p.asks.answer(S, 's:2', 'allow')).toMatchObject({ ok: false, reason: 'gone' })
    expect(p.writes).toEqual([])
  })
})

describe('the cards', () => {
  it('shows the whole command and says its description in the name of the agent', () => {
    const command = `echo ${'a'.repeat(9000)}\nrm -rf build`
    expect(askOf(permission('r1', command))).toMatchObject({ kind: 'permission', what: command, says: 'Claude says: List files', reason: null, waits: null })
    expect(piecesOf(command).join('').replace(/\n/g, '')).toBe(command.replace(/\n/g, ''))
  })

  it('splits a long text at line ends and loses nothing', () => {
    const text = Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\n')
    const pieces = piecesOf(text)
    expect(pieces.length).toBeGreaterThan(1)
    expect(pieces.join('\n')).toBe(text)
    expect(piecesOf('a\n\nb')).toEqual(['a\n\nb'])
  })

  it('makes hidden characters and long gaps visible', () => {
    expect(commandOf('Bash', { command: 'ls \u202egnp\u200b' })).toBe('ls \\u202egnp\\u200b')
    expect(commandOf('Bash', { command: `ls${'\n'.repeat(40)}rm x` })).toBe('ls\n[39 empty lines]\nrm x')
  })

  it('shows the change of an edit and every field of an unknown tool', () => {
    expect(commandOf('Edit', { file_path: '/a', old_string: 'one', new_string: 'two' })).toBe('Edit /a\nreplace:\none\nwith:\ntwo')
    expect(commandOf('mcp__demo__run', { target: 'all' })).toContain('"target": "all"')
  })

  it('shows the short text until the live stream brings the input', () => {
    const { input: _, ...short } = permission()
    expect(askOf(short)).toMatchObject({ what: 'List files', input: {} })
    expect(askOf(permission())).toMatchObject({ what: 'ls -la' })
    expect(askOf({ ...plan, input: undefined })).toMatchObject({ kind: 'plan', plan: '' })
  })

  it('says in words what a request wants, for the agent of the chat', () => {
    const asked = (tool: string, input: PendingRequest['input'], more = {}) => askOf({ rid: 'r1', kind: 'permission', tool, input, at: T0, ...more }, 'Codex')
    expect(asked('Network', { host: 'example.com', protocol: 'https' }, { reason: 'To fetch\u202e' })).toMatchObject({
      title: 'Codex wants to use the network', what: 'Connect to example.com over https', reason: 'To fetch\\u202e', waits: null,
    })
    expect(asked('Edit', { changes: [{ path: '/a', kind: { type: 'delete' }, diff: '' }] })).toMatchObject({ title: 'Codex wants to delete a file', what: 'Delete /a', waits: null })
    expect(asked('Bash', { command: 'ls', description: 'List' })).toMatchObject({ title: 'Codex wants to use Bash', says: 'Codex says: List' })
  })

  it('says why a request that is not shown whole cannot be allowed', () => {
    const { input: _, ...short } = permission()
    expect(askOf(short)).toMatchObject({ what: 'List files', waits: expect.stringContaining('The full command is still loading') })
    expect(askOf({ ...short, input: {} })).toMatchObject({ waits: expect.stringContaining('The full command cannot be shown here') })
    expect(askOf({ ...short, tool: 'Edit', input: { changes: [{ path: '/a' }] } })).toMatchObject({ waits: expect.stringContaining('The full change cannot be shown here') })
    expect(askOf({ ...plan, input: undefined })).toMatchObject({ waits: expect.stringContaining('press Keep planning') })
  })

  it('says that a plan has no text, or names its file', () => {
    expect(askOf({ ...plan, input: {} })).toMatchObject({ plan: '', waits: null, instead: 'Claude did not write a plan. It starts without one if you approve.' })
    expect(askOf({ ...plan, input: { planFilePath: '/p/plan.md' } })).toMatchObject({ plan: '', waits: null, instead: 'The plan is in /p/plan.md' })
  })

  it('reads a plan and a question with missing fields', () => {
    expect(askOf(plan)).toMatchObject({ kind: 'plan', plan: '# Plan\nDo it' })
    const bare = { rid: 'q', kind: 'question', at: T0, questions: [{ question: 'Name?' }] } as unknown as PendingRequest
    expect(askOf(bare)).toMatchObject({ kind: 'question', questions: [{ question: 'Name?', options: [] }] })
  })

  it('picks one or many', () => {
    const one = togglePick(colour, togglePick(colour, undefined, 'Red'), 'Blue')
    const many = togglePick(parts, togglePick(parts, undefined, 'Top'), 'Base')
    expect([one.picked, many.picked, togglePick(parts, many, 'Top').picked]).toEqual([['Blue'], ['Top', 'Base'], ['Base']])
    expect([answersInstantly([colour]), answersInstantly([parts]), answersInstantly([colour, parts])]).toEqual([true, false, false])
    expect(answersReady([colour], answersOf([colour], [{ picked: [], other: '  ' }]))).toBe(false)
    expect(answersReady([colour], answersOf([colour], [{ picked: [], other: 'Green' }]))).toBe(true)
  })

  it('keeps what was typed while the card stays, and drops it with a changed card', () => {
    const p = phone(permission())
    p.asks.setDraft(S, 'r1', { picks: [], note: 'no' })
    p.asks.set(S, asksOf(S, [permission()]))
    expect(p.asks.draft(S, 'r1').note).toBe('no')
    p.asks.set(S, asksOf(S, [permission('r1', 'other')]))
    expect(p.asks.draft(S, 'r1').note).toBe('')
  })
})
