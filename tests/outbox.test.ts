import { describe, expect, it } from 'bun:test'
import type { HttpRequest, HttpResponse, InboxMessage, Link, ScheduleJob, Turn } from '../src/core/contract'
import { createOutbox, createWrite, DOUBLE_TAP_MS, queuedMessages, WRITE_TIMEOUT_MS, type WriteOutcome } from '../src/core/outbox'

const S = 'claude-demo'
const T0 = 1_700_000_000_000
const LOST: WriteOutcome = { kind: 'unconfirmed', error: 'Not confirmed' }
const BUSY: WriteOutcome = { kind: 'refused', status: 409, error: 'busy', dropped: false }
const UNPAIRED: WriteOutcome = { kind: 'unpaired', error: 'This phone is not paired any more' }
const took = (id: string): WriteOutcome => ({ kind: 'ok', reply: { ok: true, id } })
const queuedAs = (job: ScheduleJob): WriteOutcome => ({ kind: 'ok', reply: { ok: true, job } })

const turn = (id: string, text: string, ts: number): Turn => ({ id, role: 'user', text, ts })
const message = (id: string, text: string, at: number): InboxMessage => ({ id, text, at })
const jobOf = (id: string, text: string, at: number, more: Partial<ScheduleJob> = {}): ScheduleJob => ({
  id, session: S, at, prompts: [text], idx: 0, createdAt: at, state: 'waiting', whenFree: true, ...more,
})

function phone() {
  const store = new Map<string, string>()
  const writes: { path: string; body: Record<string, unknown> }[] = []
  const answers: (WriteOutcome | Promise<WriteOutcome>)[] = []
  const clock = { now: T0 }
  const net = { link: 'live' as Link }
  const count = { ids: 0, unpaired: 0 }
  const timers: { ms: number; fn: () => void }[] = []
  const kv = {
    get: (key: string) => store.get(key) ?? null,
    set: (key: string, value: string) => void store.set(key, value),
    remove: (key: string) => void store.delete(key),
  }
  const start = () =>
    createOutbox({
      ports: { now: () => clock.now, newId: () => `o${++count.ids}`, after: (ms: number, fn: () => void) => { const timer = { ms, fn }; timers.push(timer); return () => void timers.splice(timers.indexOf(timer), 1) }, kv },
      write: async (path, body) => {
        writes.push({ path, body })
        const next = answers.shift()
        if (!next) throw new Error(`no answer prepared for ${path}`)
        return next
      },
      link: () => net.link,
      onUnpaired: () => void count.unpaired++,
    })
  return { store, writes, answers, clock, net, count, timers, start, box: start() }
}

const held = () => {
  let settle: (outcome: WriteOutcome) => void = () => {}
  const promise = new Promise<WriteOutcome>(resolve => { settle = resolve })
  return { promise, settle }
}
const breathe = () => new Promise(resolve => setTimeout(resolve, 0))
const states = (box: ReturnType<typeof createOutbox>) => box.items(S).map(item => item.state)

describe('sending', () => {
  it('writes once, saves before the write and empties the draft', async () => {
    const p = phone()
    const answer = held()
    p.answers.push(answer.promise)
    p.box.setDraft(S, 'hello')
    const sending = p.box.send(S, 'hello', 'now')
    expect(states(p.box)).toEqual(['sending'])
    expect(p.box.draft(S)).toBe('')
    expect(p.store.get(`outbox.${S}`)).toContain('hello')
    answer.settle(took('m-1'))
    expect((await sending).state).toBe('sent')
    expect(p.writes).toEqual([{ path: 'send', body: { session: S, text: 'hello', msgId: 'o1' } }])
  })

  it('turns a double tap into one write', async () => {
    const p = phone()
    p.answers.push(took('m-1'))
    const [a, b] = await Promise.all([p.box.send(S, 'hello', 'now'), p.box.send(S, 'hello', 'now')])
    expect(a.id).toBe(b.id)
    expect(p.writes).toHaveLength(1)
  })

  it('sends the same text twice when it is meant, and confirms each one with its own turn', async () => {
    const p = phone()
    p.answers.push(LOST, LOST)
    await p.box.send(S, 'again', 'now')
    p.clock.now += DOUBLE_TAP_MS
    await p.box.send(S, 'again', 'now')
    expect(p.writes).toHaveLength(2)
    expect(states(p.box)).toEqual(['unconfirmed', 'unconfirmed'])
    p.box.observe(S, { turns: [turn('t1', 'again', T0 + 10)] })
    expect(states(p.box)).toEqual(['unconfirmed'])
    p.box.observe(S, { turns: [turn('t1', 'again', T0 + 10), turn('t2', 'again', T0 + 1200)] })
    expect(p.box.items(S)).toEqual([])
    expect(p.writes).toHaveLength(2)
  })

  it('keeps the order of two messages', async () => {
    const p = phone()
    const first = held()
    p.answers.push(first.promise, took('m-2'))
    const a = p.box.send(S, 'one', 'now')
    const b = p.box.send(S, 'two', 'now')
    await breathe()
    expect(p.writes.map(w => w.body.text)).toEqual(['one'])
    first.settle(took('m-1'))
    await Promise.all([a, b])
    expect(p.writes.map(w => w.body.text)).toEqual(['one', 'two'])
  })

  it('sends nothing for an empty text and leaves the draft alone', async () => {
    const p = phone()
    p.box.setDraft(S, 'kept')
    expect((await p.box.send(S, '  ', 'now')).state).toBe('failed')
    expect(p.box.draft(S)).toBe('kept')
    expect(p.writes).toEqual([])
  })

  for (const link of ['offline', 'unpaired', 'app-too-old', 'server-too-old'] as Link[]) {
    it(`writes nothing and keeps the text when the link is ${link}`, async () => {
      const p = phone()
      p.net.link = link
      p.box.setDraft(S, 'hello')
      expect((await p.box.send(S, 'hello', 'now')).state).toBe('failed')
      expect(p.box.draft(S)).toBe('hello')
      expect(p.writes).toEqual([])
    })
  }
})

describe('refused', () => {
  it('puts the text of a 409 back above what was typed meanwhile', async () => {
    const p = phone()
    const answer = held()
    p.answers.push(answer.promise)
    p.box.setDraft(S, 'first')
    const sending = p.box.send(S, 'first', 'now')
    p.box.setDraft(S, 'second')
    answer.settle(BUSY)
    expect(await sending).toMatchObject({ state: 'failed', error: 'busy' })
    expect(p.box.draft(S)).toBe('first\nsecond')
    expect(p.writes).toHaveLength(1)
  })

  it('keeps the text on 401 and says that the phone is not paired', async () => {
    const p = phone()
    p.answers.push(UNPAIRED)
    p.box.setDraft(S, 'hello')
    expect((await p.box.send(S, 'hello', 'now')).state).toBe('failed')
    expect(p.count.unpaired).toBe(1)
    expect(p.start().draft(S)).toBe('hello')
    expect(p.writes).toHaveLength(1)
  })
})

describe('a lost answer', () => {
  const lose = async (text = 'hello') => {
    const p = phone()
    p.answers.push(LOST)
    await p.box.send(S, text, 'now')
    expect(states(p.box)).toEqual(['unconfirmed'])
    return p
  }

  it('is confirmed by the inbox and then handed to the transcript', async () => {
    const p = await lose()
    p.box.observe(S, { inbox: [message('m-1', 'hello', T0 + 5)] })
    expect(p.box.items(S)).toEqual([])
    p.box.observe(S, { inbox: [] })
    expect(states(p.box)).toEqual(['sent'])
    p.box.observe(S, { turns: [turn('t1', 'hello', T0 + 9)] })
    expect(p.box.items(S)).toEqual([])
    expect(p.writes).toHaveLength(1)
  })

  it('is confirmed by a turn that the transcript has cut', async () => {
    const text = 'x'.repeat(5000)
    const p = await lose(text)
    p.box.observe(S, { turns: [turn('t1', `${text.slice(0, 4000)}…`, T0 + 5)] })
    expect(p.box.items(S)).toEqual([])
  })

  it('takes one cut turn for one of two long messages that begin the same', async () => {
    const start = 'long '.repeat(900)
    const p = await lose(`${start}one`)
    p.answers.push(LOST)
    await p.box.send(S, `${start}two`, 'now')
    const cut = `${start.slice(0, 4000)}…`
    p.box.observe(S, { turns: [turn('t1', cut, T0 + 5)] })
    expect(states(p.box)).toEqual(['unconfirmed'])
    p.box.observe(S, { turns: [turn('t1', cut, T0 + 5), turn('t2', cut, T0 + 9)] })
    expect(p.box.items(S)).toEqual([])
    expect(p.writes).toHaveLength(2)
  })

  it('is not confirmed by a delivered message with the same text', async () => {
    const p = await lose()
    p.clock.now += 3000
    p.answers.push(took('m-1'))
    await p.box.send(S, 'hello', 'now')
    p.box.observe(S, { inbox: [message('m-1', 'hello', T0 + 3000)] })
    p.box.observe(S, { inbox: [], turns: [turn('t1', 'hello', T0 + 4000)] })
    expect(states(p.box)).toEqual(['unconfirmed'])
    expect(p.writes).toHaveLength(2)
  })

  it('is not confirmed by an older message with the same text', async () => {
    const p = phone()
    p.box.observe(S, { turns: [turn('t0', 'hello', T0 - 1000)] })
    p.answers.push(LOST)
    await p.box.send(S, 'hello', 'now')
    p.box.observe(S, { turns: [turn('t0', 'hello', T0 - 1000)] })
    p.box.observe(S, { turns: [turn('t0', 'hello', T0 - 1000), turn('t00', 'hello', T0 - 120000)] })
    expect(states(p.box)).toEqual(['unconfirmed'])
  })

  it('is never written again by itself', async () => {
    const p = await lose()
    p.clock.now += 3_600_000
    p.box.observe(S, { turns: [], inbox: [], jobs: [] })
    p.start().items(S)
    await breathe()
    expect(states(p.box)).toEqual(['unconfirmed'])
    expect(p.writes).toHaveLength(1)
  })

  it('is written once more when the person taps Send again twice', async () => {
    const p = await lose()
    const { id } = p.box.items(S)[0]!
    p.answers.push(took('m-2'))
    const results = await Promise.all([p.box.sendAgain(S, id), p.box.sendAgain(S, id)])
    expect(results.map(r => r.ok)).toEqual([true, false])
    expect(p.writes).toHaveLength(2)
    expect(p.writes[1]).toEqual(p.writes[0]!)
  })

  it('keeps its message id over a kill, and the same text typed again has another one', async () => {
    const p = await lose()
    const { id } = p.box.items(S)[0]!
    const next = p.start()
    p.answers.push(took('m-2'), took('m-3'))
    await next.sendAgain(S, id)
    p.clock.now += DOUBLE_TAP_MS
    await next.send(S, 'hello', 'now')
    const ids = p.writes.map(({ body }) => body.msgId)
    expect(ids[1]).toBe(ids[0]!)
    expect(ids[2]).not.toBe(ids[0]!)
  })

  it('goes away when the person discards it', async () => {
    const p = await lose()
    p.box.discard(S, p.box.items(S)[0]!.id)
    expect(p.box.items(S)).toEqual([])
    expect(p.start().items(S)).toEqual([])
  })
})

describe('a message that was not delivered', () => {
  const lost = (msgId: string, text = 'hello', id = 'm-1') => ({ id, msgId, text, at: T0, why: 'stopped' })

  it('goes out once with its own message id when Send again is tapped twice', async () => {
    const p = phone()
    const answer = held()
    p.answers.push(answer.promise)
    const first = p.box.resend(S, 'far', 'hello')
    const second = p.box.resend(S, 'far', 'hello')
    await breathe()
    answer.settle(took('m-2'))
    expect([(await first).ok, (await second).ok]).toEqual([true, false])
    expect(p.writes).toEqual([{ path: 'send', body: { session: S, text: 'hello', msgId: 'far' } }])
    expect(p.box.msgIds(S)).toEqual(['far'])
  })

  it('is not sent while offline', async () => {
    const p = phone()
    p.net.link = 'offline'
    expect((await p.box.resend(S, 'far', 'hello')).ok).toBe(false)
    expect(p.writes).toEqual([])
    expect(p.box.items(S)).toEqual([])
  })

  it('stays one unconfirmed row when the answer is lost, until the server lists it again', async () => {
    const p = phone()
    const dropped = [lost('far')]
    p.box.observe(S, { dropped })
    p.answers.push(LOST)
    await p.box.resend(S, 'far', 'hello')
    p.box.observe(S, { dropped, turns: [] })
    expect(states(p.box)).toEqual(['unconfirmed'])
    p.box.observe(S, { dropped: [lost('far')] })
    expect(p.box.items(S)).toEqual([])
  })

  it('leaves the draft alone when the server refuses it', async () => {
    const p = phone()
    p.answers.push(BUSY)
    p.box.setDraft(S, 'next')
    p.box.observe(S, { dropped: [lost('far')] })
    expect(await p.box.resend(S, 'far', 'hello')).toEqual({ ok: false, reason: 'refused', error: 'busy' })
    expect(p.box.draft(S)).toBe('next')
    expect(p.box.items(S)).toEqual([])
  })

  it('goes back to the draft when it is refused after the server stopped listing it', async () => {
    const p = phone()
    const answer = held()
    p.answers.push(answer.promise)
    p.box.setDraft(S, 'next')
    p.box.observe(S, { dropped: [lost('far')] })
    const sending = p.box.resend(S, 'far', 'hello')
    p.box.observe(S, { dropped: [] })
    answer.settle(BUSY)
    expect((await sending).ok).toBe(false)
    expect(p.box.draft(S)).toBe('hello\nnext')
  })

  it('takes away the sent row of this phone, and its turn confirms the second send', async () => {
    const p = phone()
    p.answers.push(took('m-1'), took('m-2'))
    const { id } = await p.box.send(S, 'hello', 'now')
    p.box.observe(S, { inbox: [message('m-1', 'hello', T0)], dropped: [] })
    p.box.observe(S, { inbox: [], dropped: [lost(id)] })
    expect(p.box.items(S)).toEqual([])
    await p.box.resend(S, id, 'hello')
    expect(states(p.box)).toEqual(['sent'])
    p.box.observe(S, { inbox: [], dropped: [], turns: [turn('t1', 'hello', T0 + 10)] })
    expect(p.box.items(S)).toEqual([])
    expect(p.writes).toHaveLength(2)
  })
})

describe('after a kill', () => {
  it('shows a message that was being sent as not confirmed, without a second write', async () => {
    const p = phone()
    p.answers.push(held().promise)
    void p.box.send(S, 'hello', 'now')
    await breathe()
    const next = p.start()
    expect(states(next)).toEqual(['unconfirmed'])
    next.observe(S, { turns: [turn('t1', 'hello', T0 + 5)] })
    expect(next.items(S)).toEqual([])
    expect(p.writes).toHaveLength(1)
  })

  it('keeps the draft of each chat', () => {
    const p = phone()
    p.box.setDraft(S, 'here')
    p.box.setDraft('claude-other', 'there')
    const next = p.start()
    expect([next.draft(S), next.draft('claude-other')]).toEqual(['here', 'there'])
  })

  it('starts empty from a store it cannot read', () => {
    const p = phone()
    p.store.set(`outbox.${S}`, '{broken')
    expect(p.start().items(S)).toEqual([])
  })
})

describe('the queue', () => {
  it('queues with one write and leaves the row to the job', async () => {
    const p = phone()
    const job = jobOf('job-1', 'later', T0)
    p.answers.push(queuedAs(job))
    await p.box.send(S, 'later', 'queue')
    expect(p.writes).toEqual([{ path: 'schedule', body: { session: S, prompts: ['later'], whenFree: true, msgId: 'o1' } }])
    expect(states(p.box)).toEqual(['sent'])
    p.box.observe(S, { jobs: [job] })
    expect(p.box.items(S)).toEqual([])
    expect(queuedMessages([job], S)).toEqual([{ id: 'job-1', text: 'later', at: T0, from: 'schedule' }])
  })

  it('confirms a queued message whose answer was lost', async () => {
    const p = phone()
    p.answers.push(LOST)
    await p.box.send(S, 'later', 'queue')
    p.box.observe(S, { jobs: [jobOf('job-1', 'later', T0 + 5)] })
    expect(p.box.items(S)).toEqual([])
    expect(p.writes).toHaveLength(1)
  })

  it('gives the text back when the server could not send its job', async () => {
    const p = phone()
    const job = jobOf('job-1', 'later', T0)
    p.answers.push(queuedAs(job))
    await p.box.send(S, 'later', 'queue')
    p.box.observe(S, { jobs: [job] })
    p.box.observe(S, { jobs: [{ ...job, state: 'failed', error: 'chat is gone' }] })
    expect(states(p.box)).toEqual(['failed'])
    expect(p.box.draft(S)).toBe('later')
  })

  const waiting = () => {
    const p = phone()
    const job = jobOf('job-1', 'later', T0 - 60000)
    p.box.observe(S, { jobs: [job] })
    return { ...p, job }
  }

  it('sends now once for a double tap', async () => {
    const p = waiting()
    p.answers.push(took('m-1'))
    const results = await Promise.all([p.box.sendQueued(S, 'job-1'), p.box.sendQueued(S, 'job-1')])
    expect(results.map(r => r.ok)).toEqual([true, false])
    expect((await p.box.sendQueued(S, 'job-1')).ok).toBe(false)
    expect(p.writes).toEqual([{ path: 'schedule-now', body: { id: 'job-1' } }])
  })

  it('keeps a message whose Send now lost its answer', async () => {
    const p = waiting()
    p.answers.push(LOST)
    expect(await p.box.sendQueued(S, 'job-1')).toMatchObject({ ok: false, reason: 'unconfirmed' })
    p.box.observe(S, { jobs: [] })
    expect(p.box.items(S)).toMatchObject([{ text: 'later', state: 'unconfirmed' }])
    p.box.observe(S, { inbox: [message('m-1', 'later', T0 + 5)] })
    p.box.observe(S, { inbox: [] })
    expect(states(p.box)).toEqual(['sent'])
    expect(p.writes).toHaveLength(1)
  })

  it('leaves the job in the queue when Send now is refused', async () => {
    const p = waiting()
    p.answers.push(BUSY)
    expect(await p.box.sendQueued(S, 'job-1')).toMatchObject({ ok: false, reason: 'refused', error: 'busy' })
    expect(p.box.items(S)).toEqual([])
    expect(p.box.draft(S)).toBe('')
  })

  it('puts the text in the draft when the server refused it and dropped the job', async () => {
    const p = waiting()
    p.answers.push({ kind: 'refused', status: 500, error: 'too long', dropped: true })
    await p.box.sendQueued(S, 'job-1')
    expect(p.box.draft(S)).toBe('later')
    expect(p.writes).toHaveLength(1)
  })

  it('moves the text to the draft once for Edit', async () => {
    const p = waiting()
    p.answers.push({ kind: 'ok', reply: { ok: true } })
    await Promise.all([p.box.editQueued(S, 'job-1'), p.box.editQueued(S, 'job-1')])
    p.box.observe(S, { jobs: [] })
    expect(p.box.draft(S)).toBe('later')
    expect(p.writes).toEqual([{ path: 'schedule-remove', body: { id: 'job-1' } }])
  })

  it('does not lose the text when the answer to Edit is lost, even after a kill', async () => {
    const p = waiting()
    p.answers.push(LOST)
    await p.box.editQueued(S, 'job-1')
    expect(p.box.draft(S)).toBe('')
    const next = p.start()
    next.observe(S, { jobs: [] })
    expect(next.draft(S)).toBe('later')
    next.observe(S, { jobs: [] })
    expect(next.draft(S)).toBe('later')
    expect(p.writes).toHaveLength(1)
  })

  it('removes with one write and leaves the draft alone', async () => {
    const p = waiting()
    p.answers.push({ kind: 'ok', reply: { ok: true } })
    const results = await Promise.all([p.box.removeQueued(S, 'job-1'), p.box.removeQueued(S, 'job-1')])
    expect(results.map(r => r.ok)).toEqual([true, false])
    expect(p.box.draft(S)).toBe('')
    expect(p.writes).toHaveLength(1)
  })

  it('cannot take back a message that is already in the inbox', async () => {
    const p = phone()
    p.box.observe(S, { inbox: [message('m-1', 'hello', T0)] })
    for (const act of [p.box.sendQueued, p.box.editQueued, p.box.removeQueued]) {
      expect(await act(S, 'm-1')).toMatchObject({ ok: false, reason: 'gone' })
    }
    expect(p.writes).toEqual([])
  })

  it('takes the text out of the draft again when the edited job turns out to be sent', async () => {
    const p = waiting()
    p.answers.push({ kind: 'ok', reply: { ok: true } })
    p.box.setDraft(S, 'typed')
    await p.box.editQueued(S, 'job-1')
    expect(p.box.draft(S)).toBe('later\ntyped')
    p.box.observe(S, { jobs: [{ ...p.job, state: 'sent' }] })
    expect(p.box.draft(S)).toBe('typed')
  })

  it('writes nothing for a job that is no longer waiting', async () => {
    const p = waiting()
    p.box.observe(S, { jobs: [{ ...p.job, state: 'sent' }] })
    for (const act of [p.box.sendQueued, p.box.editQueued, p.box.removeQueued]) {
      expect(await act(S, 'job-1')).toMatchObject({ ok: false, reason: 'gone' })
    }
    expect(p.writes).toEqual([])
  })
})

describe('a phone clock that is off', () => {
  const OFF = 600_000

  it('finds a lost message with the clock from an earlier answer', async () => {
    const p = phone()
    p.answers.push({ ...took('m-1'), at: T0 - OFF }, LOST)
    await p.box.send(S, 'first', 'now')
    await p.box.send(S, 'hello', 'now')
    p.box.observe(S, { turns: [turn('t1', 'hello', T0 - OFF + 1000)] })
    expect(p.box.items(S).filter(item => item.text === 'hello')).toEqual([])
  })

  it('finds a lost message once the clock is known', async () => {
    const p = phone()
    p.answers.push(LOST)
    await p.box.send(S, 'hello', 'now')
    p.box.observe(S, { turns: [turn('t1', 'hello', T0 - OFF + 1000)] })
    expect(states(p.box)).toEqual(['unconfirmed'])
    p.box.observe(S, { ahead: -OFF })
    expect(p.box.items(S)).toEqual([])
  })

  it('does not take an identical message from before the send for a lost one', async () => {
    const p = phone()
    p.answers.push(LOST)
    p.box.observe(S, { ahead: OFF })
    await p.box.send(S, 'hello', 'now')
    p.box.observe(S, { turns: [turn('t1', 'hello', T0 + OFF - 120_000)] })
    expect(states(p.box)).toEqual(['unconfirmed'])
  })

  it('keeps the clock of a message over a kill', async () => {
    const p = phone()
    p.answers.push(LOST)
    p.box.observe(S, { ahead: -OFF })
    await p.box.send(S, 'hello', 'now')
    const next = p.start()
    next.observe(S, { turns: [turn('t1', 'hello', T0 - OFF + 1000)] })
    expect(next.items(S)).toEqual([])
  })
})

describe('the same text more than once', () => {
  it('confirms two lost messages when the later one is seen first', async () => {
    const p = phone()
    p.answers.push(LOST, LOST)
    await p.box.send(S, 'yes', 'now')
    p.clock.now += 70_000
    await p.box.send(S, 'yes', 'now')
    p.box.observe(S, { inbox: [message('m-2', 'yes', T0 + 70_000)] })
    p.box.observe(S, { turns: [turn('t1', 'yes', T0 + 1000)] })
    p.box.observe(S, { inbox: [], turns: [turn('t1', 'yes', T0 + 1000), turn('t2', 'yes', T0 + 71_000)] })
    expect(p.box.items(S)).toEqual([])
    expect(p.writes).toHaveLength(2)
  })

  it('does not take a message the laptop sent 30 s earlier for a lost one', async () => {
    const p = phone()
    p.box.observe(S, { ahead: 0 })
    p.clock.now += 30_000
    p.answers.push(LOST)
    await p.box.send(S, 'yes', 'now')
    p.box.observe(S, { turns: [turn('t1', 'yes', T0)] })
    expect(states(p.box)).toEqual(['unconfirmed'])
  })

  it('does not merge a delivered message with the one the laptop sent 30 s earlier', async () => {
    const p = phone()
    p.clock.now += 30_000
    p.answers.push({ ...took('m-2'), at: T0 + 30_000 }, LOST)
    await p.box.send(S, 'yes', 'now')
    p.box.observe(S, { turns: [turn('t1', 'yes', T0)], inbox: [message('m-2', 'yes', T0 + 30_000)] })
    p.clock.now += 3000
    await p.box.send(S, 'yes', 'now')
    p.box.observe(S, { turns: [turn('t1', 'yes', T0), turn('t2', 'yes', T0 + 34_000)], inbox: [] })
    expect(states(p.box)).toEqual(['unconfirmed'])
  })

  it('gives a new message its own place when the queued one before it already has a turn', async () => {
    const p = phone()
    p.answers.push({ ...queuedAs(jobOf('job-1', 'yes', T0)), at: T0 }, LOST)
    await p.box.send(S, 'yes', 'queue')
    p.clock.now += 25_000
    await p.box.send(S, 'yes', 'now')
    p.box.observe(S, { turns: [turn('t1', 'yes', T0 + 2000)], inbox: [message('m-2', 'yes', T0 + 25_000)] })
    expect(p.box.items(S)).toEqual([])
    p.box.observe(S, { turns: [turn('t1', 'yes', T0 + 2000), turn('t2', 'yes', T0 + 26_000)], inbox: [] })
    expect(p.box.items(S)).toEqual([])
  })
})

describe('before the jobs are known', () => {
  const restarted = async () => {
    const p = phone()
    const job = jobOf('job-1', 'later', T0)
    p.answers.push(queuedAs(job))
    await p.box.send(S, 'later', 'queue')
    p.box.observe(S, { jobs: [job] })
    const next = p.start()
    next.observe(S, { turns: [], inbox: [] })
    return { ...p, next, job }
  }

  it('still gives the text back when the job fails after a restart', async () => {
    const { next, job } = await restarted()
    expect(next.items(S)).toEqual([])
    next.observe(S, { jobs: [{ ...job, state: 'failed', error: 'session gone' }] })
    expect(next.draft(S)).toBe('later')
  })

  it('calls Send now, Edit and Remove offline and leaves the message alone', async () => {
    const { next, net, writes, job } = await restarted()
    for (const link of ['connecting', 'stale', 'live'] as Link[]) {
      net.link = link
      for (const act of [next.sendQueued, next.editQueued, next.removeQueued]) {
        expect(await act(S, 'job-1')).toEqual({ ok: false, reason: 'offline', error: 'No connection to the server' })
      }
    }
    expect(next.draft(S)).toBe('')
    expect(writes).toHaveLength(1)
    next.observe(S, { jobs: [{ ...job, state: 'failed', error: 'session gone' }] })
    expect(next.draft(S)).toBe('later')
  })
})

describe('stop', () => {
  it('presses esc once for a double tap and again for a later one', async () => {
    const p = phone()
    p.answers.push({ kind: 'ok', reply: { ok: true } }, LOST)
    await Promise.all([p.box.stop(S), p.box.stop(S)])
    expect(p.writes).toEqual([{ path: 'key', body: { session: S, key: 'esc' } }])
    expect(await p.box.stop(S)).toMatchObject({ ok: false, reason: 'unconfirmed' })
    expect(p.writes).toHaveLength(2)
  })
})

describe('stopping a background task', () => {
  const fire = (p: ReturnType<typeof phone>) => {
    for (const timer of p.timers.splice(0)) timer.fn()
  }

  it('writes once for a double tap and says it is stopping for ten seconds', async () => {
    const p = phone()
    const answer = held()
    p.answers.push(answer.promise)
    const first = p.box.stopTask(S, 'b1')
    const second = p.box.stopTask(S, 'b1')
    expect(p.box.taskStops(S).get('b1')).toEqual({ state: 'stopping' })
    answer.settle({ kind: 'ok', reply: { ok: true } })
    expect(await Promise.all([first, second])).toEqual([{ ok: true }, { ok: true }])
    expect(p.writes).toEqual([{ path: 'hl-task-stop', body: { session: S, id: 'b1' } }])
    expect(p.timers.map(timer => timer.ms)).toEqual([10_000])
    fire(p)
    expect(p.box.taskStops(S).size).toBe(0)
  })

  it('says why it could not stop for five seconds and can be tried again', async () => {
    const p = phone()
    p.answers.push(BUSY, { kind: 'ok', reply: { ok: true } })
    await p.box.stopTask(S, 'b1')
    expect(p.box.taskStops(S).get('b1')).toEqual({ state: 'failed', error: 'busy' })
    expect(p.timers.map(timer => timer.ms)).toEqual([5_000])
    await p.box.stopTask(S, 'b1')
    expect(p.box.taskStops(S).get('b1')).toEqual({ state: 'stopping' })
    p.timers.shift()!.fn()
    expect(p.box.taskStops(S).get('b1')).toEqual({ state: 'stopping' })
  })

  it('writes nothing while the connection is not live', async () => {
    const p = phone()
    p.net.link = 'offline'
    expect(await p.box.stopTask(S, 'b1')).toMatchObject({ ok: false })
    expect(p.writes).toEqual([])
    expect(p.box.taskStops(S).get('b1')).toMatchObject({ state: 'failed' })
  })
})

describe('the write', () => {
  const wire = (http: (request: HttpRequest) => Promise<HttpResponse>) => {
    const requests: HttpRequest[] = []
    const timers: { ms: number; fn: () => void; cancelled: boolean }[] = []
    const write = createWrite(
      {
        http: request => {
          requests.push(request)
          return http(request)
        },
        after: (ms, fn) => {
          const timer = { ms, fn, cancelled: false }
          timers.push(timer)
          return () => { timer.cancelled = true }
        },
      },
      { url: 'https://dash.example/', token: 'token' },
    )
    return { write, requests, timers }
  }
  const says = (status: number, body: string) => async (): Promise<HttpResponse> => ({
    status, headers: {}, text: async () => body, stream: async function* () {},
  })

  it('posts JSON with the token, once', async () => {
    const w = wire(says(200, '{"ok":true,"id":"m-1"}'))
    expect(await w.write('send', { session: S, text: 'hi' })).toEqual({ kind: 'ok', reply: { ok: true, id: 'm-1' } })
    expect(w.requests).toHaveLength(1)
    expect(w.requests[0]).toMatchObject({
      method: 'POST', url: 'https://dash.example/api/send', body: '{"session":"claude-demo","text":"hi"}',
      headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    })
    expect(w.timers[0]!.cancelled).toBe(true)
  })

  const cases: [string, number, string, WriteOutcome['kind']][] = [
    ['401', 401, '{"error":"unauthorized","pair":true}', 'unpaired'],
    ['401 of a proxy', 401, '<html>', 'refused'],
    ['400', 400, '{"ok":false,"error":"empty"}', 'refused'],
    ['409', 409, '{"error":"busy"}', 'refused'],
    ['500 that says it was not taken', 500, '{"ok":false,"error":"chat runner is not reachable"}', 'refused'],
    ['a runner that did not answer', 400, '{"ok":false,"error":"runner did not answer"}', 'unconfirmed'],
    ['a runner that went away', 400, '{"ok":false,"error":"runner went away"}', 'unconfirmed'],
    ['502 from a proxy', 502, '<html>', 'unconfirmed'],
    ['502 of a proxy that answers in JSON', 502, '{"ok":false,"error":"bad gateway"}', 'unconfirmed'],
    ['504 of a proxy that answers in JSON', 504, '{"ok":false,"error":"timeout"}', 'unconfirmed'],
    ['503 that says it was not taken', 503, '{"ok":false,"error":"not ready"}', 'refused'],
    ['408', 408, '{"error":"timeout"}', 'unconfirmed'],
    ['200 that is not JSON', 200, '<html>', 'unconfirmed'],
  ]
  for (const [name, status, body, kind] of cases) {
    it(`reads ${name} as ${kind}`, async () => {
      const w = wire(says(status, body))
      expect((await w.write('send', {})).kind).toBe(kind)
      expect(w.requests).toHaveLength(1)
    })
  }

  it('tells the time of the server', async () => {
    const w = wire(async () => ({ ...(await says(200, '{"ok":true}')()), headers: { date: new Date(T0).toUTCString() } }))
    expect((await w.write('send', {})).at).toBe(T0)
  })

  it('does not repeat a write when the connection breaks', async () => {
    const w = wire(async () => { throw new Error('reset') })
    expect((await w.write('send', {})).kind).toBe('unconfirmed')
    expect(w.requests).toHaveLength(1)
  })

  it('gives up after the timeout and aborts the request', async () => {
    const w = wire(() => new Promise(() => {}))
    const writing = w.write('send', {})
    expect(w.timers[0]!.ms).toBe(WRITE_TIMEOUT_MS)
    w.timers[0]!.fn()
    expect((await writing).kind).toBe('unconfirmed')
    expect(w.requests[0]!.signal?.aborted).toBe(true)
    expect(w.requests).toHaveLength(1)
  })
})
