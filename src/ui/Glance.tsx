import { useEffect, useState, useSyncExternalStore } from 'react'
import { ScrollView, ScrollViewContent, Text, View } from 'nitro-ui-renderer'
import type { Api } from '../core/api'
import type { Connection, Glance as GlanceData, Link, Session } from '../core/contract'
import SHARED_CHAT from '../core/shared-chat.cjs'
import { chatName } from './Chats'
import { PillButton, useNow } from './kit'
import { keyed, toneTint } from './next'
import { Mark, useAway } from './signal'
import { weight } from './rows/tokens'
import { color, radius, space, type } from './theme'

type Row = { label: string; text: string; kind: 'big' | 'plain' | 'steps' | 'warn' | 'skeleton' }

const POLLED = ['working', 'quiet', 'you', 'background']
const KEPT_MS = 10_000
const LABEL_WIDTH = 72

const kept = new Map<string, { glance: GlanceData; at: number }>()

export function pollGlance(name: string, api: () => Api, got: (glance: GlanceData | null) => void): () => void {
  let left = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const ask = async () => {
    const reply = await api().glance(name)
    if (left) return
    if (!reply.ok && reply.status === 404) return got(null)
    if (reply.ok) kept.set(name, { glance: reply.data, at: Date.now() })
    got(reply.ok ? reply.data : null)
    timer = setTimeout(ask, SHARED_CHAT.GLANCE_POLL_MS)
  }
  const old = kept.get(name)
  if (old && Date.now() - old.at < KEPT_MS) {
    got(old.glance)
    timer = setTimeout(ask, SHARED_CHAT.GLANCE_POLL_MS)
  } else void ask()
  return () => {
    left = true
    clearTimeout(timer)
  }
}

export function glanceModel(session: Session | undefined, glance: GlanceData | null | undefined, link: Link, savedAt: number | null, now: number) {
  const claude = session?.claude
  if (!claude) return null
  const live = link === 'live'
  const at = live ? now : savedAt ?? now
  const shown = SHARED_CHAT.glanceOf(keyed(claude), session.load, live ? glance ?? undefined : undefined, at)
  const { sig } = shown
  let rows: Row[] = shown.rows
  if (live && glance === undefined && sig.id === 'working') {
    const turn = rows.find((row) => row.label === 'Turn')
    rows = [{ label: 'Now', text: turn ? `Working for ${turn.text}` : 'Working', kind: 'big' }, { label: 'Before', text: '', kind: 'skeleton' }, ...rows]
  }
  if (!live && savedAt) rows = [...rows, { label: '', text: `Offline · as of ${new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`, kind: 'plain' }]
  const span = sig.since ? SHARED_CHAT.spanText(at - sig.since) : ''
  return {
    sig,
    rows,
    time: sig.going || !span ? span : `${span.split(' ')[0]} ago`,
    unanswerable: (sig.id === 'question' || sig.id === 'failed') && !sig.fill && claude.status?.open !== undefined,
  }
}

const inks: Record<Row['kind'], string> = { big: color.text, plain: color.text, steps: color.muted, warn: color.amber, skeleton: color.muted }

function GlanceRow({ label, text, kind }: Row) {
  return (
    <View layout={{ flexDirection: 'row', gap: space.sm }}>
      {label ? <Text {...type.caption} color={color.muted} numberOfLines={1} iosRenderer="core-text" layout={{ width: LABEL_WIDTH }}>{label}</Text> : null}
      {kind === 'skeleton' ? (
        <View layout={{ flex: 1, gap: 6, paddingTop: 4 }}>
          <View style={{ background: color.fill, cornerRadius: radius.tag }} layout={{ width: 180, height: 10 }} />
          <View style={{ background: color.fill, cornerRadius: radius.tag }} layout={{ width: 120, height: 10 }} />
        </View>
      ) : (
        <Text {...type.sub} fontWeight={weight(kind === 'big' ? 'semibold' : 'regular')} color={label ? inks[kind] : color.muted} numberOfLines={6} layout={{ flex: 1 }}>{text}</Text>
      )}
    </View>
  )
}

export function Glance({ name, connection, api, header = false, onOpen, onClose }: { name: string; connection: Connection; api: () => Api; header?: boolean; onOpen: () => void; onClose: () => void }) {
  const sessions = useSyncExternalStore(connection.subscribe, connection.sessions)
  const state = useSyncExternalStore(connection.subscribe, connection.state)
  const link = useSyncExternalStore(connection.subscribe, connection.link)
  const savedAt = useSyncExternalStore(connection.subscribe, connection.savedAt)
  const [glance, setGlance] = useState<GlanceData | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const session = sessions.find((s) => s.name === name)
  const live = link === 'live'
  const sig = session?.claude ? SHARED_CHAT.signalOf(keyed(session.claude)) : null
  const away = useAway()
  const wanted = live && !away && !!sig && POLLED.includes(sig.id)
  const now = useNow(sig?.going ? 1000 : 15_000, live)

  useEffect(() => {
    if (!wanted) return
    setGlance(undefined)
    return pollGlance(name, api, setGlance)
  }, [name, wanted, api])

  const model = glanceModel(session, glance, link, savedAt, now)

  const handled = async () => {
    setBusy(true)
    const reply = await api().claudeHandled(name)
    setBusy(false)
    if (reply.ok) onClose()
    else setError(reply.error)
  }

  return (
    <View style={{ background: color.bg2 }} layout={{ flex: 1 }}>
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never">
        <ScrollViewContent layout={{ padding: space.md, gap: space.md }}>
          {session && model && (
            <>
              <View layout={{ gap: 4 }}>
                <Text {...type.headline} color={color.text} numberOfLines={2}>{chatName(session, state?.projects ?? []).title}</Text>
                <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Mark sig={model.sig} size={16} dot={5} still={!live} />
                  <Text {...type.sub} fontWeight={weight('semibold')} color={toneTint[model.sig.tone]} numberOfLines={1} iosRenderer="core-text">{[model.sig.long, model.time].filter(Boolean).join(' · ')}</Text>
                </View>
              </View>
              {model.rows.map((row, i) => <GlanceRow key={`${row.label}${i}`} {...row} />)}
              {error && <Text {...type.caption} color={color.red}>{error}</Text>}
              {!header && <PillButton title="Open chat" kind="primary" size={44} onPress={onOpen} />}
              {model.unanswerable && <PillButton title="No reply needed" kind="secondary" size={44} busy={busy && 'No reply needed'} onPress={handled} />}
            </>
          )}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
