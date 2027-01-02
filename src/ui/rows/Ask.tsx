import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Accessible, BDChrome } from 'app-bdchrome'
import { RichText } from 'app-bdtext'
import { ScrollView, ScrollViewContent, Text, View, type TextInputRef } from 'nitro-ui-renderer'
import { answersInstantly, answersOf, answersReady, ASK_GAP_MS, piecesOf, shownText, togglePick, type AskDraft, type Pick } from '../../core/ask'
import type { AnswerResult, Answers, AnswerScope, AskRow, Decision, PendingAsk, PermissionAsk, PlanAsk, Question, QuestionAsk, SecretAsk } from '../../core/contract'
import { blocksOf } from '../../core/markdown'
import { ageText } from '../Chats'
import type { IconName } from '../icons'
import { Field, Icon, PillButton, SectionLabel } from '../kit'
import type { RowActions } from './actions'
import { BlockView } from './Blocks'
import { Press } from './parts'
import { color, radius, space, type, weight } from './tokens'

export type AskActions = {
  draft(rid: string): AskDraft
  setDraft(rid: string, draft: AskDraft): void
  answer(rid: string, decision: Decision, answers?: Answers, message?: string, scope?: AnswerScope, use?: string): Promise<AnswerResult>
  openInBrowser(): void
}

type Reply = (decision: Decision, answers?: Answers, message?: string, scope?: AnswerScope, use?: string) => void
type Phase = 'open' | Decision | 'session' | 'answered' | 'closed'
type CardProps = { draft: AskDraft; change: (draft: AskDraft) => void; reply: Reply; off: boolean; refuseOff: boolean; phase: Phase }

const LONG_LINES = 11
const LONG_TEXT = 400
const LONG_HEIGHT = 260
const BUTTON = 52
const SENDING = 'Sending…'

const looks: Record<PendingAsk['kind'], { title: string; tint: string; icon: IconName }> = {
  permission: { title: 'Permission', tint: color.orange, icon: 'shield' },
  question: { title: 'Question', tint: color.amber, icon: 'chat' },
  plan: { title: 'Plan ready', tint: color.amber, icon: 'plan' },
  secret: { title: 'Secret needed', tint: color.orange, icon: 'lock' },
  problem: { title: 'Problem', tint: color.red, icon: 'alert' },
}

const lookOf = (ask: PendingAsk) => (ask.kind === 'secret' && (ask.asks === 'yes' || !ask.asks) ? { ...looks.secret, icon: 'alert' as const } : looks[ask.kind])

const warned = new Set<string>()

function Header({ ask }: { ask: PendingAsk }) {
  const { tint, icon } = lookOf(ask)
  const title = ask.kind === 'secret' ? ask.what : looks[ask.kind].title
  const times = ask.kind === 'problem' && ask.count > 1 ? `${ask.count} times` : null
  const [age, setAge] = useState(() => ageText(ask.at, Date.now()))
  useEffect(() => {
    const timer = setInterval(() => setAge(ageText(ask.at, Date.now())), 1000)
    return () => clearInterval(timer)
  }, [ask.at])
  return (
    <Accessible label={[title, times, age].filter(Boolean).join(', ')} role="header">
      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Icon name={icon} size={16} color={tint} />
        <Text {...type.sub} fontWeight={weight('bold')} color={color.text} layout={{ flex: 1 }}>{title}</Text>
        {times ? <Text {...type.sub} color={color.dim}>{times}</Text> : null}
        <RichText runs={[{ text: age, code: true }]} size={type.monoSm.fontSize} lineHeight={type.monoSm.lineHeight} color={color.dim} isUserInteractionEnabled={false} />
      </View>
    </Accessible>
  )
}

function Buttons({ phase, children }: { phase: Phase; children: ReactNode }) {
  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: BUTTON }}>
      {phase === 'answered' ? (
        <Accessible label="Answered" role="text">
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Icon name="check" size={16} color={color.green} />
            <Text {...type.callout} fontWeight={weight('semibold')} color={color.muted} numberOfLines={1} iosRenderer="core-text">Answered</Text>
          </View>
        </Accessible>
      ) : children}
    </View>
  )
}

function Command({ text }: { text: string }) {
  const lines = text.split('\n').length
  const pieces = (
    <View layout={{ padding: space.md }}>
      {piecesOf(text).map((piece, i) => (
        <RichText key={i} runs={[{ text: piece, code: true }]} size={type.mono.fontSize} lineHeight={type.mono.lineHeight} color={color.text} />
      ))}
    </View>
  )
  const long = lines > LONG_LINES || text.length > LONG_TEXT
  return (
    <View layout={{ gap: space.xs }}>
      <View style={{ background: color.code, borderColor: color.line, cornerRadius: radius.md }} layout={{ borderWidth: 1, overflow: 'hidden' }}>
        {long ? (
          <ScrollView isNestedScrollingEnabled layout={{ flex: 0, height: LONG_HEIGHT }}>
            <ScrollViewContent>{pieces}</ScrollViewContent>
          </ScrollView>
        ) : pieces}
      </View>
      {long ? <Text {...type.sub} color={color.dim}>{`${lines} ${lines === 1 ? 'line' : 'lines'},${text.length} characters. Scroll to read all of it.`}</Text> : null}
    </View>
  )
}

function Waits({ why, what }: { why: string; what: string }) {
  return (
    <View layout={{ gap: space.xs }}>
      <Text {...type.callout} color={color.text}>{why}</Text>
      {what ? <Text {...type.sub} color={color.dim}>{`In short: ${what}`}</Text> : null}
    </View>
  )
}

function Permission({ ask, draft, change, reply, off, refuseOff, phase }: CardProps & { ask: PermissionAsk }) {
  const command = useMemo(() => (ask.waits ? <Waits why={ask.waits} what={ask.what} /> : <Command text={ask.what} />), [ask.waits, ask.what])
  return (
    <>
      <View layout={{ gap: space.xs }}>
        <Text {...type.title} color={color.text}>{ask.title}</Text>
        {ask.says ? <Text {...type.callout} color={color.muted}>{ask.says}</Text> : null}
        {ask.reason ? <Text {...type.callout} color={color.muted}>{ask.reason}</Text> : null}
      </View>
      {command}
      {ask.grant ? (
        <View layout={{ gap: space.xs }}>
          <Text {...type.sub} color={color.dim}>Allow for this chat covers, until the chat restarts:</Text>
          {ask.grant.map((line, i) => (
            <RichText key={i} runs={[{ text: line, code: true }]} size={type.monoSm.fontSize} lineHeight={type.monoSm.lineHeight} color={color.muted} />
          ))}
        </View>
      ) : null}
      <Field multiline placeholder="Message with Deny (optional)" defaultValue={draft.note} onTextChanged={note => change({ ...draft, note })} />
      {ask.grant && phase !== 'answered' ? (
        <PillButton title="Allow for this chat" kind="secondary" busy={phase === 'session' && SENDING} disabled={off || !!ask.waits} onPress={() => reply('allow', undefined, undefined, 'session')} />
      ) : null}
      <Buttons phase={phase}>
        <View layout={{ flex: 1 }}>
          <PillButton title="Allow" kind="primary" busy={phase === 'allow' && SENDING} disabled={off || !!ask.waits} onPress={() => reply('allow')} />
        </View>
        <View layout={{ flex: 1 }}>
          <PillButton title="Deny" kind="secondary" busy={phase === 'deny' && SENDING} disabled={refuseOff} onPress={() => reply('deny', undefined, draft.note)} />
        </View>
      </Buttons>
    </>
  )
}

function Consent({ ask, reply, off, phase, openInBrowser }: CardProps & { ask: SecretAsk; openInBrowser: () => void }) {
  const paths = useMemo(() => (ask.paths.length ? <Command text={ask.paths.join('\n')} /> : null), [ask.paths])
  const command = useMemo(() => (ask.command ? <Command text={ask.command} /> : null), [ask.command])
  return (
    <>
      {ask.note ? <Text {...type.callout} color={color.text}>{ask.note}</Text> : null}
      {paths}
      {command && paths ? <Text {...type.sub} color={color.dim}>The whole command:</Text> : null}
      {command}
      {ask.where ? <Text {...type.sub} color={color.dim}>{ask.where}</Text> : null}
      <Buttons phase={phase}>
        <View layout={{ flex: 1 }}>
          {ask.asks === 'yes' ? (
            <PillButton title="Allow" kind="danger" busy={phase === 'allow' && SENDING} disabled={off} onPress={() => reply('allow')} />
          ) : (
            <PillButton title="Open in browser" kind="secondary" onPress={openInBrowser} />
          )}
        </View>
        <View layout={{ flex: 1 }}>
          <PillButton title="Decline" kind="secondary" busy={phase === 'deny' && SENDING} disabled={off} onPress={() => reply('deny')} />
        </View>
      </Buttons>
    </>
  )
}

function Secret({ ask, reply, off, phase }: CardProps & { ask: SecretAsk }) {
  const input = useRef<TextInputRef>(null)
  const [value, setValue] = useState('')
  const [shown, setShown] = useState(false)
  const [all, setAll] = useState(ask.all ?? false)
  const [used, setUsed] = useState<string>()
  const save = (use?: string) => {
    setUsed(use)
    reply('allow', undefined, use ? undefined : value, all ? 'all' : undefined, use)
  }
  const command = useMemo(() => (ask.command ? <Command text={ask.command} /> : null), [ask.command])
  useEffect(() => {
    if (phase !== 'answered' && phase !== 'closed') return
    input.current?.setText('')
    setValue('')
    setShown(false)
  }, [phase])
  return (
    <>
      {command}
      {ask.note ? <Text {...type.callout} color={color.text}>{ask.note}</Text> : null}
      {ask.where ? <Text {...type.sub} color={color.dim}>{ask.where}</Text> : null}
      {ask.others.map(({ project, name }) => (
        <PillButton key={project} title={`Use the one from ${name}`} kind="secondary" busy={phase === 'allow' && used === project && SENDING} disabled={off} onPress={() => save(project)} />
      ))}
      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View layout={{ flex: 1 }}>
          <Field ref={input} masked={!shown} placeholder={ask.asks === 'password' ? 'sudo password' : 'Value'} disabled={phase !== 'open'} onTextChanged={setValue} />
        </View>
        <PillButton title={shown ? 'Hide' : 'Show'} kind="ghost" size={44} onPress={() => setShown(!shown)} />
      </View>
      {ask.all === null ? null : <Option label="Use in all my projects" chosen={all} off={off} onPick={() => setAll(!all)} />}
      <Buttons phase={phase}>
        <View layout={{ flex: 1 }}>
          <PillButton title={ask.asks === 'password' ? 'Send' : 'Save'} kind="primary" busy={phase === 'allow' && !used && SENDING} disabled={off || !value} onPress={() => save()} />
        </View>
        <View layout={{ flex: 1 }}>
          <PillButton title="Decline" kind="secondary" busy={phase === 'deny' && SENDING} disabled={off} onPress={() => reply('deny')} />
        </View>
      </Buttons>
    </>
  )
}

function PlanText({ ask, actions }: { ask: PlanAsk; actions: RowActions }) {
  if (ask.waits) return <Waits why={ask.waits} what="" />
  return (
    <View layout={{ gap: space.sm }}>
      {ask.plan ? null : <Text {...type.callout} color={color.text}>{ask.instead}</Text>}
      {blocksOf(ask.plan, true).map((block, i) => <BlockView key={i} id={`${ask.rid}:${i}`} block={block} actions={actions} whole />)}
    </View>
  )
}

function Plan({ ask, draft, change, reply, off, refuseOff, phase, actions }: CardProps & { ask: PlanAsk; actions: RowActions }) {
  const plan = useMemo(() => <PlanText ask={ask} actions={actions} />, [ask, actions])
  return (
    <>
      {plan}
      <Field multiline placeholder="What to change (optional)" defaultValue={draft.note} onTextChanged={note => change({ ...draft, note })} />
      <Buttons phase={phase}>
        <View layout={{ flex: 5 }}>
          <PillButton title="Approve and start" kind="primary" size={44} busy={phase === 'allow' && SENDING} disabled={off || !!ask.waits} onPress={() => reply('allow')} />
        </View>
        <View layout={{ flex: 4 }}>
          <PillButton title="Keep planning" kind="secondary" size={44} busy={phase === 'deny' && SENDING} disabled={refuseOff} onPress={() => reply('deny', undefined, draft.note)} />
        </View>
      </Buttons>
    </>
  )
}

function Option({ label, description, chosen, off, onPick }: { label: string; description?: string | null; chosen: boolean; off: boolean; onPick: () => void }) {
  return (
    <Accessible label={[label, description].filter(Boolean).join(', ')} role="button" disabled={off} selected={chosen} ripple={color.ripple} style={{ cornerRadius: radius.lg }}>
      <Press
        onTap={off ? undefined : onPick}
        style={{ background: chosen ? color.accentSoft : color.fill, borderColor: chosen && !off ? color.accent : color.line2, cornerRadius: radius.lg }}
        layout={{ minHeight: 60, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}
      >
        <View layout={{ flex: 1 }}>
          <Text {...type.body} fontWeight={weight('semibold')} color={off ? color.dim : color.text}>{label}</Text>
          {description ? <Text {...type.sub} color={off ? color.dim : color.muted}>{description}</Text> : null}
        </View>
        <View layout={{ width: 20, height: 20 }}>
          {chosen ? <Icon name="check" size={20} color={off ? color.off : color.accent} /> : null}
        </View>
      </Press>
    </Accessible>
  )
}

function Options({ question, place, pick, off, onPick, onOther }: { question: Question; place: string | null; pick: Pick | undefined; off: boolean; onPick: (label: string) => void; onOther: (text: string) => void }) {
  return (
    <View layout={{ gap: space.sm }}>
      <View layout={{ gap: space.xs }}>
        {place ? <SectionLabel title={place} inset={0} /> : null}
        {question.header ? <Text {...type.sub} color={color.dim}>{shownText(question.header)}</Text> : null}
        <Text {...type.headline} color={color.text}>{shownText(question.question)}</Text>
        {question.multiSelect ? <Text {...type.sub} color={color.dim}>Choose one or more</Text> : null}
      </View>
      {question.options.map(({ label, description }) => (
        <Option key={label} label={shownText(label)} description={description && shownText(description)} chosen={pick?.picked.includes(label) ?? false} off={off} onPick={() => onPick(label)} />
      ))}
      <Field multiline placeholder="Your own answer" defaultValue={pick?.other ?? ''} onTextChanged={onOther} />
    </View>
  )
}

function Skip({ off, busy, onPress }: { off: boolean; busy: boolean; onPress: () => void }) {
  return (
    <Accessible label={busy ? SENDING : 'Skip'} role="button" disabled={off} ripple={color.ripple} style={{ cornerRadius: BUTTON / 2 }}>
      <Press onTap={off ? undefined : onPress} layout={{ minHeight: BUTTON, minWidth: type.capsule.fontSize * 6.5, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' }}>
        <Text {...type.capsule} color={off ? color.off : color.muted} numberOfLines={1} iosRenderer="core-text">{busy ? SENDING : 'Skip'}</Text>
      </Press>
    </Accessible>
  )
}

function Questions({ ask, draft, change, reply, off, phase }: CardProps & { ask: QuestionAsk }) {
  const { questions } = ask
  const withPick = (at: number, pick: Pick) => questions.map((_, i) => (i === at ? pick : draft.picks[i] ?? { picked: [], other: '' }))
  const answers = answersOf(questions, draft.picks)
  const choose = (question: Question, at: number, label: string) => {
    const picks = withPick(at, togglePick(question, draft.picks[at], label))
    BDChrome.haptic('light')
    change({ ...draft, picks })
    if (answersInstantly(questions) && !picks[at]?.other.trim() && picks[at]?.picked.length) reply('allow', answersOf(questions, picks))
  }
  return (
    <>
      {questions.map((question, i) => (
        <Options
          key={i}
          question={question}
          place={questions.length > 1 ? `${i + 1} of ${questions.length}` : null}
          pick={draft.picks[i]}
          off={off}
          onPick={label => choose(question, i, label)}
          onOther={other => change({ ...draft, picks: withPick(i, { picked: draft.picks[i]?.picked ?? [], other }) })}
        />
      ))}
      <Buttons phase={phase}>
        <View layout={{ flex: 1 }}>
          <PillButton
            title={questions.length > 1 ? 'Send answers' : 'Send answer'}
            kind="primary"
            busy={phase === 'allow' && SENDING}
            disabled={off || !answersReady(questions, answers)}
            onPress={() => reply('allow', answers)}
          />
        </View>
        <Skip off={off} busy={phase === 'deny'} onPress={() => reply('deny')} />
      </Buttons>
    </>
  )
}

function Card({ data: { ask, enabled, refusable }, asks, actions }: { data: AskRow; asks: AskActions; actions: RowActions }) {
  const [draft, setDraft] = useState(() => asks.draft(ask.rid))
  const [phase, setPhase] = useState<Phase>('open')
  const [error, setError] = useState('')
  const [fresh, setFresh] = useState(true)
  const locked = useRef(false)
  const { tint } = looks[ask.kind]
  const answerable = ask.kind !== 'problem'

  useEffect(() => {
    const timer = setTimeout(() => setFresh(false), ASK_GAP_MS)
    locked.current = false
    return () => {
      clearTimeout(timer)
      locked.current = true
    }
  }, [])

  useEffect(() => {
    const id = `${ask.rid}:${ask.at}`
    if (ask.kind !== 'permission' || !enabled || warned.has(id)) return
    warned.add(id)
    BDChrome.haptic('warning')
  }, [ask, enabled])

  const change = (next: AskDraft) => {
    setDraft(next)
    asks.setDraft(ask.rid, next)
  }
  const reply: Reply = async (decision, answers, message, scope, use) => {
    if (locked.current) return
    locked.current = true
    setPhase(scope === 'session' ? scope : decision)
    setError('')
    const result = await asks.answer(ask.rid, decision, answers, message, scope, use)
    if (result.ok) {
      BDChrome.haptic('success')
      setPhase('answered')
      return
    }
    locked.current = result.reason === 'already-answered' || result.reason === 'gone'
    setPhase(locked.current ? 'closed' : 'open')
    setError(result.error)
  }
  const closed = fresh || phase !== 'open'
  const card = { draft, change, reply, off: !enabled || closed, refuseOff: !refusable || closed, phase }
  const refuseOnly = refusable && (ask.kind === 'permission' || ask.kind === 'plan') && !!(ask.waits || error)
  const waiting = answerable && !enabled && phase === 'open' && !refuseOnly
  const note = waiting ? 'Still connecting, try again in a moment' : error

  return (
    <View style={{ background: color.surface, borderColor: color.line2, cornerRadius: radius.card }} layout={{ borderWidth: 1 }}>
      <View
        isUserInteractionEnabled={false}
        style={{ background: { type: 'linear-gradient', colors: [`${tint}00`, tint, tint, `${tint}00`], locations: [0, 0.25, 0.75, 1], start: { x: 0, y: 0.5 }, end: { x: 1, y: 0.5 } } }}
        layout={{ position: 'absolute', top: -1, left: radius.card, right: radius.card, height: 2 }}
      />
      <View layout={{ paddingTop: 14, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md }}>
        <Header ask={ask} />
        {ask.kind === 'permission' ? <Permission ask={ask} {...card} /> : null}
        {ask.kind === 'plan' ? <Plan ask={ask} actions={actions} {...card} /> : null}
        {ask.kind === 'question' ? <Questions ask={ask} {...card} /> : null}
        {ask.kind === 'secret' && (ask.asks === 'value' || ask.asks === 'password') ? <Secret ask={ask} {...card} /> : null}
        {ask.kind === 'secret' && (ask.asks === 'yes' || !ask.asks) ? <Consent ask={ask} openInBrowser={asks.openInBrowser} {...card} /> : null}
        {answerable ? null : (
          <>
            <Text {...type.body} color={color.text}>{ask.what}</Text>
            <PillButton title="Open in browser" kind="secondary" icon="ext" onPress={asks.openInBrowser} />
          </>
        )}
        {note ? (
          <Accessible label={note} role="text">
            <Text {...type.sub} color={waiting ? color.muted : color.red}>{note}</Text>
          </Accessible>
        ) : null}
      </View>
    </View>
  )
}

export function Ask(props: { data: AskRow; asks: AskActions; actions: RowActions }) {
  return <Card key={JSON.stringify(props.data.ask)} {...props} />
}
