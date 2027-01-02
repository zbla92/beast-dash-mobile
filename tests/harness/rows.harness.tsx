import { createRef, type ReactNode } from 'react'
import type { RichTextRun } from 'app-bdtext'
import { describe, expect, it, render, waitFor } from 'nitro-ui-harness'
import { processColor, Text, View, type ViewRef } from 'nitro-ui-renderer'
import { ImageFactory, type Image } from 'nitro-ui-renderer/hybrids'
import type { EventRow, Link, Run, Session } from '../../src/core/contract'
import { blocksOf } from '../../src/core/markdown'
import { createPulls } from '../../src/core/pulls'
import { createImages } from '../../src/core/siteIcons'
import { PullsContext } from '../../src/ui/pulls'
import { chatData, ChatRow } from '../../src/ui/Chats'
import { Ring } from '../../src/ui/Meter'
import { Tag } from '../../src/ui/kit'
import type { RowActions } from '../../src/ui/rows/actions'
import { BlockView } from '../../src/ui/rows/Blocks'
import { SiteIconsContext, useLinkIcons } from '../../src/ui/rows/linkIcons'
import { Event, User } from '../../src/ui/rows/Turns'
import { Rich } from '../../src/ui/rows/parts'
import { type } from '../../src/ui/rows/tokens'
import { color } from '../../src/ui/theme'
import { createScreen, Tree } from './screen'

const COLUMN = 340
const SHARE = 0.84
const INDENT = 16
const MARKER = 22
const QUOTE_GAP = 12
const BAR = 2
const GRID_GAP = 6
const LONG = 'Fix the form on the page with the prices, then read the last three reports and write what changed in each of them'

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

const sizeOf = async (children: ReactNode, layout: object = {}) => {
  const ref = createRef<ViewRef>()
  const { unmount } = await render(
    <View layout={{ width: COLUMN, alignSelf: 'flex-start', alignItems: 'flex-start' }}>
      <View ref={ref} layout={layout}>{children}</View>
    </View>,
  )
  const { width, height } = ref.current!.getFrame()
  await unmount()
  return { width, height }
}

const blocks = (text: string) => blocksOf(text).map((b, i) => <BlockView key={i} id={`${i}`} block={b} actions={actions} />)
const runsOf = (text: string): Run[] => [{ text }]
const words = (text: string, layout?: object) => sizeOf(<Rich runs={runsOf(text)} />, layout)
const inMessage = (text: string) => sizeOf(blocks(text), { maxWidth: COLUMN * SHARE })
const inAnswer = (text: string) => sizeOf(blocks(text), { width: COLUMN })
const message = (text: string) => sizeOf(<User id="u" data={{ turnId: 't', text, ts: null, queued: false }} actions={actions} />, { width: COLUMN })

const items: Record<string, { text: string; before: number }> = {
  'a numbered item': { text: '1. Fix the form', before: MARKER },
  'a bullet': { text: '- Fix the form', before: MARKER },
  'a checkbox': { text: '- [ ] Fix the form', before: MARKER },
  'a quote': { text: '> Fix the form', before: BAR + QUOTE_GAP },
}

describe('a user message', () => {
  for (const [name, { text, before }] of Object.entries(items)) {
    it(`${name} is as wide as its text, on one line`, async () => {
      const plain = await words('Fix the form')
      const block = await inMessage(text)
      expect(Math.abs(block.width - before - plain.width)).toBeLessThan(4)
      expect(Math.abs(block.height - plain.height)).toBeLessThan(2)
      expect(Math.abs((await message(text)).height - (await message('Fix the form')).height)).toBeLessThan(2)
    })

    it(`${name} that is long wraps at the widest message`, async () => {
      const long = text.replace('Fix the form', LONG)
      const room = COLUMN * SHARE - before
      const block = await inMessage(long)
      expect(block.width).toBeLessThan(COLUMN * SHARE + 1)
      expect(Math.abs(block.height - (await words(LONG, { width: room })).height)).toBeLessThan(2)
    })
  }

  it('a nested item keeps its indent and one line each', async () => {
    const plain = await words('Fix the form')
    const block = await inMessage('1. One\n   - Fix the form')
    expect(Math.abs(block.width - INDENT - MARKER - plain.width)).toBeLessThan(4)
    expect(Math.abs(block.height - plain.height * 2)).toBeLessThan(2)
  })

  it('code is as wide as its longest line', async () => {
    const line = 'const total = 12'
    const block = await inMessage(`\`\`\`\n${line}\n\`\`\``)
    expect(block.width).toBeGreaterThan(line.length * 6)
  })

  it('a table is as wide as its columns', async () => {
    const block = await inMessage('| Name | Price |\n| --- | --- |\n| Tea | 12 |')
    expect(block.width).toBeGreaterThan(110)
  })

  it('a code line and a short table cell stay on one line at every text size', async () => {
    expect((await inAnswer('```\nconst total = 12 + 30 + 58\n```')).height).toBe((await inAnswer('```\na\n```')).height)
    expect((await inAnswer('| Name | Price |\n| --- | --- |\n| Peppermint | `12.50` |')).height).toBe((await inAnswer('| N | P |\n| --- | --- |\n| T | `1` |')).height)
    expect((await inAnswer('| Site | Price |\n| --- | --- |\n| https://example.com | 12 |')).height).toBe((await inAnswer('| N | P |\n| --- | --- |\n| T | 1 |')).height)
  })

  it('a picture has room', async () => {
    const block = await message('![a.png](/tmp/a.png)')
    const room = COLUMN * SHARE - 30
    expect(Math.abs(block.height - 22 - (room * 9) / 16)).toBeLessThan(2)
  })
})

describe('a link in a message that is already on screen', () => {
  it('gets the icon of its site when that arrives', async () => {
    const image = ImageFactory.createBlankImage(64, 64, false, { r: 0, g: 1, b: 0 })
    let arrive = () => {}
    const sites = createImages<Image>(() => new Promise((resolve) => { arrive = () => resolve(image) }))
    const link: Run[] = [{ text: 'npm', link: 'https://npmjs.com', host: 'npmjs.com', icon: 'site' }]
    let shown: RichTextRun[] = []
    function Seen() {
      shown = useLinkIcons(link)
      return null
    }
    const { unmount } = await render(<SiteIconsContext.Provider value={sites}><Seen /></SiteIconsContext.Provider>)
    await waitFor(() => expect(shown[0]?.icon?.image).toBeDefined())
    expect(shown[0]?.icon?.color).toBeDefined()
    arrive()
    await waitFor(() => expect(shown[0]?.icon?.color).toBeUndefined())
    expect(shown[0]?.icon?.image).toBeDefined()
    await unmount()
  })
})

describe('a link to a pull request that is already on screen', () => {
  it('asks for its card before the menu opens and keeps the link colour, and one still being written asks nothing', async () => {
    let arrive = () => {}
    const asked: number[] = []
    const pulls = createPulls(() => ({
      pull: (repo, number) => {
        asked.push(number)
        return new Promise((resolve) => { arrive = () => resolve({ ok: true, status: 200, data: { repo, number, title: 'Add a card', author: 'ann', state: 'merged' } }) })
      },
    }))
    const link: Run[] = [
      { text: 'b#3', link: 'https://github.com/a/b/pull/3', pull: 'a/b#3', icon: 'github' },
      { text: 'b#4', link: 'https://github.com/a/b/pull/4', pull: 'a/b#4', icon: 'github', typing: true },
    ]
    let shown: RichTextRun[] = []
    function Seen() {
      shown = useLinkIcons(link)
      return null
    }
    const { unmount } = await render(<PullsContext.Provider value={pulls}><Seen /></PullsContext.Provider>)
    await waitFor(() => expect(shown[0]?.icon?.image).toBeDefined())
    await waitFor(() => expect(asked).toEqual([3]))
    arrive()
    await waitFor(() => expect(pulls.get('a/b#3')?.state).toBe('merged'))
    expect(shown[0]?.icon?.color).toBe(processColor(color.accent2) as number)
    await unmount()
  })
})

describe('an answer', () => {
  it('a picture keeps its shape in the width that is left', async () => {
    const block = await inAnswer('![a.png](/tmp/a.png)')
    expect(Math.abs(block.height - (COLUMN * 9) / 16)).toBeLessThan(2)
  })

  it('a picture that arrives late takes its shape', async () => {
    const bytes = ImageFactory.createBlankImage(600, 300, false, { r: 0, g: 1, b: 0 }).toEncodedImageData('png', 100).buffer
    const loadImage = () => new Promise<ArrayBuffer>((resolve) => setTimeout(() => resolve(bytes), 1500))
    const ref = createRef<ViewRef>()
    const [block] = blocksOf('![late.png](/tmp/late.png)')
    const { unmount } = await render(
      <View layout={{ width: COLUMN, alignSelf: 'flex-start', alignItems: 'flex-start' }}>
        <View ref={ref} layout={{ width: COLUMN }}><BlockView id="late" block={block!} actions={{ ...actions, loadImage }} /></View>
      </View>,
    )
    expect(Math.abs(ref.current!.getFrame().height - (COLUMN * 9) / 16)).toBeLessThan(2)
    await waitFor(() => expect(Math.abs(ref.current!.getFrame().height - COLUMN / 2)).toBeLessThan(2), { timeout: 8000 })
    await unmount()
  })

  for (const [count, rows] of [[2, 1], [3, 2], [4, 2], [12, 5]] as const) {
    it(`${count} pictures in a row make a grid`, async () => {
      const text = Array.from({ length: count }, (_, i) => `![a](/tmp/grid-${count}-${i}.png)`).join('\n')
      const cell = Math.round((Math.floor((COLUMN - GRID_GAP) / 2) * 3) / 4)
      const block = await inAnswer(text)
      expect(Math.abs(block.height - (rows * cell + (rows - 1) * GRID_GAP))).toBeLessThan(2)
    })
  }

  for (const [name, { text, before }] of Object.entries(items)) {
    it(`${name} takes the width that is left`, async () => {
      const block = await inAnswer(text.replace('Fix the form', LONG))
      expect(Math.abs(block.height - (await words(LONG, { width: COLUMN - before })).height)).toBeLessThan(2)
      expect(Math.abs((await inAnswer(text)).height - (await words('Fix the form')).height)).toBeLessThan(2)
    })
  }
})

describe('a finished turn', () => {
  it('shows the whole time next to words of any width', async () => {
    const ts = new Date(2026, 11, 30, 15, 22).getTime()
    const time = new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const screen = createScreen()
    await render(
      <Tree ref={screen.ref}>
        <View layout={{ width: COLUMN, alignItems: 'flex-start' }}>
          <Text {...type.sub} numberOfLines={1} iosRenderer="core-text">{time}</Text>
          <View layout={{ alignSelf: 'stretch', paddingHorizontal: 16 }}>
            {['worked 4s', 'worked 11s', 'worked 1m 2s', 'worked 12m 7s', 'you stopped', 'tests · done'].map((text) => (
              <Event key={text} id={text} data={{ text, ts } as EventRow} actions={actions} />
            ))}
          </View>
        </View>
      </Tree>,
    )
    const [alone, ...times] = screen.labels().map((label) => label.getFrame().width)
    expect(times).toHaveLength(6)
    for (const width of times) expect(width).toBeGreaterThan(alone! - 0.01)
  })
})

describe('a chat row', () => {
  const states: [string, Link][] = [['idle', 'live'], ['working', 'live'], ['permission', 'live'], ['question', 'live'], ['error', 'live'], ['limit', 'live'], ['permission', 'offline']]
  const rows = states.map(([key, link], i) =>
    chatData({ name: `claude-${i}`, claude: { state: 'idle', status: { key }, lastPrompt: 'Run the tests' } } as unknown as Session, [], {
      link,
      plans: null,
      savedAt: null,
      now: 0,
      open: () => {},
      glance: () => {},
      first: i === 0,
      last: i === states.length - 1,
    }),
  )

  it('has the same flat fill in every state, and a loud one keeps its tag without a left bar', async () => {
    const screen = createScreen()
    await render(
      <Tree ref={screen.ref}>
        <View layout={{ width: COLUMN }}>
          {rows.map((row, i) => <ChatRow key={i} {...row} />)}
        </View>
      </Tree>,
    )
    const views = screen.props(View)
    expect(views.filter((props) => props.layout?.minHeight === 64).map((props) => props.style.background)).toEqual(rows.map(() => color.surface))
    expect(views.filter((props) => props.layout?.width === 3)).toHaveLength(0)
    expect(screen.props(Tag).map((props) => props.word).sort()).toEqual(['Allow', 'Allow', 'Answer', 'Failed'])
  })

  it('has the ring of its plan, and only then', async () => {
    const screen = createScreen()
    const plans = [0, 25, 62, 100].map((planPct) => ({ ...rows[0]!, title: `${planPct}%`, planPct, planTint: planPct === 62 ? color.amber : planPct === 100 ? color.green : color.accent }))
    await render(
      <Tree ref={screen.ref}>
        <View layout={{ width: COLUMN }}>
          {[rows[0]!, ...plans].map((row, i) => <ChatRow key={i} {...row} />)}
        </View>
      </Tree>,
    )
    expect(screen.props(Ring).map((props) => props.pct)).toEqual([0, 25, 62, 100])  })
})
