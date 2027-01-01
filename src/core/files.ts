import type { Api } from './api'
import type { DashState, Server, TreeEntry } from './contract'
import { isPicture, isVideo } from './pictures'
import SHARED_CHAT from './shared-chat.cjs'

export type FileTarget = { path: string; line?: number }

export type FileView =
  | { state: 'text'; name: string; size: number; text: string; truncated: boolean; markdown: boolean; html: boolean }
  | { state: 'media'; name: string; size: number }
  | { state: 'unsupported'; name: string; size: number }
  | { state: 'refused' | 'lost'; message: string }

export type Line = { number: number | null; text: string; hit: boolean }

type Roots = Pick<DashState, 'host' | 'projects'> | null

const PDF = /\.pdf$/i
const MARKDOWN = /\.(md|markdown)$/i
const HTML = /\.html?$/i
const SEGMENT = /.{1,1000}/gsu
const CHUNK_LINES = 30
const CHUNK_CHARS = 4000
const LEAD_LINES = 3

const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'"
const PAGE_STYLE = `html{display:flex!important;flex-direction:column!important;height:100%!important;overflow:hidden!important;-webkit-text-size-adjust:100%}
body{flex:1 1 0!important;height:auto!important;min-height:0!important;box-sizing:border-box!important;overflow:auto!important}`
const PAGE_SCRIPT = `for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) Object.defineProperty(window, name, { value: undefined })
addEventListener('DOMContentLoaded', () => {
  const style = getComputedStyle(document.body)
  for (const name of ['alignItems', 'alignContent', 'justifyContent']) if (style[name] === 'center') document.body.style[name] = 'safe center'
})
addEventListener('click', (event) => {
  const link = event.target.closest?.('a[href^="#"]')
  if (!link || event.defaultPrevented) return
  event.preventDefault()
  const id = decodeURIComponent(link.getAttribute('href').slice(1))
  if (id) document.getElementById(id)?.scrollIntoView()
  else document.body.scrollTo(0, 0)
})`
const PAGE_HEAD = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank"><style>${PAGE_STYLE}</style><script>${PAGE_SCRIPT}</script>\n`

const rootsOf = (state: Roots): string[] => {
  const home = state?.host?.home
  const dev = state?.host?.devRoot
  if (!home || !dev) return []
  return [`${home}/Downloads`, `${dev}/.pasted`, ...(state.projects ?? []).flatMap(p => [p.path, ...(p.worktreePaths ?? [])])]
}

export const rootsKey = (state: Roots): string => [state?.host?.home, ...rootsOf(state)].join('\n')

const isLoosePicture = (path: string, state: Roots): boolean =>
  (isPicture(path) || SHARED_CHAT.isVideo(path)) &&
  [state?.host?.devRoot, state?.host?.devRootReal].some(dev => !!dev && path.startsWith(`${dev}/`) && !path.slice(dev.length).includes('/.'))

export function filePath(raw: string, state: Roots): FileTarget | null {
  const [, written, line] = /^([\s\S]*?)(?::(\d+)(?::\d+)?)?$/.exec(raw)!
  const path = written!.startsWith('~/') ? `${state?.host?.home}${written!.slice(1)}` : written!
  if (!/[^/]\.[A-Za-z0-9]{1,8}$/.test(path) || /(^|\/)\.\.(\/|$)|[\r\n\u2028\u2029]|\p{Surrogate}/u.test(path)) return null
  if (!rootsOf(state).some(root => path.startsWith(`${root}/`)) && !isLoosePicture(path, state)) return null
  return line ? { path, line: Number(line) } : { path }
}

export const fileLink = (server: Pick<Server, 'url'>, { path, line }: FileTarget): string =>
  server.url.replace(/\/+$/, '') + SHARED_CHAT.fileAddress(path, line)

export const newestFirst = (entries: TreeEntry[]): TreeEntry[] =>
  entries.toSorted((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name))

const KINDS = {
  image: 'png jpg jpeg gif webp svg heic heif avif bmp tif tiff ico',
  video: 'mp4 mov m4v webm mkv avi',
  audio: 'mp3 m4a wav ogg flac aac opus',
  pdf: 'pdf',
  web: 'html htm',
  doc: 'md markdown txt log rtf doc docx odt pages',
  sheet: 'csv tsv xls xlsx ods numbers',
  slides: 'ppt pptx odp key',
  code: 'js mjs cjs jsx ts tsx json css scss py go rs java kt swift dart rb php sh bash zsh ps1 sql xml yml yaml toml ini diff patch',
  archive: 'zip gz tgz tar rar 7z bz2 xz',
  app: 'apk aab ipa dmg pkg exe deb appimage',
} as const

export type FileKind = 'folder' | keyof typeof KINDS | 'other'

export type FileSort = 'newest' | 'largest' | 'name'

const KIND_OF = new Map(Object.entries(KINDS).flatMap(([kind, names]) => names.split(' ').map((name) => [name, kind as FileKind])))

export const extensionOf = (name: string): string => /[^.]\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''

export const kindOf = ({ type, name }: Pick<TreeEntry, 'type' | 'name'>): FileKind => (type === 'dir' ? 'folder' : (KIND_OF.get(extensionOf(name)) ?? 'other'))

export function kindsOf(entries: TreeEntry[]): FileKind[] {
  const counts = new Map<FileKind, number>()
  for (const entry of entries) counts.set(kindOf(entry), (counts.get(kindOf(entry)) ?? 0) + 1)
  return [...counts].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([kind]) => kind)
}

export function searchEntries(entries: TreeEntry[], query: string): TreeEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return entries.filter(({ name }) => words.every((word) => name.toLowerCase().includes(word)))
}

export function sortEntries(entries: TreeEntry[], sort: FileSort): TreeEntry[] {
  if (sort === 'newest') return newestFirst(entries)
  return entries.toSorted((a, b) => (sort === 'largest' ? (b.size ?? 0) - (a.size ?? 0) : 0) || a.name.localeCompare(b.name))
}

export async function loadFile(api: Pick<Api, 'locate' | 'read'>, path: string): Promise<FileView> {
  const found = await api.locate(path)
  if (!found.ok) return { state: found.failure === 'refused' ? 'refused' : 'lost', message: found.error }
  const { id, rel, name, size } = found.data
  if (isPicture(name) || isVideo(name)) return { state: 'media', name, size }
  if (PDF.test(name)) return { state: 'unsupported', name, size }
  const read = await api.read(id, rel)
  if (!read.ok) return { state: read.failure === 'refused' ? 'refused' : 'lost', message: read.error }
  const { text, truncated } = read.data
  if (read.data.binary || text === null) return { state: 'unsupported', name, size }
  return { state: 'text', name, size, text, truncated, markdown: MARKDOWN.test(name), html: HTML.test(name) }
}

export const pageOf = (text: string): string => PAGE_HEAD + text

export function chunksOf(text: string, line?: number): Line[][] {
  const lines = text.split(/\r\n?|\n/)
  if (lines.length > 1 && !lines[lines.length - 1]) lines.pop()
  const out: Line[][] = []
  let chunk: Line[] = []
  let chars = 0
  const close = () => {
    if (chunk.length) out.push(chunk)
    chunk = []
    chars = 0
  }
  lines.forEach((whole, i) => {
    if (line && i + 1 === line - LEAD_LINES) close()
    for (const [part, segment] of (whole.match(SEGMENT) ?? ['']).entries()) {
      if (chunk.length >= CHUNK_LINES || chars >= CHUNK_CHARS) close()
      chunk.push({ number: part ? null : i + 1, text: segment, hit: i + 1 === line })
      chars += segment.length
    }
  })
  close()
  return out
}
