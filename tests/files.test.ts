import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import { createApi, type Api } from '../src/core/api'
import type { DashState, Ports } from '../src/core/contract'
import { chunksOf, fileLink, filePath, kindOf, kindsOf, loadFile, newestFirst, pageOf, rootsKey, searchEntries, sortEntries } from '../src/core/files'

const ports = {
  async http({ url, ...init }) {
    const response = await fetch(url, init)
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      text: () => response.text(),
      stream: () => response.body as unknown as AsyncIterable<Uint8Array>,
    }
  },
  after(ms, fn) {
    const timer = setTimeout(fn, ms)
    return () => clearTimeout(timer)
  },
} as Ports

const STATE = {
  host: { home: '/home/demo', devRoot: '/home/demo/dev' },
  projects: [{ id: 'shop', name: 'shop', path: '/home/demo/dev/shop', worktreePaths: ['/home/demo/dev/shop-wt'] }],
} as DashState

describe('paths a chat can open', () => {
  test('are under Downloads, the uploads, a project or its worktree', () => {
    expect(filePath('~/Downloads/a.txt', STATE)).toEqual({ path: '/home/demo/Downloads/a.txt' })
    expect(filePath('/home/demo/dev/.pasted/shop/a b č.png', STATE)).toEqual({ path: '/home/demo/dev/.pasted/shop/a b č.png' })
    expect(filePath('~/dev/shop/src/a.ts:12', STATE)).toEqual({ path: '/home/demo/dev/shop/src/a.ts', line: 12 })
    expect(filePath('/home/demo/dev/shop-wt/a.ts:12:4', STATE)).toEqual({ path: '/home/demo/dev/shop-wt/a.ts', line: 12 })
  })

  test('are a picture or a video in any dev folder that is not hidden', () => {
    for (const path of ['/home/demo/dev/other/out/a.png', '/home/demo/dev/other/a.mp4']) expect(filePath(path, STATE)).toEqual({ path })
    for (const raw of ['/home/demo/dev/.hidden/a.png', '/home/demo/dev/other/.cache/a.png', '/home/demo/dev2/a.png', '/home/demo/dev/other/../../a.png', '/home/demo/dev/other/a.mkv', '/home/demo/dev/other/a.m4v'])
      expect(filePath(raw, STATE)).toBeNull()
  })

  test('are also named by the real path of a dev folder that is a link', () => {
    const linked = { ...STATE, host: { ...STATE!.host, devRootReal: '/disk/dev' } } as DashState
    expect(filePath('/disk/dev/other/a.png', linked)).toEqual({ path: '/disk/dev/other/a.png' })
    for (const raw of ['/disk/dev/.hidden/a.png', '/disk/dev/other/a.ts', '/disk/a.png']) expect(filePath(raw, linked)).toBeNull()
    expect(filePath('/disk/dev/other/a.png', STATE)).toBeNull()
  })

  test('are nowhere else, have an extension and do not climb', () => {
    for (const raw of ['/tmp/a.txt', '~/a.txt', '/home/demo/dev/other/a.ts', '/home/demo/dev/shop.ts', '~/Downloads/../a.txt', '~/Downloads/..', '~/Downloads/readme', '~/Downloads/.env', 'Downloads/a.txt', '~/Downloads/a.txt\n', 'https://example.com/a.txt'])
      expect(filePath(raw, STATE)).toBeNull()
    expect(filePath('~/Downloads/a.txt', null)).toBeNull()
  })

  test('have an address on the paired dashboard, without the token', () => {
    const server = { url: 'https://home.ts.net/', token: 'secret' }
    expect(fileLink(server, filePath('~/dev/shop/a b.ts:12', STATE)!)).toBe('https://home.ts.net/?file=%2Fhome%2Fdemo%2Fdev%2Fshop%2Fa%20b.ts%3A12')
    expect(fileLink(server, { path: '/x/a.md' })).toBe('https://home.ts.net/?file=%2Fx%2Fa.md')
  })

  test('change their key only when the roots change', () => {
    expect(rootsKey({ ...STATE, projects: [{ ...STATE.projects[0]!, git: { dirty: 2 } }] })).toBe(rootsKey(STATE))
    expect(rootsKey({ ...STATE, projects: [] })).not.toBe(rootsKey(STATE))
    expect(rootsKey(null)).toBe(rootsKey(null))
  })
})

let server: ChildProcess
let api: Api

beforeAll(async () => {
  server = spawn('node', [join(import.meta.dir, '../tools/fixtures.js'), '0'], { stdio: ['ignore', 'pipe', 'inherit'] })
  const url = await new Promise<string>((done) => server.stdout!.once('data', (line) => done(String(line).trim())))
  api = createApi(ports, { url, token: 'fixture-token-'.padEnd(43, '0') })
})
afterAll(() => {
  server.kill()
})

const answering = (location: object, content: object = {}) => ({
  locate: async () => ({ ok: true as const, status: 200, data: location as never }),
  read: async () => ({ ok: true as const, status: 200, data: content as never }),
})

describe('loading a file', () => {
  test('gives the text of a file, and says which one is markdown', async () => {
    expect(await loadFile(api, '/home/demo/Downloads/cover-notes.md')).toMatchObject({ state: 'text', name: 'cover-notes.md', markdown: true, truncated: false })
    const config = await loadFile(api, '/home/demo/dev/atlas/atlas-shop/next.config.js')
    expect(config).toMatchObject({ state: 'text', name: 'next.config.js', markdown: false })
    expect(config.state === 'text' && config.text).toContain('nextConfig')
  })

  test('says which file is a page', async () => {
    const page = { text: '<p>a</p>', truncated: false, binary: false }
    for (const name of ['a.html', 'a.HTM']) expect(await loadFile(answering({ name, size: 8 }, page), `/x/${name}`)).toMatchObject({ state: 'text', html: true, markdown: false })
    expect(await loadFile(answering({ name: 'html.txt', size: 8 }, page), '/x/html.txt')).toMatchObject({ state: 'text', html: false })
  })

  test('does not read a picture, a pdf or a video', async () => {
    const never = { ...answering({ name: 'a.pdf', size: 3 }), read: async () => { throw new Error('read') } }
    expect(await loadFile(never, '/x/a.pdf')).toEqual({ state: 'unsupported', name: 'a.pdf', size: 3 })
    expect(await loadFile(api, '/home/demo/Downloads/spring-cover.png')).toMatchObject({ state: 'media', name: 'spring-cover.png' })
  })

  test('has no preview for a binary file', async () => {
    expect(await loadFile(answering({ name: 'a.bin', size: 3 }, { binary: true, text: null }), '/x/a.bin')).toEqual({ state: 'unsupported', name: 'a.bin', size: 3 })
  })

  test('says why a file that was deleted cannot be shown', async () => {
    expect(await loadFile(api, '/home/demo/Downloads/gone.txt')).toEqual({ state: 'refused', message: 'this file no longer exists' })
    expect(await loadFile(api, '/home/demo/dev/atlas/atlas-shop/gone.ts')).toEqual({ state: 'refused', message: 'this file no longer exists' })
  })

  test('says that the connection was lost', async () => {
    const down = createApi({ ...ports, http: async () => { throw new Error('down') } }, { url: 'http://127.0.0.1:1', token: '' })
    expect(await loadFile(down, '/x/a.txt')).toEqual({ state: 'lost', message: 'No connection to the server' })
    const halfway = { ...answering({ name: 'a.txt', size: 1 }), read: down.read }
    expect(await loadFile(halfway, '/x/a.txt')).toEqual({ state: 'lost', message: 'No connection to the server' })
  })
})

test('a page gets its rules before anything of its own, and loads nothing from the network', () => {
  const own = '<!doctype html><html lang="en"><script>go()</script></html>'
  const page = pageOf(own)
  const rules = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(page)!
  expect(page).toEndWith(own)
  expect(page.indexOf('<script')).toBeGreaterThan(rules.index)
  expect(rules[1]).toStartWith("default-src 'none'")
  expect(rules[1]).not.toMatch(/http|\*|'self'/)
})

describe('lines of a long file', () => {
  const flat = (text: string, line?: number) => chunksOf(text, line).flat()

  test('come in chunks with their numbers, without the last line break', () => {
    const chunks = chunksOf(`${'a\n'.repeat(100)}`)
    expect(chunks.map((c) => c.length)).toEqual([30, 30, 30, 10])
    expect(chunks.at(-1)!.at(-1)).toEqual({ number: 100, text: 'a', hit: false })
    expect(flat('')).toEqual([{ number: 1, text: '', hit: false }])
    expect(flat('a\r\n\r\nb').map((l) => l.text)).toEqual(['a', '', 'b'])
  })

  test('start a chunk just above the line asked for', () => {
    const chunks = chunksOf('a\n'.repeat(200), 100)
    const at = chunks.findIndex((c) => c.some((l) => l.hit))
    expect(chunks[at]![0]!.number).toBe(97)
    expect(chunks.flat().filter((l) => l.hit).map((l) => l.number)).toEqual([100])
  })

  test('cut a very long line into pieces that keep every character', () => {
    const long = `${'x'.repeat(999)}🙂${'y'.repeat(2_000_000)}`
    const chunks = chunksOf(long)
    expect(chunks.every((c) => c.reduce((n, l) => n + l.text.length, 0) <= 5001)).toBe(true)
    expect(chunks.flat().map((l) => l.text).join('')).toBe(long)
    expect(chunks.flat().filter((l) => l.number !== null)).toHaveLength(1)
    expect(chunks[0]![0]!.text.endsWith('🙂')).toBe(true)
  })
})

test('puts the newest first, equal times by name, and leaves the reply alone', () => {
  const entry = (name: string, mtime: number) => ({ name, type: 'file' as const, path: name, mtime })
  const entries = [entry('old.pdf', 1), entry('b.png', 2), entry('a.png', 2), entry('new.zip', 3)]
  expect(newestFirst(entries).map((e) => e.name)).toEqual(['new.zip', 'a.png', 'b.png', 'old.pdf'])
  expect(entries[0]!.name).toBe('old.pdf')
})

test('a file has the kind of its extension', () => {
  const kind = (name: string, type: 'file' | 'dir' = 'file') => kindOf({ name, type })
  expect(['a.PNG', 'a.mp4', 'a.m4a', 'a.pdf', 'a.html', 'a.md', 'a.csv', 'a.pptx', 'a.test.ts', 'a.tar.gz', 'a.apk'].map((name) => kind(name))).toEqual(
    ['image', 'video', 'audio', 'pdf', 'web', 'doc', 'sheet', 'slides', 'code', 'archive', 'app'])
  expect(['README', '.zip', 'a.xyz'].map((name) => kind(name))).toEqual(['other', 'other', 'other'])
  expect(kind('site.html', 'dir')).toBe('folder')
  const entries = ['a.png', 'b.pdf', 'c.jpg', 'd.html'].map((name) => ({ name, type: 'file' as const, path: name, mtime: 1 }))
  expect(kindsOf(entries)).toEqual(['image', 'pdf', 'web'])
})

test('Downloads are searched by every word and sorted three ways', () => {
  const entry = (name: string, mtime: number, size?: number) => ({ name, type: size === undefined ? 'dir' as const : 'file' as const, path: name, mtime, size })
  const entries = [entry('Spring report.pdf', 1, 30), entry('spring.png', 3, 10), entry('autumn', 2)]
  const names = (found: typeof entries) => found.map(({ name }) => name)
  expect(names(searchEntries(entries, ' REPORT spr ') as typeof entries)).toEqual(['Spring report.pdf'])
  expect(searchEntries(entries, '')).toHaveLength(3)
  expect(names(sortEntries(entries, 'newest') as typeof entries)).toEqual(['spring.png', 'autumn', 'Spring report.pdf'])
  expect(names(sortEntries(entries, 'largest') as typeof entries)).toEqual(['Spring report.pdf', 'spring.png', 'autumn'])
  expect(names(sortEntries(entries, 'name') as typeof entries)[0]).toBe('autumn')
})
