import { useEffect, useRef, useState } from 'react'
import { BDChrome } from 'app-bdchrome'
import { RichText } from 'app-bdtext'
import { ScrollView, ScrollViewContent, Text, View } from 'nitro-ui-renderer'
import type { Api, Reply } from '../core/api'
import { ctxText, sendSlash, slashOff } from '../core/context'
import type { ChatState, Link, PlanSummary, Ports, Project, Server, Session, Turn } from '../core/contract'
import { codexChoices, currentChoice, modelName, MODELS, switchModel, type ModelChoice } from '../core/model'
import { dashboardUrl, killChat, lastAnswer, newChatHere, renameChat, type Created } from '../core/newchat'
import type { Write, WriteResult } from '../core/outbox'
import type { Report } from '../core/report'
import SHARED_CHAT from '../core/shared-chat.cjs'
import { chatName } from './Chats'
import { keyed, signalFor, unfinished } from './next'
import { isLit } from './chatChrome'
import { Avatar, Field, Group, GroupRow, LinkState, PillButton, useCopied } from './kit'
import { ReportAnswer } from './ReportAnswer'
import { openLink } from './rows/actions'
import { color, space, type } from './theme'

const { REASKS } = SHARED_CHAT

export function ChatMenu({ server, session, projects = [], turns, link, savedAt = null, write, copy, report, demo, codex = false, api, ports, working, outbox, queued, onClose, onKilled, onHere, onReask, onFind, plan, onPlan, onMakePlan }: {
  server: Server
  session: Session
  projects?: Project[]
  turns: Turn[]
  link: Link
  savedAt?: number | null
  write: Write
  copy: (text: string) => void
  report: (report: Report) => Promise<void>
  demo: boolean
  codex?: boolean
  api: () => Pick<Api, 'codexModels' | 'chatNew' | 'claudeHandled' | 'claudeUnread'>
  ports: Pick<Ports, 'newId' | 'now'>
  working: ChatState['working']
  outbox: ChatState['outbox']
  queued: ChatState['queued']
  onClose: () => void
  onKilled: () => void
  onHere: (name: string) => void
  onReask: (text: string) => void
  onFind?: () => void
  plan?: PlanSummary
  onPlan?: () => void
  onMakePlan?: (note: string) => void
}) {
  const current = session.claude?.label ?? ''
  const label = useRef(current)
  const asked = useRef(false)
  const [renaming, setRenaming] = useState(false)
  const [reporting, setReporting] = useState<string | null>(null)
  const [picking, setPicking] = useState<'model' | 'effort' | null>(null)
  const [killing, setKilling] = useState(false)
  const [planning, setPlanning] = useState(false)
  const note = useRef('')
  const [clearing, setClearing] = useState(false)
  const [leaving, setLeaving] = useState<{ why: string | null } | null>(null)
  const [codexModels, setCodexModels] = useState<ModelChoice[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useCopied()
  const [error, setError] = useState<string | null>(null)
  const answer = lastAnswer(turns)
  const { model, effort, account, mode } = session.claude ?? {}
  const choices = codex ? codexModels : MODELS
  const chosen = currentChoice(model, choices ?? [])
  const project = projects.find((p) => p.id === session.project)
  const { title } = chatName(session, projects)
  const sig = session.claude ? signalFor(session.claude) : null
  const unanswerable = !!sig && (sig.id === 'question' || sig.id === 'failed') && !sig.fill && session.claude!.status?.open !== undefined
  const unreadable = !!session.claude && (session.claude.state === 'needs-you' || session.claude.state === 'error') && keyed(session.claude).status.key === 'idle'
  const dot = <Text {...type.caption} color={color.muted} numberOfLines={1} iosRenderer="core-text">·</Text>

  useEffect(() => {
    if (!codex || !account || !picking || codexModels) return
    let left = false
    void api().codexModels(account).then((reply) => {
      if (left) return
      if (reply.ok) setCodexModels(codexChoices(reply.data.models))
      else setError(reply.error)
    })
    return () => {
      left = true
    }
  }, [codex, account, picking, codexModels])

  const run = <R extends WriteResult | Created | Reply<unknown>>(work: () => Promise<R>, done: (result: Extract<R, { ok: true }>) => void) => {
    if (busy) return
    setBusy(true)
    setError(null)
    void work().then((result) => {
      setBusy(false)
      if (result.ok) {
        BDChrome.haptic('success')
        done(result as Extract<R, { ok: true }>)
      } else setError(result.error)
    })
  }
  const save = () => run(() => renameChat(write, link, session.name, label.current), onClose)
  const kill = () => run(() => killChat(write, link, session.name), onKilled)
  const startHere = () => run(() => newChatHere(api(), link, session, (codex ? model : currentChoice(model, MODELS)?.id) ?? undefined), ({ name }) => {
    void killChat(write, link, session.name)
    onHere(name)
  })
  const leave = () => {
    if (busy) return
    const why = unfinished(session.claude, { working, outbox, queued })
    setLeaving({ why })
    if (why === null) startHere()
  }
  const slash = (command: '/compact' | '/clear') => run(() => sendSlash(write, link, session.name, command, ports), onClose)
  const off = slashOff(session.claude, { working, outbox, queued })
  const ctx = session.claude?.ctx
  const change = (to: { model: string } | { effort: string }) => run(() => switchModel(write, link, session.name, to), () => setPicking(null))
  const pick = (what: 'model' | 'effort') => (mode === 'chat' ? () => setPicking(what) : undefined)
  const reask = (id: 'shorter' | 'simpler') => {
    if (answer === null || asked.current) return
    if (link !== 'live') return setError('No connection to the server')
    asked.current = true
    BDChrome.haptic('light')
    onReask(SHARED_CHAT.reask(id, answer, !working))
    onClose()
  }

  const cancel = () => {
    label.current = current
    setError(null)
    setRenaming(false)
    setPicking(null)
    setKilling(false)
    setPlanning(false)
    setClearing(false)
    setLeaving(null)
  }

  return (
    <View style={{ background: color.bg2 }} layout={{ flex: 1 }}>
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never">
        <ScrollViewContent layout={{ padding: space.md }}>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.sm, marginBottom: space.lg }}>
            <Avatar project={project} size={36} live={isLit(link)} />
            <View layout={{ flex: 1, gap: 2 }}>
              <Text {...type.headline} color={color.text} numberOfLines={2}>{title}</Text>
              <View layout={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6 }}>
                {project && (
                  <>
                    <RichText runs={[{ text: project.name, code: true }]} size={type.caption.fontSize} lineHeight={type.caption.lineHeight} color={color.muted} isUserInteractionEnabled={false} />
                    {dot}
                  </>
                )}
                {project?.org ? (
                  <>
                    <Text {...type.caption} color={color.muted} numberOfLines={1} iosRenderer="core-text">{project.org}</Text>
                    {dot}
                  </>
                ) : null}
                <LinkState link={link} savedAt={savedAt} />
              </View>
            </View>
          </View>
          {reporting !== null ? (
            <ReportAnswer answer={reporting} report={report} onCancel={() => setReporting(null)} />
          ) : renaming ? (
            <View layout={{ gap: space.md }}>
              <Field
                placeholder="Name of the chat (empty resets it)"
                defaultValue={current}
                disabled={busy}
                error={error}
                onTextChanged={(text) => {
                  label.current = text
                }}
              />
              <View layout={{ flexDirection: 'row', gap: 10 }}>
                <View layout={{ flex: 1 }}>
                  <PillButton title="Save name" kind="primary" busy={busy && 'Saving…'} onPress={save} />
                </View>
                <View layout={{ flex: 1 }}>
                  <PillButton title="Cancel" kind="secondary" disabled={busy} onPress={cancel} />
                </View>
              </View>
            </View>
          ) : planning ? (
            <View layout={{ gap: space.md }}>
              <Text {...type.callout} color={color.muted} layout={{ paddingHorizontal: space.sm }}>
                Claude drafts a plan in this chat and waits for your go before starting.
              </Text>
              <Field
                placeholder="What is this plan for? (optional)"
                multiline
                onTextChanged={(text) => {
                  note.current = text
                }}
              />
              <PillButton title="Make the plan" kind="primary" onPress={() => onMakePlan?.(note.current)} />
              <PillButton title="Cancel" kind="secondary" onPress={cancel} />
            </View>
          ) : picking ? (
            <View layout={{ gap: space.md }}>
              <Text {...type.callout} color={color.muted} layout={{ paddingHorizontal: space.sm }}>
                {`A new ${picking} counts from the next message. The conversation stays.`}
              </Text>
              {choices === null && error === null && <Text {...type.sub} color={color.dim} layout={{ paddingHorizontal: space.sm }}>Loading…</Text>}
              <Group>
                {picking === 'model'
                  ? choices?.map((one) => (
                      <GroupRow key={one.id} label={one.name} value={one.about} selected={one === chosen} disabled={busy} onPress={() => (one === chosen ? cancel() : change({ model: one.id }))} />
                    ))
                  : (chosen?.efforts ?? choices?.[0]?.efforts)?.map((level) => (
                      <GroupRow key={level} label={level} selected={level === effort} disabled={busy} onPress={() => (level === effort ? cancel() : change({ effort: level }))} />
                    ))}
              </Group>
              {error !== null && <Text {...type.sub} color={color.red} layout={{ paddingHorizontal: space.sm }}>{error}</Text>}
              <PillButton title="Cancel" kind="secondary" disabled={busy} onPress={cancel} />
            </View>
          ) : clearing ? (
            <View layout={{ gap: space.md }}>
              <Text {...type.callout} color={color.text} layout={{ paddingHorizontal: space.sm }}>
                Clear the context? Claude starts again with an empty conversation in this chat. The old one stays in the history on the server.
              </Text>
              {off !== null && <Text {...type.sub} color={color.dim} layout={{ paddingHorizontal: space.sm }}>{off}</Text>}
              {error !== null && <Text {...type.sub} color={color.red} layout={{ paddingHorizontal: space.sm }}>{error}</Text>}
              <PillButton title="Cancel" kind="secondary" disabled={busy} onPress={cancel} />
              <PillButton title="Clear context" kind="danger" disabled={off !== null} busy={busy && 'Clearing…'} onPress={() => slash('/clear')} />
            </View>
          ) : leaving ? (
            <View layout={{ gap: space.md }}>
              <Text {...type.callout} color={color.text} layout={{ paddingHorizontal: space.sm }}>
                {`${leaving.why === null ? 'This chat closes and a new one starts in the same folder with the same model.' : `Close this chat and start a new one? It is not finished: ${leaving.why}. That stops here.`} The conversation stays in the history on the server.`}
              </Text>
              {error !== null && <Text {...type.sub} color={color.red} layout={{ paddingHorizontal: space.sm }}>{error}</Text>}
              <PillButton title="Cancel" kind="secondary" disabled={busy} onPress={cancel} />
              <PillButton title="Close and start new" kind="danger" busy={busy && 'Opening…'} onPress={startHere} />
            </View>
          ) : killing ? (
            <View layout={{ gap: space.md }}>
              <Text {...type.callout} color={color.text} layout={{ paddingHorizontal: space.sm }}>
                {`Kill this session? ${working ? 'It is in the middle of a turn, and that work stops here.' : 'Its process stops.'} The conversation stays in the history on the server.`}
              </Text>
              {error !== null && <Text {...type.sub} color={color.red} layout={{ paddingHorizontal: space.sm }}>{error}</Text>}
              <PillButton title="Cancel" kind="secondary" disabled={busy} onPress={cancel} />
              <PillButton title="Kill session" kind="danger" busy={busy && 'Stopping…'} onPress={kill} />
            </View>
          ) : (
            <View layout={{ gap: space.md }}>
              {session.claude && (
                <Group>
                  <GroupRow label="Model" icon="chip" value={modelName(model) ?? 'Default'} chevron={mode === 'chat'} onPress={pick('model')} />
                  <GroupRow label="Effort" icon="brain" value={effort ?? 'Default'} chevron={mode === 'chat'} onPress={pick('effort')} />
                </Group>
              )}
              {mode === 'chat' && (
                <View layout={{ gap: 6 }}>
                  {ctx?.used ? <Text {...type.sub} color={color.dim} layout={{ paddingHorizontal: space.sm }}>{`Context · ${ctxText(ctx)}`}</Text> : null}
                  <Group>
                    {codex ? null : <GroupRow label="Compact" icon="refresh" disabled={off !== null || busy} onPress={() => slash('/compact')} />}
                    <GroupRow label="Clear" icon="x" chevron disabled={off !== null || busy} onPress={() => setClearing(true)} />
                  </Group>
                  {off !== null && <Text {...type.sub} color={color.dim} layout={{ paddingHorizontal: space.sm }}>{off}</Text>}
                  {error !== null && <Text {...type.sub} color={color.red} layout={{ paddingHorizontal: space.sm }}>{error}</Text>}
                </View>
              )}
              {mode !== 'chat' && error !== null && <Text {...type.sub} color={color.red} layout={{ paddingHorizontal: space.sm }}>{error}</Text>}
              <Group>
                {onFind && <GroupRow label="Find in chat" icon="search" onPress={onFind} />}
                {plan && <GroupRow label="Plan" icon="plan" value={`${plan.done}/${plan.total}`} chevron onPress={onPlan} />}
                {!plan && onMakePlan && <GroupRow label="Make a plan" icon="plan" chevron onPress={() => setPlanning(true)} />}
                <GroupRow label="Rename" icon="pencil" chevron onPress={() => setRenaming(true)} />
                {unreadable && <GroupRow label="Mark unread" icon="alert" disabled={busy} onPress={() => run(() => api().claudeUnread(session.name), onClose)} />}
                {unanswerable && <GroupRow label="No reply needed" icon="check" disabled={busy} onPress={() => run(() => api().claudeHandled(session.name), onClose)} />}
                {REASKS.map((one) => <GroupRow key={one.id} label={`${one.label} answer`} icon="refresh" disabled={answer === null} onPress={() => reask(one.id)} />)}
                <GroupRow
                  label="Copy last answer"
                  icon="copy"
                  value={copied ? 'Copied' : undefined}
                  disabled={answer === null}
                  onPress={() => {
                    if (answer === null) return
                    copy(answer)
                    BDChrome.haptic('light')
                    setCopied(true)
                  }}
                />
                <GroupRow label="Report last answer" icon="alert" chevron disabled={answer === null} onPress={() => setReporting(answer)} />
                {!demo && <GroupRow label="Open in browser" icon="ext" onPress={() => openLink(dashboardUrl(server, session.name))} />}
              </Group>
              <Group>
                {session.claude && <GroupRow label="New chat here" icon="plus" disabled={busy} onPress={leave} />}
                <GroupRow label="Kill session" icon="power" danger onPress={() => setKilling(true)} />
              </Group>
            </View>
          )}
          {!picking && !planning && !killing && !clearing && !leaving && (
            <View layout={{ marginTop: space.md }}>
              <PillButton title="Close" kind="secondary" onPress={onClose} />
            </View>
          )}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
