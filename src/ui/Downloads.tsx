import { useContext, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Accessible } from 'app-bdchrome'
import { List, ListDataSource, ScrollView, ScrollViewContent, TapGestureRecognizer, Text, useKeyboardInset, useSafeAreaInsets, View, type ListRenderers } from 'nitro-ui-renderer'
import type { Api } from '../core/api'
import type { Connection, TreeEntry } from '../core/contract'
import { extensionOf, kindOf, kindsOf, searchEntries, sortEntries, type FileKind, type FileSort } from '../core/files'
import { isPicture, isVideo } from '../core/pictures'
import { sizeOf } from './Attachments'
import { ageText, sameItem } from './Chats'
import type { IconName } from './icons'
import { Field, Icon, IconButton, RoundButton, TITLE_INSET, TopItems, useRowFill } from './kit'
import { Notice, type NoticeData } from './Plans'
import { FilesContext, Press } from './rows/parts'
import { textScale, weight } from './rows/tokens'
import { SaveButton, useSave } from './SaveButton'
import { color, radius, space, TOUCH, type } from './theme'

const PICTURES_AROUND = 20
const BOTTOM_INSET = 150
const TILE = 40

const looks: Record<FileKind, { label: string; tint: string; icon?: IconName }> = {
  folder: { label: 'Folders', tint: color.accent, icon: 'folder' },
  image: { label: 'Images', tint: color.org5, icon: 'photo' },
  video: { label: 'Videos', tint: color.purple, icon: 'play' },
  audio: { label: 'Audio', tint: color.indigo, icon: 'mic' },
  pdf: { label: 'PDF', tint: color.red },
  web: { label: 'HTML', tint: color.orange, icon: 'globe' },
  doc: { label: 'Docs', tint: color.cyan },
  sheet: { label: 'Sheets', tint: color.green },
  slides: { label: 'Slides', tint: color.org3 },
  code: { label: 'Code', tint: color.org6 },
  archive: { label: 'Archives', tint: color.amber },
  app: { label: 'Apps', tint: color.org4 },
  other: { label: 'Other', tint: color.muted, icon: 'file' },
}

const sorts: Record<FileSort, { label: string; next: FileSort }> = {
  newest: { label: 'Newest', next: 'largest' },
  largest: { label: 'Largest', next: 'name' },
  name: { label: 'A–Z', next: 'newest' },
}

type EntryData = {
  name: string
  path: string
  kind: FileKind
  detail: string
  first: boolean
  last: boolean
  open: () => void
}

type Items = { notice: NoticeData; entry: EntryData }

function KindTile({ kind, name }: { kind: FileKind; name: string }) {
  const { icon, tint } = looks[kind]
  return (
    <View style={{ background: `${tint}26`, cornerRadius: radius.md }} layout={{ width: TILE, height: TILE, alignItems: 'center', justifyContent: 'center' }}>
      {icon ? (
        <Icon name={icon} size={22} color={tint} />
      ) : (
        <Text fontSize={11 / textScale()} fontWeight={weight('bold')} color={tint} numberOfLines={1} iosRenderer="core-text">{extensionOf(name).slice(0, 4).toUpperCase()}</Text>
      )}
    </View>
  )
}

function Chip({ label, count, tint, selected, onPress }: { label: string; count: number; tint: string; selected: boolean; onPress: () => void }) {
  return (
    <Accessible label={`${label}, ${count}`} role="button" selected={selected} ripple={color.ripple} style={{ cornerRadius: radius.pill }}>
      <Press onTap={onPress} layout={{ minHeight: TOUCH, justifyContent: 'center' }}>
        <View
          style={{ background: selected ? `${tint}26` : color.fill, borderColor: selected ? `${tint}80` : color.line, cornerRadius: radius.pill }}
          layout={{ minHeight: 34, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md }}
        >
          <Text {...type.sub} fontWeight={weight('semibold')} color={selected ? tint : color.muted} numberOfLines={1} iosRenderer="core-text">{label}</Text>
          <Text {...type.sub} color={selected ? tint : color.dim} numberOfLines={1} iosRenderer="core-text">{String(count)}</Text>
        </View>
      </Press>
    </Accessible>
  )
}

function EntryRow({ name, path, kind, detail, first, last, open }: EntryData) {
  const tap = useMemo(() => new TapGestureRecognizer(), [])
  const { fill, holds } = useRowFill()
  const { now } = useSave(path)
  tap.onTap = () => open()
  const corners = {
    cornerRadius: first || last ? radius.card : 0,
    maskedCorners: first === last ? undefined : first ? ['topLeft' as const, 'topRight' as const] : ['bottomLeft' as const, 'bottomRight' as const],
  }
  const line = now?.state === 'saving' ? `Downloading ${now.pct} %` : now?.state === 'failed' ? "Couldn't download, try again" : detail
  return (
    <View layout={{ paddingHorizontal: space.md }}>
      <View style={{ background: fill ?? color.surface, ...corners }} layout={{ flexDirection: 'row', alignItems: 'center', overflow: 'hidden' }}>
        <View
          isUserInteractionEnabled={false}
          style={{ borderColor: color.line, cornerRadius: radius.card }}
          layout={{ position: 'absolute', left: 0, right: 0, top: first ? 0 : -radius.card, bottom: last ? 0 : -radius.card, borderWidth: 1 }}
        />
        <Accessible label={`${name}, ${line}`} role="button" ripple={color.ripple} style={corners} layout={{ flex: 1 }}>
          <View gestureRecognizers={[tap, ...holds]} layout={{ minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: 14, paddingVertical: space.sm }}>
            <KindTile kind={kind} name={name} />
            <View layout={{ flex: 1, gap: 2 }}>
              <Text {...type.body} color={color.text} numberOfLines={1} iosRenderer="core-text">{name}</Text>
              <Text {...type.sub} color={now?.state === 'failed' ? color.red : color.dim} numberOfLines={1} iosRenderer="core-text">{line}</Text>
            </View>
          </View>
        </Accessible>
        <View layout={{ paddingRight: space.sm }}>
          {kind === 'folder' ? (
            <View layout={{ paddingRight: space.sm }}>
              <Icon name="chevron-right" size={16} color={color.dim} />
            </View>
          ) : (
            <SaveButton path={path} name={name} />
          )}
        </View>
        {!last && <View style={{ background: color.line }} layout={{ position: 'absolute', left: 14 + TILE + space.md, right: 0, bottom: 0, height: 1 }} />}
      </View>
    </View>
  )
}

const renderers: ListRenderers<Items> = {
  notice: ({ item }) => <Notice {...item.data} />,
  entry: ({ item }) => <EntryRow {...item.data} />,
}

const createSource = () => new ListDataSource<Items>({ isContentEqualByType: { notice: sameItem, entry: sameItem } })

export function Downloads({ path, shown = true, connection, api, onFolder, onFile, onBack }: {
  path: string
  shown?: boolean
  connection: Connection
  api: Pick<Api, 'tree'>
  onFolder: (path: string) => void
  onFile: (path: string) => void
  onBack?: () => void
}) {
  const safe = useSafeAreaInsets()
  const keyboard = useKeyboardInset()
  const files = useContext(FilesContext)
  const home = useSyncExternalStore(connection.subscribe, () => connection.state()?.host.home)
  const live = useSyncExternalStore(connection.subscribe, () => connection.link() === 'live')
  const [entries, setEntries] = useState<TreeEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState('')
  const [cleared, setCleared] = useState(0)
  const [chosen, setChosen] = useState<FileKind | null>(null)
  const [sort, setSort] = useState<FileSort>('newest')

  const title = path.slice(path.lastIndexOf('/') + 1) || 'Downloads'
  const found = useMemo(() => searchEntries(entries ?? [], query), [entries, query])
  const kinds = useMemo(() => kindsOf(entries ?? []), [entries])
  const kind = chosen && kinds.includes(chosen) ? chosen : null
  const source = useMemo(createSource, [kind, sort, query])
  const visible = useMemo(() => sortEntries(kind ? found.filter((entry) => kindOf(entry) === kind) : found, sort), [found, kind, sort])
  const counts = useMemo(() => {
    const all = new Map<FileKind, number>()
    for (const entry of found) all.set(kindOf(entry), (all.get(kindOf(entry)) ?? 0) + 1)
    return all
  }, [found])

  useEffect(() => {
    if (!shown) return
    let current = true
    api.tree('_downloads', path).then((reply) => {
      if (!current) return
      setRefreshing(false)
      setError(reply.ok ? null : reply.error)
      if (reply.ok) setEntries(reply.data.entries)
    })
    return () => {
      current = false
    }
  }, [api, path, live, attempt, shown])

  const retry = () => {
    setError(null)
    setAttempt(attempt + 1)
  }

  useLayoutEffect(() => {
    const now = Date.now()
    const full = (entry: TreeEntry) => `${home}/Downloads/${entry.path}`
    const pictures = visible.filter((entry) => entry.type === 'file' && isPicture(entry.name))
    const open = (entry: TreeEntry) => {
      if (entry.type === 'dir') return onFolder(entry.path)
      if (isVideo(entry.name)) return files.play(full(entry))
      if (!isPicture(entry.name)) return onFile(full(entry))
      const at = pictures.indexOf(entry)
      const from = Math.max(0, at - PICTURES_AROUND)
      files.show(pictures.slice(from, at + PICTURES_AROUND + 1).map((one) => ({ path: full(one) })), at - from)
    }
    const notice: NoticeData | null = error
      ? { words: error, retry }
      : entries === null || !home
        ? { words: 'Loading', busy: true }
        : entries.length === 0
          ? { words: path ? 'This folder is empty' : 'Nothing in Downloads on the server' }
          : visible.length === 0
            ? { words: 'Nothing matches' }
            : null
    source.replaceData([
      ...(notice ? [{ key: 'notice', type: 'notice' as const, data: notice }] : []),
      ...(home ? visible : []).map((entry, i, all) => ({
        key: `entry:${entry.path}`,
        type: 'entry' as const,
        data: {
          name: entry.name,
          path: full(entry),
          kind: kindOf(entry),
          detail: [entry.type === 'dir' ? 'Folder' : sizeOf(entry.size ?? 0), entry.mtime ? `${ageText(entry.mtime, now)} ago` : ''].filter(Boolean).join(' · '),
          first: i === 0,
          last: i === all.length - 1,
          open: () => open(entry),
        },
      })),
    ])
  }, [source, entries, visible, error, home, files, path])

  return (
    <View style={{ background: color.bg }} layout={{ flex: 1 }}>
      <View layout={{ paddingTop: safe.top + TITLE_INSET, paddingLeft: safe.left, paddingRight: safe.right }}>
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg }}>
          <Accessible label={title} role="header" layout={{ flex: 1 }}>
            <Text {...type.display} color={color.text} numberOfLines={1}>{title}</Text>
          </Accessible>
          <Accessible label={`Sorted by ${sorts[sort].label}, change`} role="button" ripple={color.ripple} style={{ cornerRadius: radius.pill }}>
            <Press onTap={() => setSort(sorts[sort].next)} layout={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.sm }}>
              <Text {...type.callout} fontWeight={weight('semibold')} color={color.muted} numberOfLines={1} iosRenderer="core-text">{sorts[sort].label}</Text>
              <Icon name="arrow-down" size={14} color={color.dim} />
            </Press>
          </Accessible>
        </View>
        <View layout={{ paddingHorizontal: space.md, paddingTop: space.sm }}>
          <Field key={cleared} variant="search" icon="search" placeholder={`Search ${title}…`} onTextChanged={setQuery} />
          {query !== '' && (
            <View layout={{ position: 'absolute', right: space.md, top: space.sm, bottom: 0, justifyContent: 'center' }}>
              <RoundButton
                icon="x"
                label="Clear the search"
                tint={color.dim}
                onPress={() => {
                  setQuery('')
                  setCleared(cleared + 1)
                }}
              />
            </View>
          )}
        </View>
        {kinds.length > 1 && (
          <ScrollView layout={{ flex: 0, flexDirection: 'row' }} contentInsetAdjustmentBehavior="never" showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}>
            <ScrollViewContent layout={{ flexShrink: 0, flexDirection: 'row', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.xs }}>
              <Chip label="All" count={found.length} tint={color.text} selected={kind === null} onPress={() => setChosen(null)} />
              {kinds.map((one) => (
                <Chip key={one} label={looks[one].label} count={counts.get(one) ?? 0} tint={looks[one].tint} selected={one === kind} onPress={() => setChosen(one === kind ? null : one)} />
              ))}
            </ScrollViewContent>
          </ScrollView>
        )}
      </View>
      <List
        dataSource={source}
        renderers={renderers}
        refreshControl={{
          refreshing,
          onRefresh: () => {
            setRefreshing(true)
            setAttempt(attempt + 1)
          },
        }}
        contentPadding={{ top: space.sm, bottom: Math.max(keyboard, onBack ? safe.bottom : BOTTOM_INSET) + space.xl, left: safe.left, right: safe.right }}
        layout={{ flex: 1 }}
      />
      {onBack && (
        <TopItems>
          <IconButton icon="back" label="Back" onPress={onBack} />
        </TopItems>
      )}
    </View>
  )
}
