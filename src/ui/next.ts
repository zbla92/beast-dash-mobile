import type { ChatState, ClaudeInfo, ClaudeState, Project, Session } from '../core/contract'
import { stateColor } from './rows/tokens'

const fallbackKeys: Record<ClaudeState, string> = {
  working: 'working',
  background: 'waiting',
  permission: 'permission',
  'needs-you': 'done',
  error: 'error',
  limit: 'limit',
  idle: 'idle',
  ended: 'ended',
  unknown: 'unknown',
}

const counted = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

const statusKey = ({ state, status, ask }: ClaudeInfo) =>
  status?.key ?? (state === 'permission' && ask?.kind === 'question' ? 'question' : fallbackKeys[state]) ?? 'unknown'

export function stateOf(claude: ClaudeInfo): { word: string; tint: string } {
  const { status } = claude
  const looks: Record<string, [string, string]> = {
    permission: ['Allow', stateColor.permission],
    question: ['Answer', stateColor.needsYou],
    limit: ['Limit', stateColor.limit],
    error: ['Failed', stateColor.error],
    working: ['Working', stateColor.working],
    agents: [counted(status?.agents ?? 1, 'agent'), stateColor.background],
    command: [(status?.commands ?? 1) > 1 ? `${status?.commands} commands` : 'Command', stateColor.background],
    waiting: [status?.queued ? 'Queued' : 'Waiting', stateColor.wait],
    stopped: ['Stopped', stateColor.stopped],
    done: ['Done', stateColor.done],
    idle: ['Idle', stateColor.idle],
    ended: ['Ended', stateColor.idle],
  }
  const [word, tint] = looks[statusKey(claude)] ?? ['—', stateColor.idle]
  return { word, tint }
}

export function unfinished(claude: ClaudeInfo | null | undefined, { working, outbox, queued }: Pick<ChatState, 'working' | 'outbox' | 'queued'>): string | null {
  if (!claude) return 'its state is not known'
  const { status } = claude
  const reasons: Record<string, string> = {
    permission: 'it waits for your permission',
    question: 'it waits for your answer',
    limit: 'it waits for a usage limit',
    working: 'it is working',
    agents: `${counted(status?.agents ?? 1, 'agent')} working`,
    command: `${counted(status?.commands ?? 1, 'command')} running`,
    waiting: status?.queued ? 'a message is queued' : 'it is waiting',
  }
  const key = statusKey(claude)
  if (!['done', 'idle', 'stopped', 'error', 'ended'].includes(key)) return reasons[key] ?? 'its state is not known'
  if (working) return 'it is working'
  if (outbox.length || queued.length) return 'a message has not gone out yet'
  return status?.servers ? 'a server it started is running' : null
}

export function listOrder(sessions: Session[], projects: Project[]): Session[] {
  const orgs = new Map<string, Map<string, Session[]>>()
  for (const session of sessions) {
    if (!session.claude) continue
    const project = projects.find((p) => p.id === session.project)
    const org = project?.org ?? ''
    const groups = orgs.get(org) ?? new Map<string, Session[]>()
    const key = project?.id ?? session.name
    groups.set(key, [...(groups.get(key) ?? []), session])
    orgs.set(org, groups)
  }
  return [...orgs]
    .sort(([a], [b]) => (a && b ? a.localeCompare(b) : a ? -1 : b ? 1 : 0))
    .flatMap(([, groups]) => [...groups.values()].flat())
}

export function needOf(claude: ClaudeInfo): { word: string; tint: string } | null {
  const state = stateOf(claude)
  if (state.tint === stateColor.permission || state.tint === stateColor.needsYou) return state
  return claude.status?.needs ? { word: 'Needs you', tint: stateColor.permission } : null
}

export const needsYou = (claude: ClaudeInfo) => needOf(claude) !== null

export const isWorking = (session: Session) => {
  const { tint } = stateOf(session.claude!)
  return tint === stateColor.working || tint === stateColor.background
}

export function nextWaiting(sessions: Session[], projects: Project[], except?: string): { count: number; name: string | null } {
  const ordered = listOrder(sessions, projects)
  const from = ordered.findIndex((session) => session.name === except) + 1
  const waiting = [...ordered.slice(from), ...ordered.slice(0, from)].filter((session) => session.name !== except && needsYou(session.claude!))
  return { count: waiting.length, name: waiting[0]?.name ?? null }
}
