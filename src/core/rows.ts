import type { BackgroundWork, Block, ChatState, Row, RowData, RowKind, RowOf, Run, Step, TaskKind, ToolStep, Turn, WorkTask } from './contract'
import { blocksOf, stillTyped, tilesIn } from './markdown'
import { captionOf, isVideo } from './pictures'
import SHARED_CHAT from './shared-chat.cjs'

const LIVE_SLACK = 3000

export type ToolCat = SHARED_CHAT.ToolCat
export type ToolLook = SHARED_CHAT.ToolLook<ToolStep>

export const toolLook: (t: ToolStep) => ToolLook = SHARED_CHAT.toolLook

export const durationText = (ms: number): string => {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

export function backgroundText({ agents, commands }: BackgroundWork): string {
  const running = commands > 1 ? `${commands} commands running` : commands ? 'Command running' : ''
  if (agents) return [`${agents} agent${agents === 1 ? '' : 's'} working`, running].filter(Boolean).join(' · ')
  return running || 'Waiting'
}

export const TASK_NOUNS: Record<TaskKind, string> = { agent: 'agent', shell: 'command', monitor: 'monitor', task: 'task' }

export function countText(tasks: WorkTask[]): string {
  const parts = (Object.keys(TASK_NOUNS) as TaskKind[]).flatMap(kind => {
    const count = tasks.filter(task => task.kind === kind).length
    return count ? [`${count} ${TASK_NOUNS[kind]}${count === 1 ? '' : 's'}`] : []
  })
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? ''
}

export function groupSummary(tools: ToolStep[]): string {
  const count: Partial<Record<ToolCat, number>> = {}
  const tags: string[] = []
  for (const t of tools) {
    const { cat, tag } = toolLook(t)
    count[cat] = (count[cat] ?? 0) + 1
    if (tag && !tags.includes(tag)) tags.push(tag)
  }
  const part = (cat: ToolCat, one: string, many: string) => (count[cat] ? (count[cat] === 1 ? one : many.replace('#', String(count[cat]))) : null)
  return [
    part('cmd', 'ran a command', 'ran # commands'),
    part('edit', 'edited a file', 'edited # files'),
    part('read', 'read a file', 'read # files'),
    part('search', 'searched', '# searches'),
    part('agent', 'started an agent', 'started # agents'),
    part('web', 'looked something up', '# web lookups'),
    count.other ? `used ${tags.slice(0, 2).join(', ')}${tags.length > 2 ? ` +${tags.length - 2}` : ''}` : null,
  ].filter(Boolean).join(' · ')
}

const isInline = (t: ToolStep): boolean => t.name === 'AskUserQuestion' || (t.name === 'TodoWrite' && !!t.todos)

function hashOf(data: object): string {
  const s = JSON.stringify(data, (k, v) => (k === 'turnId' ? undefined : v))
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return `${(h >>> 0).toString(36)}.${s.length.toString(36)}`
}

const row = <K extends RowKind>(key: string, kind: K, data: RowData[K]): Row => ({ key, kind, hash: hashOf(data), data }) as RowOf<K> as Row

const blockHashes = new WeakMap<Block, string>()

function blockRow(key: string, data: Block): Row {
  const hash = blockHashes.get(data) ?? hashOf(data)
  blockHashes.set(data, hash)
  return { key, kind: data.kind, hash, data } as Row
}

function stepRows(prefix: string, turnId: string, steps: Step[], fold: string, live = false): Row[] {
  const out: Row[] = []
  let text = ''
  let under: string | undefined
  let segment = 0
  let other = 0
  let run: ToolStep[] = []
  const shown = new Set<string>()
  const put = (r: Row, id: string | undefined) => out.push(id ? { ...r, under: id } : r)
  const tools = (list: ToolStep[]) => {
    const latest = live && list.at(-1) === steps.at(-1) && !list.some(t => t.stale)
    const busy = latest || list.some(t => !t.done && !t.stale)
    put(row(`${prefix}:g:${list[0]!.id}`, 'tools', { turnId, steps: list, live: busy }), list[0]!.name === 'AskUserQuestion' || (live && busy) ? undefined : fold)
  }
  const flushTools = () => {
    if (run.length) tools(run)
    run = []
  }
  const flushText = (typing = false) => {
    if (!text.trim()) return
    let at = 0
    const media = new Map<string, number>()
    const blocks = blocksOf(text, false, shown)
    if (typing && blocks.length) blocks.push(stillTyped(blocks.pop()!))
    for (const block of blocks) {
      if (block.kind !== 'image' && block.kind !== 'show') {
        put(blockRow(`${prefix}:t${segment}:${at++}`, block), under)
        continue
      }
      const name = block.kind === 'image' ? `img:${block.src}` : `show:${block.id}`
      const before = media.get(name) ?? 0
      media.set(name, before + 1)
      out.push(blockRow(`${prefix}:t${segment}:${name}${before ? `:${before}` : ''}`, block))
    }
    text = ''
    segment++
  }
  for (const step of steps) {
    if (step.k === 'tool') {
      if (step.name === 'AskUserQuestion' && !step.qs?.length) continue
      flushText()
      if (isInline(step)) {
        flushTools()
        tools([step])
      } else run.push(step)
    } else if (step.k === 'text' && !step.failed) {
      if (!step.text.trim()) continue
      flushTools()
      const next = step.fold ? fold : undefined
      if (next !== under) flushText()
      under = next
      text = text ? `${text}\n\n${step.text}` : step.text
    } else {
      flushTools()
      flushText()
      const odd = step as { k: string; text?: string; what?: string }
      if (odd.k === 'text') out.push(row(`${prefix}:fail:${other++}`, 'event', { turnId, text: odd.text ?? '', out: '', ts: null, tone: 'error' }))
      else out.push(row(`${prefix}:other:${other++}`, 'para', { kind: 'para', runs: [{ text: odd.text || odd.what || odd.k }] }))
    }
  }
  flushTools()
  flushText(live)
  return out
}

function answerRows(prefix: string, turnId: string, steps: Step[], worked: string | null, live = false): Row[] {
  const ran = steps.filter((s): s is ToolStep => s.k === 'tool' && s.name !== 'AskUserQuestion')
  const id = `s:${ran[0]?.id ?? turnId}`
  const rows = stepRows(prefix, turnId, steps, id, live)
  if (!rows.some(r => r.under)) return rows
  const label = [worked, ran.length ? (ran.length === 1 ? '1 step' : `${ran.length} steps`) : null].filter(Boolean).join(' · ')
  return [row(`${prefix}:fold`, 'fold', { turnId, id, label, open: false }), ...rows]
}

function turnRows(turn: Turn, prefix: string): Row[] {
  const ts = turn.ts ?? null
  const text = turn.text ?? ''
  if (turn.role === 'user') return [row(turn.id, 'user', { turnId: turn.id, text, ts, queued: !!turn.queued })]
  if (turn.role === 'shell') return [row(turn.id, 'event', { turnId: turn.id, text: `! ${text}`, out: turn.out ?? '', ts, tone: 'shell' })]
  if (turn.role === 'event') {
    const tone = turn.status === 'failed' || turn.status === 'killed' ? 'error' : 'plain'
    return [row(turn.id, 'event', { turnId: turn.id, text: turn.status === 'interrupted' ? 'interrupted' : SHARED_CHAT.eventText(text), out: '', ts, tone })]
  }
  if (turn.role !== 'assistant') return text ? [row(turn.id, 'para', { kind: 'para', runs: [{ text }] })] : []
  const ms = turn.dur || turn.took
  const rows = answerRows(prefix, turn.id, turn.steps ?? [], turn.answered ? (ms ? `Worked for ${durationText(ms)}` : 'Worked') : null)
  const took = turn.dur && !(turn.answered && rows[0]?.kind === 'fold') ? `worked ${durationText(turn.dur)}` : turn.stopped != null ? `you stopped it after ${durationText(turn.stopped)}` : null
  if (took) rows.push(row(`${prefix}:end`, 'event', { turnId: turn.id, text: took, out: '', ts, tone: 'plain' }))
  return rows
}

type Answering = { prefix: string; startedAt: number; turnId: string | null }

const answering = new Map<string, Answering>()
const prefixes = new Map<string, string>()
const updatesOf = new Map<string, string>()
const finished = new WeakMap<Turn, { prefix: string; under: string | undefined; rows: Row[] }>()

function prefixOf(name: string, turn: Turn): string {
  const live = answering.get(name)
  if (turn.role === 'assistant' && live && !live.turnId && (turn.ts ?? 0) >= live.startedAt - LIVE_SLACK) {
    live.turnId = turn.id
    prefixes.set(turn.id, live.prefix)
  }
  return prefixes.get(turn.id) ?? turn.id
}

export function rowsOf(state: ChatState): Row[] {
  const { live } = state
  if (live) {
    const prefix = `l:${live.id}:${live.startedAt}`
    if (answering.get(state.name)?.prefix !== prefix) answering.set(state.name, { prefix, startedAt: live.startedAt, turnId: null })
  }
  const out: Row[] = []
  let updates: { turnId: string; id: string; count: number; rows: Row[] } | null = null
  const putUpdates = () => {
    if (!updates) return
    const { turnId, id, count, rows } = updates
    out.push(row(`${id}:fold`, 'fold', { turnId, id, label: `${count} earlier ${count === 1 ? 'update' : 'updates'}`, open: false }), ...rows)
    updates = null
  }
  const idOf = (from: number) => {
    const next = state.turns.findIndex((turn, index) => index > from && !turn.replaced)
    const run = state.turns.slice(from, next < 0 ? undefined : next)
    const id = run.map(turn => updatesOf.get(turn.id)).find(known => known) ?? `u:${run[0]!.id}`
    for (const turn of run) updatesOf.set(turn.id, id)
    return id
  }
  for (const [index, turn] of state.turns.entries()) {
    if (live && turn.role === 'assistant' && (turn.ts ?? 0) >= live.startedAt - LIVE_SLACK) continue
    const prefix = live ? prefixes.get(turn.id) ?? turn.id : prefixOf(state.name, turn)
    if (turn.replaced) updates ??= { turnId: turn.id, id: idOf(index), count: 0, rows: [] }
    else putUpdates()
    const under = updates?.id
    let cached = finished.get(turn)
    if (cached?.prefix !== prefix || cached.under !== under) {
      const rows = turnRows(turn, prefix)
      cached = { prefix, under, rows: under ? rows.flatMap(r => (r.kind === 'fold' ? [] : [{ ...r, under }])) : rows }
      finished.set(turn, cached)
    }
    if (updates && turn.role === 'assistant') updates.count++
    for (const r of cached.rows) (updates?.rows ?? out).push(r)
  }
  putUpdates()
  for (const item of state.outbox) if (item.mode === 'now') out.push(row(`o:${item.id}`, 'outbox', { from: 'outbox', item }))
  if (live) out.push(...answerRows(answering.get(state.name)!.prefix, live.id, live.steps, null, true))
  for (const ask of state.asks) out.push(row(`ask:${ask.rid}`, 'ask', { ask, enabled: state.link === 'live', refusable: state.connected }))
  for (const item of state.outbox) if (item.mode === 'queue') out.push(row(`o:${item.id}`, 'outbox', { from: 'outbox', item }))
  for (const item of state.queued) out.push(row(`q:${item.id}`, 'outbox', { from: 'queued', item }))
  out.push(row('end', 'end', { working: state.working || state.remembered, since: state.since, background: state.background, tasks: state.working ? state.tasks : [], toolRunning: state.working && state.toolRunning }))
  return out
}

const openedRows = new WeakMap<Row, Row>()

function openedRow(closed: RowOf<'fold'>): Row {
  const known = openedRows.get(closed as Row) ?? row(closed.key, 'fold', { ...closed.data, open: true })
  openedRows.set(closed as Row, known)
  return known
}

export const unfolded = (rows: Row[], isOpen: (id: string) => boolean): Row[] =>
  rows.flatMap(r => {
    if (r.under) return isOpen(r.under) ? [r] : []
    return [r.kind === 'fold' && isOpen(r.data.id) ? openedRow(r) : r]
  })

export function foldedAway(shown: Row[], rows: Row[]): Row[] {
  const keys = new Set(shown.flatMap(r => (r.under || r.kind === 'tools' ? [] : [r.key])))
  return rows.filter(r => r.under && keys.has(r.key))
}

const blocksIn = (r: Row): Block[] => {
  if (r.kind === 'user') return blocksOf(r.data.text, false, new Set())
  if (r.kind === 'outbox') return blocksOf(r.data.item.text, false, new Set())
  return r.kind === 'image' || r.kind === 'quote' ? [r.data] : []
}

export function picturesOf(state: ChatState): { path: string; caption?: string }[] {
  const found = new Map<string, string | undefined>()
  for (const tile of rowsOf(state).flatMap(blocksIn).flatMap(tilesIn)) {
    if (!isVideo(tile.src) && !found.has(tile.src)) found.set(tile.src, captionOf(tile))
  }
  return [...found].map(([path, caption]) => ({ path, caption }))
}

const halted =(steps: Step[]): Step[] => steps.map(step => (step.k === 'tool' && !step.done ? { ...step, stale: true } : step))

export const removedRowsOf = (state: ChatState): Row[] =>
  rowsOf({
    ...state,
    turns: state.turns.map(turn => (turn.steps ? { ...turn, steps: halted(turn.steps) } : turn)),
    live: state.live && { ...state.live, steps: halted(state.live.steps) },
    asks: [],
    working: false,
    remembered: false,
    background: null,
    tasks: [],
    toolRunning: false,
  })

const runsText = (runs: Run[]): string => runs.map(r => r.raw ?? r.text).join('')

function blockText(b: Block): string {
  if (b.kind === 'para' || b.kind === 'heading') return runsText(b.runs)
  if (b.kind === 'list') return b.items.map(i => `${'  '.repeat(i.depth)}${i.marker} ${runsText(i.runs)}`).join('\n')
  if (b.kind === 'quote') return b.blocks.map(blockText).join('\n')
  if (b.kind === 'code') return b.text
  if (b.kind === 'table') return [b.head, ...b.rows].map(r => r.map(runsText).join('\t')).join('\n')
  if (b.kind === 'image') return tilesIn(b).map(tile => tile.src).join('\n')
  if (b.kind === 'show') return b.title
  return ''
}

export function copyTextOf(r: Row): string {
  if (r.kind === 'user') return r.data.text
  if (r.kind === 'event') return [r.data.text, r.data.out].filter(Boolean).join('\n')
  if (r.kind === 'tools') return r.data.steps.map(t => t.cmd || toolLook(t).label).join('\n')
  if (r.kind === 'outbox') return r.data.item.text
  if (r.kind === 'ask') return r.data.ask.what
  if (r.kind === 'end' || r.kind === 'fold') return ''
  return blockText(r.data)
}
