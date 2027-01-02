import { cloneElement } from 'react'
import { describe, expect, fn, it, render, waitFor } from 'nitro-ui-harness'
import type { OutboxItem, PlanSummary, Server, Session, Turn } from '../../src/core/contract'
import { ChatMenu } from '../../src/ui/ChatMenu'
import { TitleCapsule } from '../../src/ui/kit'
import { LongChatNotice } from '../../src/ui/LongChat'
import { createScreen, Tree } from './screen'

const server = { url: 'http://demo', token: '', name: 'Demo' } as Server

const session = (state: 'idle' | 'working') => ({ name: 'claude-demo', claude: { state, cwd: '/dev/shop', account: 'company', effort: 'low', mode: 'chat', model: 'claude-opus-5-6', ctx: { used: 124_000, window: 200_000, compactAt: 167_000 } } }) as Session

const turn: Turn = {
  id: 'a1', role: 'assistant', ts: 1000, answered: true,
  steps: [
    { k: 'text', text: '## Looking\n\nI read the **checkout** first.\n\n- the cart\n- the address\n\n> a note from the code\n\n| file | lines |\n|---|---|\n| Cart.tsx | 40 |' },
    { k: 'tool', id: 't1', name: 'Read', what: 'Read Cart.tsx', done: true },
    { k: 'text', text: '## Done\n\nThe total is right now.\n\n- one test added', end: true },
  ],
}

const menu = (state: 'idle' | 'working', write = fn(() => Promise.resolve({ kind: 'ok' as const, reply: { ok: true } })), codex = false, outbox: OutboxItem[] = [], onHere: (name: string) => void = () => {}, chatNew = fn(async () => ({ ok: true, data: { ok: true, name: 'claude-new' } }))) => (
  <ChatMenu server={server} session={session(state)} turns={[turn]} link="live" write={write} copy={() => {}} report={async () => {}} demo codex={codex} api={() => ({ codexModels: () => Promise.reject(new Error('no models')), chatNew: chatNew as never, claudeHandled: () => Promise.reject(new Error('no writes')), claudeUnread: () => Promise.reject(new Error('no writes')) })} ports={{ newId: () => 'id-1', now: Date.now }} working={state === 'working'} outbox={outbox} queued={[]} onClose={() => {}} onKilled={() => {}} onHere={onHere} onReask={() => {}} />
)

describe('context', () => {
  it('shows the meter in the title only when the chat reports its context', async () => {
    const screen = createScreen()
    const view = await render(<Tree ref={screen.ref}><TitleCapsule title="Checkout" project={null} runs="Opus 5.6 · high" ctx={{ used: 124_000, window: 200_000 }} link="live" savedAt={null} onPress={() => {}} /></Tree>)
    expect(screen.text()).toContain('124k')
    expect(screen.has('Menu, Checkout, Opus 5.6 · high, context 62%')).toBe(true)
    await view.rerender(<Tree ref={screen.ref}><TitleCapsule title="Checkout" project={null} runs="Opus 5.6 · high" link="live" savedAt={null} onPress={() => {}} /></Tree>)
    expect(screen.text()).not.toContain('124k')
  })

  it('asks before it clears and sends /clear once', async () => {
    const screen = createScreen()
    const write = fn(() => Promise.resolve({ kind: 'ok' as const, reply: { ok: true } }))
    await render(<Tree ref={screen.ref}>{menu('idle', write)}</Tree>)
    expect(screen.text()).toContain('Context · 124k of 200k · 62%')
    await screen.tap('Clear')
    expect(write).not.toHaveBeenCalled()
    await screen.tap('Clear context')
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    expect(write).toHaveBeenCalledWith('send', { session: 'claude-demo', text: '/clear', msgId: 'id-1' })
  })

  it('keeps Compact and Clear off while a reply is being written and says why', async () => {
    const screen = createScreen()
    await render(<Tree ref={screen.ref}>{menu('working')}</Tree>)
    expect(screen.text()).toContain('Wait until Claude is idle')
    await expect(screen.tap('Compact', 500)).rejects.toThrow()
  })

  it('keeps Compact and Clear off while a message is on its way and says why', async () => {
    const screen = createScreen()
    await render(<Tree ref={screen.ref}>{menu('idle', undefined, false, [{ id: '1', session: 'claude-demo', text: 'Go on', mode: 'now', state: 'unconfirmed', at: 1000, error: 'Not confirmed' }])}</Tree>)
    expect(screen.text()).toContain('Wait until your last message has gone out')
    await expect(screen.tap('Compact', 500)).rejects.toThrow()
    await expect(screen.tap('Clear', 500)).rejects.toThrow()
  })

  it('makes a plan from a chat without one, and opens the plan of a chat that has one', async () => {
    const screen = createScreen()
    const onMakePlan = fn(() => {})
    const onPlan = fn(() => {})
    const view = await render(<Tree ref={screen.ref}>{cloneElement(menu('idle'), { onMakePlan })}</Tree>)
    await screen.tap('Make a plan')
    await screen.tap('Make the plan')
    expect(onMakePlan).toHaveBeenCalledWith('')
    await view.rerender(<Tree ref={screen.ref}>{cloneElement(menu('idle'), { onMakePlan, onPlan, plan: { done: 2, total: 5 } as PlanSummary, key: 'own' })}</Tree>)
    expect(screen.text()).not.toContain('Make a plan')
    await screen.tap('Plan, 2/5')
    expect(onPlan).toHaveBeenCalledTimes(1)
  })

  it('opens the same kind of chat at once for New chat here and closes the idle one', async () => {
    const screen = createScreen()
    const write = fn(() => Promise.resolve({ kind: 'ok' as const, reply: { ok: true } }))
    const onHere = fn((_: string) => {})
    const chatNew = fn(async () => ({ ok: true, data: { ok: true, name: 'claude-new' } }))
    await render(<Tree ref={screen.ref}>{menu('idle', write, false, [], onHere, chatNew)}</Tree>)
    await screen.tap('New chat here')
    await waitFor(() => expect(onHere).toHaveBeenCalledWith('claude-new'))
    expect(chatNew).toHaveBeenCalledWith({ empty: true, cwd: '/dev/shop', account: 'company', model: 'opus', effort: 'low' })
    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith('stop', { session: 'claude-demo' })
  })

  it('asks before New chat here closes a chat that is working, and Cancel changes nothing', async () => {
    const screen = createScreen()
    const write = fn(() => Promise.resolve({ kind: 'ok' as const, reply: { ok: true } }))
    const onHere = fn(() => {})
    await render(<Tree ref={screen.ref}>{menu('working', write, false, [], onHere)}</Tree>)
    await screen.tap('New chat here')
    await waitFor(() => expect(screen.text()).toContain('It is not finished: it is working.'))
    await screen.tap('Cancel')
    await waitFor(() => expect(screen.has('New chat here')).toBe(true))
    expect(write).not.toHaveBeenCalled()
    await screen.tap('New chat here')
    await screen.tap('Close and start new')
    await waitFor(() => expect(onHere).toHaveBeenCalledTimes(1))
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('keeps the chat and says why when New chat here cannot open another', async () => {
    const screen = createScreen()
    const write = fn(() => Promise.resolve({ kind: 'ok' as const, reply: { ok: true } }))
    const onHere = fn(() => {})
    await render(<Tree ref={screen.ref}>{menu('idle', write, false, [], onHere, fn(async () => ({ ok: false, failure: 'refused', status: 400, error: 'Not now' })) as never)}</Tree>)
    await screen.tap('New chat here')
    await waitFor(() => expect(screen.text()).toContain('Not now'))
    expect(onHere).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })

  it('offers no Compact for a Codex chat', async () => {
    const screen = createScreen()
    await render(<Tree ref={screen.ref}>{menu('idle', undefined, true)}</Tree>)
    expect(screen.has('Compact')).toBe(false)
    expect(screen.has('Clear')).toBe(true)
  })

  it('asks for the last answer again, shorter, once', async () => {
    const screen = createScreen()
    const onReask = fn((_: string) => {})
    await render(<Tree ref={screen.ref}>{cloneElement(menu('idle'), { onReask })}</Tree>)
    await screen.tap('Shorter answer')
    await screen.tap('Shorter answer')
    expect(onReask).toHaveBeenCalledTimes(1)
    expect(onReask.mock.calls[0]![0]).toContain('About your last reply')
  })

  it('sends a long chat on with a clean context once, and dismisses the row after that', async () => {
    const screen = createScreen()
    const send = fn(async () => ({ state: 'sent' }) as OutboxItem)
    const longDismiss = fn(async () => ({ ok: true, data: { ok: true } }))
    await render(<Tree ref={screen.ref}><LongChatNotice api={{ longDismiss } as never} outbox={{ send, items: () => [] } as never} session="claude-demo" card={{ title: 'This chat is long', text: 'Compacted 4 times, so early details are lost.' }} link={() => 'live'} /></Tree>)
    expect(screen.text()).toContain('Compacted 4 times')
    await screen.tap('Continue fresh')
    await waitFor(() => expect(longDismiss).toHaveBeenCalledTimes(1))
    await screen.tap('Continue fresh')
    expect(send).toHaveBeenCalledTimes(1)
  })
})
