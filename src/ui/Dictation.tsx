import { useEffect, useState, useSyncExternalStore } from 'react'
import { BDChrome, Wave } from 'app-bdchrome'
import { Text, View } from 'nitro-ui-renderer'
import { isSpeech, languageName, type Dictation } from '../core/dictation'
import { Appear, PillButton, RoundButton, useNow } from './kit'
import { color, space, type, weight } from './rows/tokens'

const WAVE_HEIGHT = 72
const SAMPLE = 60
const TICK = 250

const useDictation = (dictation: Dictation) => useSyncExternalStore(dictation.subscribe, dictation.state)

const clock = (ms: number) => {
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function Line({ text, tint = color.muted }: { text: string; tint?: string }) {
  return (
    <View layout={{ flex: 1 }}>
      <Text {...type.sub} color={tint} numberOfLines={2}>{text}</Text>
    </View>
  )
}

export const useListening = (dictation: Dictation) => {
  const { phase } = useDictation(dictation)
  return phase === 'starting' || phase === 'recording'
}

export function MicButton({ dictation }: { dictation: Dictation }) {
  return <RoundButton icon="mic" label="Dictate" tint={color.muted} onPress={() => void dictation.start()} />
}

export function VoicePanel({ dictation }: { dictation: Dictation }) {
  const { phase, startedAt, note } = useDictation(dictation)
  const [level, setLevel] = useState(0)
  const [heard, setHeard] = useState(false)
  const now = useNow(TICK, startedAt !== null, startedAt)
  useEffect(() => {
    const timer = setInterval(() => {
      const next = dictation.level()
      setLevel(next)
      if (startedAt !== null && isSpeech(next, Date.now() - startedAt)) setHeard(true)
    }, SAMPLE)
    return () => clearInterval(timer)
  }, [dictation, startedAt])
  useEffect(() => {
    if (phase === 'recording') BDChrome.haptic('success')
  }, [phase])
  const words = phase === 'starting' ? 'Starting mic…' : heard ? 'Listening' : 'Ready, start talking'
  return (
    <Appear>
      <Wave color={color.cyan} level={level} layout={{ height: WAVE_HEIGHT, marginTop: space.sm }} />
      <View layout={{ flexDirection: 'row', alignItems: 'center' }}>
        <RoundButton icon="x" label="Cancel recording" tint={color.muted} fill={color.panel} onPress={dictation.discard} />
        <View layout={{ flex: 1, alignItems: 'center' }}>
          <Text {...type.sub} fontWeight={weight('semibold')} color={color.text} numberOfLines={1} iosRenderer="core-text">{words}</Text>
          <Text {...type.caption} color={color.muted} numberOfLines={1} iosRenderer="core-text">{note ?? clock(startedAt === null ? 0 : Math.max(0, now - startedAt))}</Text>
        </View>
        <RoundButton icon="check" label="Done" tint={color.onPrimary} fill={color.primary} onPress={() => void dictation.stop()} />
      </View>
    </Appear>
  )
}

export function DictationBar({ dictation }: { dictation: Dictation }) {
  const { phase, error, canRetry, redo } = useDictation(dictation)
  useEffect(() => () => void dictation.interrupt(), [dictation])
  if (phase === 'starting' || phase === 'recording' || (phase === 'idle' && error === null && !redo)) return null
  return (
    <Appear>
      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.xs }}>
        {phase === 'transcribing' && <Line text="Writing it down…" />}
        {phase === 'kept' && <Line text={error ?? 'Recording kept'} tint={color.amber} />}
        {phase === 'idle' && error !== null && <Line text={error} />}
        {phase === 'kept' && canRetry && <PillButton title="Try again" kind="primary" size={36} onPress={() => void dictation.retry()} />}
        {phase === 'kept' && <PillButton title="Discard" kind="secondary" size={36} onPress={dictation.discard} />}
        {phase === 'idle' && redo && <Line text={`Was that ${languageName(redo)}?`} />}
        {phase === 'idle' && redo && <PillButton title="Redo" kind="primary" size={36} onPress={() => void dictation.redo()} />}
        {phase === 'idle' && redo && <PillButton title="Dismiss" kind="secondary" size={36} onPress={dictation.discard} />}
      </View>
    </Appear>
  )
}
