import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from 'react'
import { BDChrome } from 'app-bdchrome'
import { AnimationCurve, Application, Image, Text, View, type ViewRef } from 'nitro-ui-renderer'
import askMark from '../assets/icons/sig-ask-mark.png'
import askOpen from '../assets/icons/sig-ask-open.png'
import ask from '../assets/icons/sig-ask.png'
import bangMark from '../assets/icons/sig-bang-mark.png'
import bang from '../assets/icons/sig-bang.png'
import bars from '../assets/icons/sig-bars.png'
import check from '../assets/icons/sig-check.png'
import quiet from '../assets/icons/sig-quiet.png'
import ring from '../assets/icons/sig-ring.png'
import triMark from '../assets/icons/sig-tri-mark.png'
import triOpen from '../assets/icons/sig-tri-open.png'
import tri from '../assets/icons/sig-tri.png'
import { toneTint, type Signal } from './next'
import { weight } from './rows/tokens'
import { color, radius, type } from './theme'

type Drawn = Exclude<Signal['shape'], 'dots' | 'none'>
type Art = { base: typeof bang; mark?: typeof bang; ink?: string }

const filled: Record<Drawn, Art> = {
  bang: { base: bang, mark: bangMark, ink: color.onOrange },
  tri: { base: tri, mark: triMark, ink: '#1d0605' },
  bars: { base: bars },
  ask: { base: ask, mark: askMark, ink: color.onAmber },
  check: { base: check },
  dash: { base: quiet },
  ring: { base: ring },
}
const outlined: Partial<Record<Drawn, Art>> = { tri: { base: triOpen }, ask: { base: askOpen } }

const DOT_CYCLE = 1200
const DOT_DELAY = 160
const DOT_HALF = 360
const DOT_REST = 0.25
const DOT_STILL = 0.35
const DOT_LIFT = -1.5

export function Glyph({ shape, fill, tint, size }: { shape: Drawn; fill: boolean; tint: string; size: number }) {
  const { base, mark, ink } = (fill ? undefined : outlined[shape]) ?? filled[shape]
  const box = { width: size, height: size }
  return (
    <View layout={box}>
      <Image image={base} resizeMode="contain" style={{ tintColor: tint }} layout={box} />
      {mark !== undefined && <Image image={mark} resizeMode="contain" style={{ tintColor: ink }} layout={{ position: 'absolute', ...box }} />}
    </View>
  )
}

export const Shown = createContext(true)

const watchApp = (changed: () => void) => {
  const subscription = Application.addOnStateChangedListener(changed)
  return subscription.remove
}
const isAppAway = () => Application.state === 'background'

export const useAway = () => useSyncExternalStore(watchApp, isAppAway)

export function Dots({ tint, size, still }: { tint: string; size: number; still: boolean }) {
  const dots = useRef<(ViewRef | null)[]>([])
  const shown = useContext(Shown)
  const away = useAway()
  const held = still || !shown || away || BDChrome.reduceMotion()
  useEffect(() => {
    const move = (dot: ViewRef | null | undefined, opacity: number, lift: number) =>
      dot?.animate(DOT_HALF / 1000, AnimationCurve.EaseInOut, () => {
        dot.opacity = opacity
        dot.setTranslation(0, lift, 0)
      }).startAnimation()
    const rest = () => dots.current.forEach((dot, i) => {
      if (!dot) return
      dot.opacity = held ? (i === 1 ? 1 : DOT_STILL) : DOT_REST
      dot.setTranslation(0, held && i === 1 ? DOT_LIFT : 0, 0)
    })
    rest()
    if (held) return
    let timers: ReturnType<typeof setTimeout>[] = []
    const bounce = () => {
      timers = [0, 1, 2].flatMap((i) => [
        setTimeout(() => move(dots.current[i], 1, DOT_LIFT), i * DOT_DELAY),
        setTimeout(() => move(dots.current[i], DOT_REST, 0), i * DOT_DELAY + DOT_HALF),
      ])
    }
    bounce()
    const loop = setInterval(bounce, DOT_CYCLE)
    return () => {
      clearInterval(loop)
      timers.forEach(clearTimeout)
    }
  }, [held])
  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', gap: size - 2, height: size + 4 }}>
      {[0, 1, 2].map((i) => (
        <View key={i} ref={(dot) => { dots.current[i] = dot }} style={{ background: tint, cornerRadius: radius.pill }} layout={{ width: size, height: size }} />
      ))}
    </View>
  )
}

export function Mark({ sig, size, dot, still }: { sig: Pick<Signal, 'shape' | 'fill' | 'tone'>; size: number; dot: number; still: boolean }) {
  if (sig.shape === 'none') return null
  if (sig.shape === 'dots') return <Dots tint={toneTint[sig.tone]} size={dot} still={still} />
  return <Glyph shape={sig.shape} fill={sig.fill} tint={toneTint[sig.tone]} size={size} />
}

export function CpuChip({ text, hot }: { text: string; hot: boolean }) {
  return (
    <View style={{ background: hot ? color.text : undefined, borderColor: hot ? color.text : color.line2, cornerRadius: radius.tag }} layout={{ borderWidth: 1, paddingHorizontal: 5, justifyContent: 'center', flexShrink: 0 }}>
      <Text {...type.monoXs} fontWeight={weight('bold')} color={hot ? color.bg : color.muted} numberOfLines={1} iosRenderer="core-text">{text}</Text>
    </View>
  )
}
