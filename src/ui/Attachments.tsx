import { useEffect, useState, useSyncExternalStore } from 'react'
import { Accessible, BDChrome, Spinner, type CopiedFile } from 'app-bdchrome'
import { Image, Text, View } from 'nitro-ui-renderer'
import { ImageFactory, ImageLoader } from 'nitro-ui-renderer/hybrids'
import type { Attachment, Attachments, PickedFile } from '../core/attachments'
import { Appear, Icon, PillButton, RoundButton } from './kit'
import { color, radius, space, TOUCH, type, weight } from './rows/tokens'

export interface Pickers {
  pickPhotos(): Promise<PickedFile[]>
  takePhoto(): Promise<PickedFile[]>
  pickFiles(): Promise<PickedFile[]>
  keepCopied(uri: string, name: string): Promise<PickedFile>
}

export async function attachCopied(attachments: Attachments, media: Pickers, copied: CopiedFile[]) {
  const kept = await Promise.allSettled(copied.map(({ uri, name }) => media.keepCopied(uri, name)))
  attachments.add(kept.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : [])))
  if (kept.some((one) => one.status === 'rejected')) throw new Error(copied.length > 1 ? 'Not everything could be pasted' : 'This could not be pasted')
}

type Tray = { media: Pickers | null; error: string | null; reading: boolean }

const closed: Tray = { media: null, error: null, reading: false }

function createTray() {
  let state = closed
  const listeners = new Set<() => void>()
  return {
    state: () => state,
    set(change: Partial<Tray>) {
      state = { ...state, ...change }
      for (const listener of [...listeners]) listener()
    },
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
  }
}

const trays = new WeakMap<Attachments, ReturnType<typeof createTray>>()

function trayOf(attachments: Attachments) {
  const tray = trays.get(attachments) ?? createTray()
  trays.set(attachments, tray)
  return tray
}

export const sizeOf = (bytes: number) =>(bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`)

const THUMB = 40
const THUMB_PIXELS = THUMB * 3
const SHOWN = /^image\/(jpeg|png|gif|webp)$/
const iconOf = (mime: string) => (mime.startsWith('video/') ? 'play' : 'file')

function Thumb({ uri }: { uri: string }) {
  const [loader] = useState(() => new ImageLoader(async () => {
    const full = await ImageFactory.loadFromFileAsync(decodeURIComponent(uri.replace('file://', '')))
    const scale = Math.min(1, THUMB_PIXELS / Math.min(full.width, full.height))
    return full.resizeAsync(Math.round(full.width * scale), Math.round(full.height * scale))
  }))
  return (
    <View style={{ cornerRadius: radius.md }} layout={{ width: THUMB, height: THUMB, overflow: 'hidden' }}>
      <Image image={loader} recyclingKey={uri} resizeMode="cover" layout={{ flex: 1 }} />
    </View>
  )
}

function Chip({ item, attachments }: { item: Attachment; attachments: Attachments }) {
  const failed = item.state === 'failed'
  const picture = SHOWN.test(item.mime)
  const name = <Text {...type.sub} fontWeight={weight('semibold')} color={failed ? color.red : color.text} numberOfLines={1} ellipsizeMode="tail" layout={{ flexShrink: 1, maxWidth: 140 }}>{item.name}</Text>
  return (
    <View layout={{ minHeight: picture ? THUMB + space.md + space.xs : TOUCH, maxWidth: '100%', width: failed ? '100%' : undefined, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: picture ? space.sm : space.md }}>
      <View style={{ background: color.surface3, borderColor: failed ? color.redEdge : color.line, cornerRadius: radius.card }} layout={{ position: 'absolute', top: space.xs, right: 0, bottom: space.xs, left: 0, borderWidth: 1 }} />
      {picture && <Thumb uri={item.uri} />}
      {item.state === 'uploading' ? (
        <Accessible label="Working" role="image">
          <Spinner color={color.cyan} size={14} lineWidth={2} animating />
        </Accessible>
      ) : (
        (failed || !picture) && <Icon name={failed ? 'alert' : iconOf(item.mime)} size={16} color={failed ? color.red : color.muted} />
      )}
      {failed ? (
        <View layout={{ flex: 1, paddingVertical: space.xs }}>
          {name}
          <Text {...type.caption} color={color.red} numberOfLines={2}>{item.error ?? 'Upload failed'}</Text>
        </View>
      ) : (
        <>
          {name}
          <Text {...type.caption} color={color.dim} numberOfLines={1}>{item.state === 'done' ? sizeOf(item.size) : `${Math.round(item.progress * 100)} %`}</Text>
        </>
      )}
      {item.canRetry && <PillButton title="Try again" kind="secondary" size={36} onPress={() => attachments.retry(item.id)} />}
      <RoundButton icon="x" label={`Remove ${item.name}`} tint={color.muted} onPress={() => attachments.remove(item.id)} />
    </View>
  )
}

export function AttachmentStrip({ attachments }: { attachments: Attachments }) {
  const items = useSyncExternalStore(attachments.subscribe, attachments.list)
  const tray = trayOf(attachments)
  const { media, error, reading } = useSyncExternalStore(tray.subscribe, tray.state)
  if (!items.length && !media && !reading && error === null) return null
  const pick = (from: () => Promise<PickedFile[] | void>) => () => {
    tray.set({ ...closed, reading: true })
    from().then(
      (files) => {
        tray.set({ reading: false })
        if (files) attachments.add(files)
      },
      (failure: unknown) => tray.set({ reading: false, error: failure instanceof Error ? failure.message : 'Nothing was attached' }),
    )
  }
  return (
    <View layout={{ paddingHorizontal: space.md, paddingVertical: space.xs }}>
      {media && (
        <Appear>
          <View layout={{ flexDirection: 'row', gap: 6 }}>
            <View layout={{ flex: 1 }}>
              <PillButton title="Photos, videos" kind="secondary" size={44} icon="photo" onPress={pick(() => media.pickPhotos())} />
            </View>
            <View layout={{ flex: 1 }}>
              <PillButton title="Camera" kind="secondary" size={44} icon="camera" onPress={pick(() => media.takePhoto())} />
            </View>
          </View>
          <View layout={{ flexDirection: 'row', gap: 6, paddingTop: 6 }}>
            <View layout={{ flex: 1 }}>
              <PillButton title="Files" kind="secondary" size={44} icon="file" onPress={pick(() => media.pickFiles())} />
            </View>
            <View layout={{ flex: 1 }}>
              <PillButton title="Paste" kind="secondary" size={44} icon="paste" onPress={pick(() => BDChrome.copiedFiles().then((copied) => attachCopied(attachments, media, copied)))} />
            </View>
          </View>
        </Appear>
      )}
      {reading && (
        <View layout={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Spinner color={color.cyan} size={14} lineWidth={2} animating />
          <Text {...type.sub} color={color.dim} numberOfLines={1}>Getting the files…</Text>
        </View>
      )}
      {error !== null && <Text {...type.sub} color={color.red} numberOfLines={2}>{error}</Text>}
      <View layout={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space.sm }}>
        {items.map((item) => <Chip key={item.id} item={item} attachments={attachments} />)}
      </View>
    </View>
  )
}

export function AttachButton({ attachments, media }: { attachments: Attachments; media: Pickers }) {
  const tray = trayOf(attachments)
  const open = useSyncExternalStore(tray.subscribe, tray.state).media !== null
  useEffect(() => () => tray.set(closed), [tray])
  return (
    <View layout={{ alignItems: 'flex-start' }}>
      <RoundButton icon={open ? 'x' : 'clip'} label="Attach" selected={open} fill={color.panel2} onPress={() => tray.set({ media: open ? null : media })} />
    </View>
  )
}
