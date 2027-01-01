import type { OutboxItem, Server } from './contract'

export const UPLOAD_MAX = 500e6

export interface PickedFile {
  uri: string
  name: string
  size: number
  mime: string
}

export interface UploadReply {
  status: number
  body: string
}

export interface Transfer {
  upload(id: string, uri: string, url: string, headers: Record<string, string>, onProgress: (sent: number, total: number) => void): Promise<UploadReply>
  cancelUpload(id: string): void
  discard(uri: string): void
}

export interface Attachment extends PickedFile {
  id: string
  state: 'uploading' | 'done' | 'failed'
  progress: number
  path: string | null
  error: string | null
  canRetry: boolean
}

export type ComposedSend =
  | { sent: true; item: OutboxItem }
  | { sent: false; reason: 'empty' | 'busy' | 'failed' | 'cancelled' }

export interface Attachments {
  list(): Attachment[]
  waiting(): boolean
  subscribe(fn: () => void): () => void
  add(files: PickedFile[]): void
  retry(id: string): void
  remove(id: string): void
  send(text: () => string, deliver: (message: string) => Promise<OutboxItem>): Promise<ComposedSend>
  cancelSend(): void
  clear(): void
}

export interface AttachmentDeps {
  media: Transfer
  server(): Server | null
  newId(): string
}

export const replyOf = (body: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(body)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export const authOf = (server: Server): Record<string, string> => ({
  authorization: `Bearer ${server.token}`,
  'content-type': 'application/octet-stream',
})

const uploadUrl = (server: Server, session: string, file: PickedFile) => {
  const query = file.mime === 'image/jpeg'
    ? 'ext=jpg'
    : `ext=${encodeURIComponent((file.name.split('.').pop() || 'bin').toLowerCase())}&name=${encodeURIComponent(file.name)}`
  return `${server.url}/api/paste-image?${query}&session=${encodeURIComponent(session)}`
}

const mentions = (text: string, path: string) =>
  new RegExp(`(?<![\\w/.~-])${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/~-]|\\.\\w)`).test(text)

const takesNoFile = (text: string) =>
  /^\s*\/(clear|compact|model|effort|context|usage|cost|rename|resume|mcp|help|login|logout|status|config|memory|agents|hooks|permissions|doctor|fast|exit)(\s|$)/.test(text)

const messageOf = (text: string, paths: string[]) =>
  [text.trim(), ...paths.filter((path) => !mentions(text, path))].filter(Boolean).join(' ')

export function createAttachments(session: string, deps: AttachmentDeps): Attachments {
  let items: Attachment[] = []
  let wait: { cancelled: boolean; wake: () => void } | null = null
  let sending = false
  const uploads = new Map<string, string>()
  const listeners = new Set<() => void>()

  const notify = () => {
    wait?.wake()
    for (const listener of [...listeners]) listener()
  }
  const patch = (id: string, change: Partial<Attachment>) => {
    items = items.map((item) => (item.id === id ? { ...item, ...change } : item))
    notify()
  }

  const start = async (item: Attachment) => {
    const server = deps.server()
    if (!server) return patch(item.id, { state: 'failed', error: 'Not connected', canRetry: true })
    const upload = deps.newId()
    uploads.set(item.id, upload)
    const current = () => uploads.get(item.id) === upload
    const finish = (change: Partial<Attachment>) => {
      uploads.delete(item.id)
      patch(item.id, change)
    }
    try {
      const reply = await deps.media.upload(upload, item.uri, uploadUrl(server, session, item), authOf(server), (sent, total) => {
        if (current() && total > 0) patch(item.id, { progress: Math.min(1, sent / total) })
      })
      if (!current()) return
      const body = replyOf(reply.body)
      if (reply.status === 200 && body.ok === true && typeof body.path === 'string') {
        finish({ state: 'done', progress: 1, path: body.path })
      } else {
        const error = reply.status === 401 ? 'Not paired' : typeof body.error === 'string' ? body.error : `Upload failed (HTTP ${reply.status})`
        finish({ state: 'failed', error, canRetry: reply.status !== 413 })
      }
    } catch {
      if (current()) finish({ state: 'failed', error: 'Upload failed', canRetry: true })
    }
  }

  const drop = (item: Attachment) => {
    const upload = uploads.get(item.id)
    uploads.delete(item.id)
    if (upload) deps.media.cancelUpload(upload)
    deps.media.discard(item.uri)
  }

  const cancelSend = () => {
    if (!wait) return
    wait.cancelled = true
    wait.wake()
  }

  const uploaded = () =>
    new Promise<'done' | 'failed' | 'cancelled'>((resolve) => {
      const pending = { cancelled: false, wake: () => {} }
      pending.wake = () => {
        const result = pending.cancelled
          ? 'cancelled'
          : items.some((item) => item.state === 'failed')
            ? 'failed'
            : items.every((item) => item.state === 'done')
              ? 'done'
              : null
        if (!result) return
        wait = null
        resolve(result)
      }
      wait = pending
      pending.wake()
    })

  return {
    list: () => items,
    waiting: () => wait !== null,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    add(files) {
      const added = files.map((file): Attachment => {
        const tooBig = file.size > UPLOAD_MAX
        return {
          ...file,
          id: deps.newId(),
          state: tooBig ? 'failed' : 'uploading',
          progress: 0,
          path: null,
          error: tooBig ? `${(file.size / 1e6).toFixed(0)} MB — max ${UPLOAD_MAX / 1e6} MB` : null,
          canRetry: false,
        }
      })
      items = [...items, ...added]
      notify()
      for (const item of added) if (item.state === 'uploading') void start(item)
    },
    retry(id) {
      const item = items.find((one) => one.id === id)
      if (!item || item.state !== 'failed' || !item.canRetry) return
      patch(id, { state: 'uploading', progress: 0, error: null, canRetry: false })
      void start(item)
    },
    remove(id) {
      const item = items.find((one) => one.id === id)
      if (!item) return
      cancelSend()
      drop(item)
      items = items.filter((one) => one.id !== id)
      notify()
    },
    async send(text, deliver) {
      if (sending) return { sent: false, reason: 'busy' }
      if (!items.length && !text().trim()) return { sent: false, reason: 'empty' }
      sending = true
      try {
        if (takesNoFile(text())) return { sent: true, item: await deliver(text().trim()) }
        const done = uploaded()
        notify()
        const result = await done
        if (result !== 'done') {
          notify()
          return { sent: false, reason: result }
        }
        if (takesNoFile(text())) return { sent: true, item: await deliver(text().trim()) }
        const included = items
        const message = messageOf(text(), included.flatMap((item) => (item.path ? [item.path] : [])))
        if (!message) return { sent: false, reason: 'empty' }
        const item = await deliver(message)
        if (item.state !== 'failed') {
          for (const one of included) deps.media.discard(one.uri)
          items = items.filter((one) => !included.some((gone) => gone.id === one.id))
        }
        notify()
        return { sent: true, item }
      } finally {
        sending = false
      }
    },
    cancelSend,
    clear() {
      cancelSend()
      for (const item of items) drop(item)
      items = []
      notify()
    },
  }
}
