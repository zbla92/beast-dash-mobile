import { useState } from 'react'
import { describe, expect, it, render, waitFor } from 'nitro-ui-harness'
import { View, type ListRenderers, type ViewDefinitionMap } from 'nitro-ui-renderer'
import type { Chat, ChatState, Row, RowData, Turn } from '../../src/core/contract'
import { rowsOf } from '../../src/core/rows'
import { ChatList } from '../../src/ui/ChatList'
import { useOpening } from '../../src/ui/opening'

type ViewRef = ViewDefinitionMap['View']['view']

const INSET = 90
const views = new Map<string, ViewRef>()

const hold = (key: string) => (view: ViewRef | null) => {
  if (view === null) return
  views.set(key, view)
  return () => {
    if (views.get(key) === view) views.delete(key)
  }
}

const box = (height: number) => ({ item }: { item: { key: string } }) => <View key={item.key} ref={hold(item.key)} layout={{ height }} />
const renderers = { user: box(60), para: box(120), end: box(24) } as unknown as ListRenderers<RowData>

const asked = (id: string): Turn => ({ id, role: 'user', text: id, ts: 1 })
const answer = (id: string, paras: number): Turn => ({
  id, role: 'assistant', ts: 2, answered: true,
  steps: [{ k: 'text', text: Array.from({ length: paras }, (_, index) => `Part ${index}`).join('\n\n'), end: true }],
})
const talk = (count: number, paras: number) => [
  ...Array.from({ length: count }, (_, index) => [asked(`q${index}`), answer(`a${index}`, 3)]).flat(),
  asked('mine'), answer('last', paras),
]

const stateOf = (turns: Turn[]) => ({ name: 'demo', loaded: true, savedAt: null, caughtUp: true, turns, live: null, working: false, asks: [], queued: [], outbox: [], tasks: [], background: null, since: null, link: 'live' }) as unknown as ChatState
const chatOf = (state: ChatState) => ({ state: () => state }) as unknown as Chat

const shown = { following: true, moved: (_: boolean) => {}, update: () => {} }

function Screen({ chat }: { chat: Chat }) {
  const [, setVersion] = useState(0)
  const state = chat.state()
  const [rows] = useState<Row[]>(() => rowsOf(state))
  const opening = useOpening(chat, state, rows)
  Object.assign(shown, { following: opening.following, moved: opening.moved, update: () => setVersion((version) => version + 1) })
  return (
    <View ref={hold('list')} layout={{ flex: 1 }}>
      <ChatList rows={rows} renderers={renderers} topInset={INSET} following={opening.following} onFollowingChange={opening.settled} place={opening.place} onDrag={opening.onDrag} onRest={opening.onRest} onNearTop={() => {}} />
    </View>
  )
}

const frameOf = (key: string) => views.get(key)!.getFrameInWindow()
const fromTop = (key: string) => frameOf(key).y - frameOf('list').y - INSET
const fromBottom = (key: string) => frameOf(key).y + frameOf(key).height - frameOf('list').y - frameOf('list').height

const open = async (chat: Chat) => {
  await render(<View />)
  await render(<Screen chat={chat} />)
}

describe('a chat opens', () => {
  it('at my message when the answer is longer than the screen', async () => {
    await open(chatOf(stateOf(talk(20, 40))))
    await waitFor(() => expect(fromTop('mine')).toBeCloseTo(0, 0), { timeout: 3000 })
    expect(shown.following).toBe(false)
  })

  it('at the end when the answer fits', async () => {
    await open(chatOf(stateOf(talk(20, 1))))
    await waitFor(() => {
      expect(shown.following).toBe(true)
      expect(fromBottom('end')).toBeCloseTo(0, 0)
    }, { timeout: 3000 })
  })

  it('at the end again once the end was read', async () => {
    const chat = chatOf(stateOf(talk(20, 40)))
    await open(chat)
    await waitFor(() => expect(fromTop('mine')).toBeCloseTo(0, 0), { timeout: 3000 })
    shown.moved(true)
    await waitFor(() => expect(fromBottom('end')).toBeCloseTo(0, 0), { timeout: 3000 })
    await new Promise((resolve) => setTimeout(resolve, 400))
    await open(chat)
    await waitFor(() => expect(fromBottom('end')).toBeCloseTo(0, 0), { timeout: 3000 })
    expect(shown.following).toBe(true)
  })
})
