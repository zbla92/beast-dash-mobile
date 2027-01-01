import { Platform } from 'nitro-ui-core'
import { afterEach, describe, expect, it, render, waitFor } from 'nitro-ui-harness'
import { createApi } from '../../src/core/api'
import type { Connection, DashState } from '../../src/core/contract'
import { createSaves } from '../../src/core/saves'
import { ports } from '../../src/platform/ports'
import { viewer } from '../../src/platform/viewer'
import { TextInput } from 'nitro-ui-renderer'
import { Downloads } from '../../src/ui/Downloads'
import { FilesContext, type Files } from '../../src/ui/rows/parts'
import { createScreen, Tree } from './screen'

const api = createApi(ports, { url: 'http://127.0.0.1:8799', token: 'fixture-token-'.padEnd(43, '0') })
const HOME = '/home/demo'
const state = { host: { home: HOME } } as DashState
const connection = { state: () => state, link: () => 'live', subscribe: () => () => {} } as unknown as Connection
const nothing = () => {}

const openAt = async (path: string, save: (path: string) => Promise<boolean> = async () => true) => {
  const opened: string[] = []
  const files: Files = {
    reaches: () => true,
    open: nothing,
    menu: nothing,
    show: (pictures, index) => opened.push(`picture ${pictures[index]!.path}`),
    play: (file) => opened.push(`video ${file}`),
    copyPicture: () => Promise.reject(new Error('none')),
    sharePicture: () => Promise.reject(new Error('none')),
    poster: () => Promise.reject(new Error('none')),
    seconds: () => undefined,
    page: () => Promise.reject(new Error('none')),
    saves: createSaves({ save, after: ports.after }),
  }
  const screen = createScreen()
  await render(
    <Tree ref={screen.ref}>
      <FilesContext.Provider value={files}>
        <Downloads path={path} connection={connection} api={api} onFolder={(next) => opened.push(`folder ${next}`)} onFile={(file) => opened.push(`file ${file}`)} onBack={nothing} />
      </FilesContext.Provider>
    </Tree>,
  )
  return { screen, opened }
}

describe('downloads', () => {
  afterEach(() => viewer.close())

  it('lists the folder and opens each kind of file its own way', async () => {
    const { screen, opened } = await openAt('')
    await screen.tap('spring-campaign')
    await screen.tap('spring-cover.png')
    await screen.tap('spring-teaser.mp4')
    await screen.tap('cover-notes.md')
    expect(opened).toEqual(['folder spring-campaign', `picture ${HOME}/Downloads/spring-cover.png`, `video ${HOME}/Downloads/spring-teaser.mp4`, `file ${HOME}/Downloads/cover-notes.md`])
    expect(screen.has('Download spring-campaign')).toBe(false)
  })

  it('filters by kind, searches and sorts', async () => {
    const { screen } = await openAt('')
    await waitFor(() => expect(screen.has('spring-cover.png')).toBe(true))
    await screen.tap('Images, 2')
    await waitFor(() => expect(screen.has('cover-notes.md')).toBe(false))
    expect(screen.has('spring-cover.png')).toBe(true)
    await screen.tap('All')
    await waitFor(() => expect(screen.has('cover-notes.md')).toBe(true))
    screen.props(TextInput)[0]!.onTextChanged({ text: 'notes cover' })
    await waitFor(() => expect(screen.has('spring-cover.png')).toBe(false))
    expect(screen.has('cover-notes.md')).toBe(true)
    await screen.tap('Images, 0')
    await waitFor(() => expect(screen.text()).toContain('Nothing matches'))
    await screen.tap('Clear the search')
    await waitFor(() => expect(screen.has('spring-cover.png')).toBe(true))
    await screen.tap('Sorted by Newest')
    await waitFor(() => expect(screen.has('Sorted by Largest')).toBe(true))
  })

  it('saves a file with its button, and says when that failed', async () => {
    const asked: string[] = []
    const { screen, opened } = await openAt('spring-campaign', async (path) => {
      asked.push(path)
      if (path.endsWith('.md')) throw new Error('down')
      return true
    })
    await screen.tap('Download next.config.js')
    await waitFor(() => expect(screen.has('Saved next.config.js')).toBe(true))
    await screen.tap('Download cover-notes.md')
    await waitFor(() => expect(screen.text()).toContain("Couldn't download, try again"))
    expect(asked).toEqual(['next.config.js', 'cover-notes.md'].map((name) => `${HOME}/Downloads/spring-campaign/${name}`))
    expect(opened).toEqual([])
  })

  it('downloads the bytes to the phone and counts up', async () => {
    const parts: number[] = []
    const kept = await viewer.save(api.fileUrl('_downloads', 'spring-teaser.mp4'), api.headers(), 'spring-teaser.mp4', (part) => parts.push(part))
    expect(kept).toBe(Platform.OS === 'android')
    await waitFor(() => expect(parts.length).toBeGreaterThan(0))
    expect(parts.every((part) => part > 0 && part <= 1)).toBe(true)
    await new Promise((done) => setTimeout(done, 1500))
  })

  it('fails for a file that is gone and for a refused token', async () => {
    const failed = (url: string, headers: Record<string, string>) => viewer.save(url, headers, 'gone.zip', nothing).then(() => false, () => true)
    expect(await failed(api.fileUrl('_downloads', 'gone.zip'), api.headers())).toBe(true)
    expect(await failed(api.fileUrl('_downloads', 'spring-teaser.mp4'), {})).toBe(true)
  })
})
