import { BDChrome } from 'app-bdchrome'
import { Platform } from 'nitro-ui-core'
import type { FontWeight } from 'nitro-ui-renderer'
import type { Project } from '../../core/contract'

const android = Platform.OS === 'android'

export const color = {
  bg: '#09090a',
  bg2: '#0f0f10',
  surface: '#141415',
  surface2: '#181819',
  surface3: '#202021',
  code: '#0f0f10',
  panel: 'rgba(255,255,255,0.06)',
  panel2: 'rgba(255,255,255,0.1)',
  fill: 'rgba(255,255,255,0.05)',
  line: 'rgba(255,255,255,0.065)',
  line2: 'rgba(255,255,255,0.11)',
  edge: 'rgba(255,255,255,0.085)',
  text: '#f2f3f5',
  muted: '#bdc0c7',
  dim: '#979ba4',
  off: '#6b6f78',
  accent: '#4f9dff',
  accent2: '#86bbff',
  accentSoft: 'rgba(79,157,255,0.14)',
  accentEdge: 'rgba(79,157,255,0.55)',
  primary: '#f2f3f5',
  onPrimary: '#0e0e0f',
  green: '#40c977',
  amber: '#f5b342',
  found: 'rgba(230,190,80,0.32)',
  foundOn: 'rgba(240,150,40,0.78)',
  foundRow: 'rgba(245,179,66,0.08)',
  onAmber: '#1d1406',
  orange: '#ff9152',
  onOrange: '#1d1006',
  red: '#fa5f5a',
  redSoft: 'rgba(250,95,90,0.16)',
  redEdge: 'rgba(250,95,90,0.5)',
  cyan: '#56b6f2',
  indigo: '#8f9dff',
  purple: '#ad7bf9',
  claude: '#d97757',
  inlineCode: '#cdbdf8',
  user: '#202021',
  userEdge: 'rgba(255,255,255,0.07)',
  userPending: '#19191a',
  demoFill: '#2a2212',
  demoEdge: 'rgba(245,179,66,0.45)',
  diffRemoved: '#2a1416',
  diffAdded: '#12261a',
  glow: '#161617',
  ripple: 'rgba(255,255,255,0.12)',
  rippleOnPrimary: 'rgba(14,14,15,0.16)',
  stIdle: '#858993',
  stWait: '#aab0bd',
  stStop: '#a4a8b3',
  org0: '#9aa2b2',
  org1: '#6ea4ff',
  org2: '#a98bff',
  org3: '#ffb066',
  org4: '#55dba0',
  org5: '#ff86b0',
  org6: '#f0c755',
}

const accountTints: Record<string, string> = { personal: color.green, company: color.accent }

export const accountTint = (account: string): string => accountTints[account] ?? color.purple

export const stateColor = {
  needsYou: color.amber,
  permission: color.orange,
  error: color.red,
  limit: color.purple,
  working: color.cyan,
  background: color.indigo,
  idle: color.stIdle,
  wait: color.stWait,
  done: color.green,
  stopped: color.stStop,
}

export const radius = { md: 10, lg: 14, pill: 999, tag: 6, field: 12, input: 16, bubble: 18, card: 20, composer: android ? 28 : 26, sheet: 28 }

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 }

export const weight = (value: FontWeight): FontWeight => (android && BDChrome.osVersion() < 28 ? 'regular' : value)

const scale = android ? 1 : Math.min(BDChrome.fontScale(), 1.35)

const text = (fontSize: number, lineHeight: number, value: FontWeight = 'regular') => ({ fontSize: fontSize * scale, lineHeight: lineHeight * scale, fontWeight: weight(value) })

export const type = {
  display: text(34, 40, 'bold'),
  title: text(24, 29, 'bold'),
  headline: text(20, 25, 'bold'),
  rowTitle: text(17, 22, 'semibold'),
  field: text(17, 22),
  body: text(16, 24),
  capsule: text(15, 19, 'semibold'),
  capsuleSub: text(11.5, 15),
  callout: text(14, 20),
  sub: text(13, 18),
  caption: text(12, 16, 'semibold'),
  mono: text(13, 20),
  monoIn: text(14, 20),
  monoSm: text(12, 16),
  monoXs: text(11, 14),
}

export const motion = { pressFill: 0.08, pressScale: 0.96, appear: 0.2, appearScale: 0.9, spring: 0.35, damping: 0.8 }

export const textScale = (): number => (android ? BDChrome.fontScale() : 1)

export const line = (fontSize: number): number => Math.round(fontSize * 1.55)

export const TOUCH = android ? 48 : 44

export const MONO_ADVANCE = 0.62

const orgColors = [color.org1, color.org2, color.org3, color.org4, color.org5, color.org6]

export function orgColor(name: string | null | undefined): string {
  if (!name) return color.org0
  const hash = [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0)
  return orgColors[hash % orgColors.length]!
}

export function techGlyph(project: Pick<Project, 'name' | 'framework' | 'primary' | 'stack'> | null | undefined): string {
  if (!project) return '$'
  const { framework, primary, stack } = project
  if (framework === 'expo' || framework === 'react-native') return 'RN'
  if (framework === 'ios' || stack === 'swift') return 'iOS'
  if (framework === 'next') return 'N'
  if (framework === 'nuxt') return 'Nu'
  if (framework === 'angular') return 'A'
  if (framework === 'vite' || primary === 'frontend') return 'R'
  if (framework === 'flask' || framework === 'django' || framework === 'fastapi' || stack === 'python') return 'Py'
  if (framework === 'nest' || framework === 'fastify' || framework === 'express' || primary === 'backend' || primary === 'node') return 'JS'
  if (primary === 'infra' || stack === 'docker') return 'Ops'
  if (primary === 'lib') return 'Lib'
  if (primary === 'monorepo') return 'Mo'
  return project.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '?'
}
