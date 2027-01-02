import { createRef } from 'react'
import { describe, expect, fn, it, render } from 'nitro-ui-harness'
import { View, type ViewRef } from 'nitro-ui-renderer'
import { ASK_GAP_MS, asksOf } from '../../src/core/ask'
import type { PendingAsk, PendingRequest } from '../../src/core/contract'
import { Ask, type AskActions } from '../../src/ui/rows/Ask'
import type { RowActions } from '../../src/ui/rows/actions'
import { createScreen, Tree } from './screen'

const S = 'claude-demo'
const AT = 1_700_000_000_000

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

const pending: PendingRequest[] = [
  { rid: 'r1', kind: 'permission', tool: 'Bash', what: 'List', input: { command: 'ls -la', description: 'List files' }, at: AT },
  { rid: 'r2', kind: 'permission', tool: 'Bash', input: { command: Array.from({ length: 2000 }, (_, i) => `echo ${i}`).join('\n') }, at: AT + 1 },
  { rid: 'q1', kind: 'question', tool: 'AskUserQuestion', at: AT + 2, questions: [{ question: 'Which colour?', options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue' }] }] },
  {
    rid: 'q2', kind: 'question', tool: 'AskUserQuestion', at: AT + 3, questions: [
      { question: 'Which parts?', multiSelect: true, options: [{ label: 'Top' }, { label: 'Base' }] },
      { question: 'Which name?', options: [] },
    ],
  },
  { rid: 'p1', kind: 'question', tool: 'ExitPlanMode', input: { plan: '# Plan\n\n1. One\n2. Two' }, at: AT + 4 },
  { rid: 'p2', kind: 'question', tool: 'ExitPlanMode', input: { plan: Array.from({ length: 40 }, (_, i) => `- Step ${i}`).join('\n') }, at: AT + 4 },
  { rid: 'load', kind: 'permission', tool: 'Bash', what: 'Print a lot', at: AT + 4 },
  { rid: 'part', kind: 'permission', tool: 'Edit', what: '/home/me/shop/index.ts', input: { changes: [{ path: '/home/me/shop/index.ts' }] }, at: AT + 4 },
  { rid: 'net', kind: 'permission', tool: 'Network', input: { host: 'registry.example.com', protocol: 'https' }, reason: 'To install the packages', at: AT + 4 },
  { rid: 'gone', kind: 'permission', tool: 'Edit', input: { changes: [{ path: '/home/me/shop/old.ts', kind: { type: 'delete' }, diff: '' }] }, at: AT + 4 },
  { rid: 'bare', kind: 'question', tool: 'ExitPlanMode', input: {}, at: AT + 4 },
  { rid: 'wait', kind: 'question', tool: 'ExitPlanMode', at: AT + 4 },
]
const cards = asksOf(
  S, pending,
  [
    { id: '1', kind: 'sudo', session: S, command: 'apt install jq', cwd: '/home/me/shop', at: AT + 5 },
    { id: '2', kind: 'secret', session: S, name: 'MAIL_PASSWORD', file: '/home/me/shop/.env', note: 'Test mailbox for the order emails', keep: true, all: false, others: [{ project: '/home/me/blog', name: 'blog' }], at: AT + 5 },
    { id: 'mac', kind: 'mac', session: S, command: 'rm -r build', cwd: '/home/me/shop', paths: ['/home/me/shop/build'], note: 'The old build', at: AT + 5 },
  ],
  [{ id: '1', kind: 'login', session: S, text: 'Log in again', at: AT + 6 }],
)

const fakes = () => {
  const answer = fn(() => Promise.resolve({ ok: true as const }))
  const asks: AskActions = { draft: () => ({ picks: [], note: '' }), setDraft: () => {}, answer, openInBrowser: () => {} }
  return { answer, asks }
}

describe('Ask', () => {
  for (const ask of cards) {
    it(`draws the card ${ask.rid} on and off and answers nothing by itself`, async () => {
      const { answer, asks } = fakes()
      const view = await render(<Ask data={{ ask, enabled: true, refusable: true }} asks={asks} actions={actions} />)
      await view.rerender(<Ask data={{ ask, enabled: false, refusable: false }} asks={asks} actions={actions} />)
      expect(answer).not.toHaveBeenCalled()
    })
  }

  it('keeps its height when the buttons turn on', async () => {
    const { answer, asks } = fakes()
    const ref = createRef<ViewRef>()
    for (const ask of cards) {
      const { unmount } = await render(
        <View layout={{ flex: 1 }}>
          <View ref={ref}><Ask data={{ ask, enabled: true, refusable: true }} asks={asks} actions={actions} /></View>
        </View>,
      )
      const before = ref.current!.getFrame().height
      await new Promise(resolve => setTimeout(resolve, ASK_GAP_MS + 100))
      expect(ref.current!.getFrame().height).toBeCloseTo(before, 0)
      await unmount()
    }
    expect(answer).not.toHaveBeenCalled()
  }, 15000)

  for (const [rid, says, allow, refuse] of [
    ['load', 'The full command is still loading', 'Allow', 'Deny'],
    ['part', 'The full change cannot be shown here', 'Allow', 'Deny'],
    ['wait', 'The full plan is still loading', 'Approve and start', 'Keep planning'],
  ] as const) {
    it(`only refuses the card ${rid}`, async () => {
      const { answer, asks } = fakes()
      const screen = createScreen()
      await render(<Tree ref={screen.ref}><Ask data={{ ask: cards.find(card => card.rid === rid)!, enabled: true, refusable: true }} asks={asks} actions={actions} /></Tree>)
      expect(screen.text()).toContain(says)
      await expect(screen.tap(allow, ASK_GAP_MS + 500)).rejects.toThrow()
      await screen.tap(refuse)
      expect(answer).toHaveBeenCalledTimes(1)
      expect(answer).toHaveBeenCalledWith(rid, 'deny', undefined, '', undefined, undefined)
    })
  }

  for (const [rid, says, allow] of [
    ['net', ['Claude wants to use the network', 'Connect to registry.example.com over https', 'To install the packages'], 'Allow'],
    ['gone', ['Claude wants to delete a file', 'Delete /home/me/shop/old.ts'], 'Allow'],
    ['s:mac', ['Claude wants to delete files on your Mac', '/home/me/shop/build', 'The old build', 'Runs in /home/me/shop'], 'Allow'],
    ['bare', ['Claude did not write a plan. It starts without one if you approve.'], 'Approve and start'],
  ] as const) {
    it(`says in words what the card ${rid} allows`, async () => {
      const { answer, asks } = fakes()
      const screen = createScreen()
      await render(<Tree ref={screen.ref}><Ask data={{ ask: cards.find(card => card.rid === rid)!, enabled: true, refusable: true }} asks={asks} actions={actions} /></Tree>)
      for (const text of says) expect(screen.text()).toContain(text)
      await screen.tap(allow)
      expect(answer).toHaveBeenCalledWith(rid, 'allow', undefined, undefined, undefined, undefined)
    })
  }

  it('draws a long plan to its last line while it waits for an answer', async () => {
    const { asks } = fakes()
    const screen = createScreen()
    await render(<Tree ref={screen.ref}><Ask data={{ ask: cards.find(card => card.rid === 'p2')!, enabled: true, refusable: true }} asks={asks} actions={actions} /></Tree>)
    expect(screen.text()).toContain('Step 39')
    expect(screen.has('Show all')).toBe(false)
  })

  it('reads the draft of the new request when the card changes in place', async () => {
    const { answer, asks } = fakes()
    const draft = fn((_: string) => ({ picks: [], note: 'typed' }))
    const card = (ask: PendingAsk) => <Ask data={{ ask, enabled: true, refusable: true }} asks={{ ...asks, draft }} actions={actions} />
    const view = await render(card(cards[0]!))
    await view.rerender(card(cards[1]!))
    expect(draft).toHaveBeenCalledWith('r1')
    expect(draft).toHaveBeenCalledWith('r2')
    expect(answer).not.toHaveBeenCalled()
  })
})
