import { useSyncExternalStore } from 'react'
import { beforeAll, describe, expect, it, render, waitFor } from 'nitro-ui-harness'
import { View } from 'nitro-ui-renderer'
import { pair } from '../../src/core/client'
import type { Server, Turn } from '../../src/core/contract'
import { createOutbox, createWrite, type Outbox, type WriteOutcome } from '../../src/core/outbox'
import { ports } from '../../src/platform/ports'
import type { RowActions } from '../../src/ui/rows/actions'
import { Outbox as OutboxBubble } from '../../src/ui/rows/Messages'
import { color, space } from '../../src/ui/theme'
import { createScreen, Tree } from './screen'

const S = 'claude-demo'
const URL = 'http://127.0.0.1:8799'
const CODE = 'BEAST234'

const actions: RowActions = {
  copy: () => {},
  loadImage: () => Promise.reject(new Error('no image')),
  toolDetail: () => Promise.reject(new Error('no detail')),
  sendQueued: () => {},
  dequeue: () => {},
  editQueued: () => {},
  sendAgain: () => {},
  discard: () => {},
  stopTask: () => {},
  renderAsk: () => null,
}

const phone = (answer: () => Promise<WriteOutcome>) => {
  const store = new Map<string, string>()
  const sent: string[] = []
  let ids = 0
  const start = () =>
    createOutbox({
      ports: {
        now: Date.now,
        newId: () => `o${++ids}`,
        after: () => () => {},
        kv: {
          get: key => store.get(key) ?? null,
          set: (key, value) => void store.set(key, value),
          remove: key => void store.delete(key),
        },
      },
      write: (path) => {
        sent.push(path)
        return answer()
      },
      link: () => 'live',
    })
  return { start, sent }
}

function Rows({ box }: { box: Outbox }) {
  const picture = useSyncExternalStore(box.subscribe, () => JSON.stringify(box.items(S)))
  const items: ReturnType<Outbox['items']> = JSON.parse(picture)
  return (
    <View layout={{ flex: 1 }}>
      {items.map(item => <OutboxBubble key={item.id} id={item.id} data={{ from: 'outbox', item }} actions={actions} />)}
    </View>
  )
}

describe('sending in Hermes', () => {
  it('sends a double tap once and hands the message to the transcript', async () => {
    const p = phone(() => Promise.resolve({ kind: 'ok', reply: { ok: true, id: 'm-1' } }))
    const box = p.start()
    await render(<Rows box={box} />)
    await Promise.all([box.send(S, 'hello', 'now'), box.send(S, 'hello', 'now')])
    expect(p.sent).toEqual(['send'])
    await waitFor(() => expect(box.items(S)[0]?.state).toBe('sent'))
    const turn: Turn = { id: 't1', role: 'user', text: 'hello', ts: Date.now() }
    box.observe(S, { turns: [turn] })
    expect(box.items(S)).toEqual([])
  })

  it('shows a message as not confirmed after a restart and does not send it again', async () => {
    const p = phone(() => new Promise(() => {}))
    void p.start().send(S, 'hello', 'now')
    await waitFor(() => expect(p.sent).toEqual(['send']))
    const box = p.start()
    await render(<Rows box={box} />)
    expect(box.items(S)[0]?.state).toBe('unconfirmed')
    expect(p.sent).toEqual(['send'])
  })

  it('offers only Send again for a message that was not delivered, and posts it once', async () => {
    const p = phone(() => new Promise(() => {}))
    const box = p.start()
    const screen = createScreen()
    const lost = { id: 'far', session: S, text: 'Please also check the total with two discounts at once.', mode: 'now' as const, state: 'dropped' as const, at: Date.now(), error: null }
    await render(
      <Tree ref={screen.ref}>
        <View layout={{ flex: 1, padding: space.lg, paddingTop: 80 }} style={{ background: color.bg }}>
          <OutboxBubble id="o:far" data={{ from: 'outbox', item: lost }} actions={{ ...actions, sendAgain: item => void box.resend(S, item.id, item.text) }} />
        </View>
      </Tree>,
    )
    await waitFor(() => expect(screen.text()).toContain('Not delivered'))
    expect(screen.has('Discard')).toBe(false)
    await screen.tap('Send again')
    await screen.tap('Send again')
    await waitFor(() => expect(p.sent).toEqual(['send']))
  })
})

const press = (path: string) => fetch(`${URL}${path}`)
const written = async () => {
  const { posts } = await (await press('/_posts')).json() as { posts: { path: string; body: { text?: string } }[] }
  return posts.map(post => [post.path, post.body.text])
}

describe('a send that goes wrong on the way', () => {
  let server: Server

  beforeAll(async () => {
    const secrets = { read: async () => null, write: async () => {} }
    const paired = await pair({ ...ports, secrets }, URL, CODE, 'Harness')
    if ('error' in paired) throw new Error(paired.message)
    server = paired
  })

  const connected = async () => {
    await (await press('/_posts?clear=1')).text()
    const store = new Map<string, string>()
    const calls: string[] = []
    let unpaired = 0
    const write = createWrite({
      after: ports.after,
      http: request => {
        calls.push(request.url)
        return ports.http(request)
      },
    }, server)
    const start = () =>
      createOutbox({
        ports: {
          now: ports.now,
          newId: ports.newId,
          after: ports.after,
          kv: {
            get: key => store.get(key) ?? null,
            set: (key, value) => void store.set(key, value),
            remove: key => void store.delete(key),
          },
        },
        write,
        link: () => 'live',
        onUnpaired: () => { unpaired++ },
      })
    return { start, calls, unpaired: () => unpaired }
  }

  const settled = () => new Promise(resolve => setTimeout(resolve, 2000))

  it('keeps the message and posts it once when the answer is lost after the server took it', async () => {
    const p = await connected()
    const box = p.start()
    await render(<Rows box={box} />)
    await (await press('/_lost')).text()
    await box.send(S, 'the answer gets lost', 'now')
    await settled()
    expect(box.items(S).map(item => [item.text, item.state])).toEqual([['the answer gets lost', 'unconfirmed']])
    expect(p.start().items(S).map(item => [item.text, item.state])).toEqual([['the answer gets lost', 'unconfirmed']])
    expect(await written()).toEqual([['/api/send', 'the answer gets lost']])
    expect(p.calls.length).toBe(1)
  }, 30000)

  it('puts the message back in the box after a 409', async () => {
    const p = await connected()
    const box = p.start()
    await render(<Rows box={box} />)
    await (await press('/_fail?status=409')).text()
    box.setDraft(S, 'refused by the server')
    await box.send(S, 'refused by the server', 'now')
    await settled()
    expect(box.items(S).map(item => item.state)).toEqual(['failed'])
    expect(box.draft(S)).toBe('refused by the server')
    expect(p.start().draft(S)).toBe('refused by the server')
    expect(await written()).toEqual([['/api/send', 'refused by the server']])
    expect(p.calls.length).toBe(1)
  }, 30000)

  it('puts the message back in the box when the server removed this phone', async () => {
    const p = await connected()
    const box = p.start()
    await render(<Rows box={box} />)
    const removed = await ports.http({
      method: 'POST',
      url: `${URL}/api/pair/remove`,
      headers: { authorization: `Bearer ${server.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ id: server.deviceId }),
    })
    expect(removed.status).toBe(200)
    await removed.text()
    await (await press('/_posts?clear=1')).text()
    box.setDraft(S, 'sent by a removed phone')
    await box.send(S, 'sent by a removed phone', 'now')
    await settled()
    expect(box.draft(S)).toBe('sent by a removed phone')
    expect(p.start().draft(S)).toBe('sent by a removed phone')
    expect(p.unpaired()).toBe(1)
    expect(p.calls.length).toBe(1)
    expect(await written()).toEqual([])
  }, 30000)
})
