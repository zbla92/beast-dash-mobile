import { useLayoutEffect, useMemo, useRef } from 'react'
import { Accessible, BDChrome } from 'app-bdchrome'
import { GestureRecognizerState, PanGestureRecognizer, Text, useViewSize, View, type ViewRef, type ViewSpec } from 'nitro-ui-renderer'
import { Press } from './rows/parts'
import { accountTint, weight } from './rows/tokens'
import { color, motion, radius, space, type } from './theme'
import { LimitMeter, type LimitData } from './Usage'

const DIM = 0.5
const PULL = 0.25
const FLING_SECONDS = 0.15
const DOT = 8
const DOT_TOUCH = 32

export type AccountData = { account: string; name: string; plan: string; meters: LimitData[]; error: string; dim: boolean }
export type LimitCardsData = { accounts: AccountData[]; page: number; setPage: (page: number) => void }

export function pageOffset(from: number, dx: number, width: number, count: number): number {
  const x = from + dx
  const end = -(count - 1) * width
  return x > 0 ? x * PULL : x < end ? end + (x - end) * PULL : x
}

export function pageAfter(page: number, dx: number, velocity: number, width: number, count: number): number {
  const moved = dx + velocity * FLING_SECONDS
  const next = moved < -width / 2 ? page + 1 : moved > width / 2 ? page - 1 : page
  return Math.min(count - 1, Math.max(0, next))
}

function Card({ account, name, plan, meters, error, dim }: AccountData) {
  const tint = accountTint(account)
  return (
    <View style={{ background: color.surface, cornerRadius: radius.card, opacity: dim ? DIM : 1 }} layout={{ flexGrow: 1, overflow: 'hidden' }}>
      <View style={{ background: `${tint}1f`, borderColor: `${tint}59`, cornerRadius: radius.card }} layout={{ flexGrow: 1, borderWidth: 1, padding: space.lg, gap: space.md }}>
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Text {...type.rowTitle} color={tint} numberOfLines={1} iosRenderer="core-text" layout={{ flex: 1 }}>{name}</Text>
          {plan ? <Text {...type.sub} color={color.muted} numberOfLines={1} iosRenderer="core-text">{plan}</Text> : null}
        </View>
        {meters.map((meter) => <LimitMeter key={meter.label} {...meter} />)}
        {error ? <Text {...type.sub} fontWeight={weight('regular')} color={color.red}>{error}</Text> : null}
      </View>
    </View>
  )
}

export function LimitCards({ accounts, page, setPage }: LimitCardsData) {
  const { ref, size } = useViewSize()
  const width = size?.width ?? 0
  const count = accounts.length
  const strip = useRef<ViewRef>(null)
  const goal = useRef<number | null>(null)
  const spring = useRef<ReturnType<ViewSpec['animateSpring']> | null>(null)
  const pan = useMemo(() => new PanGestureRecognizer(), [])
  const jump = (x: number) => {
    spring.current?.stopAnimation(true)
    spring.current = null
    strip.current?.setTranslation(x, 0, 0)
  }
  const settle = (x: number) => {
    goal.current = x
    if (BDChrome.reduceMotion() || !strip.current) {
      jump(x)
      return
    }
    spring.current?.stopAnimation(true)
    spring.current = strip.current.animateSpring(motion.spring, 1, () => strip.current?.setTranslation(x, 0, 0))
    spring.current.startAnimation()
  }
  const go = (next: number) => {
    settle(-next * width)
    if (next === page) return
    BDChrome.haptic('light')
    setPage(next)
  }
  pan.gestureRecognizerShouldBegin = (_, view) => {
    const { x, y } = pan.velocity(view)
    return count > 1 && width > 0 && Math.abs(x) > Math.abs(y)
  }
  pan.onPan = ({ state }, view) => {
    const dx = pan.translation(view).x
    if (state === GestureRecognizerState.Began || state === GestureRecognizerState.Changed) {
      jump(pageOffset(-page * width, dx, width, count))
      return
    }
    go(state === GestureRecognizerState.Ended ? pageAfter(page, dx, pan.velocity(view).x, width, count) : page)
  }
  useLayoutEffect(() => {
    const x = -page * width
    if (goal.current === x) return
    goal.current = x
    jump(x)
  }, [page, width])
  return (
    <View layout={{ paddingTop: space.lg }}>
      <View ref={ref} gestureRecognizers={[pan]} layout={{ overflow: 'hidden' }}>
        <View ref={strip} layout={{ flexDirection: 'row', alignItems: 'stretch' }}>
          {accounts.map((one) => (
            <View key={one.account} layout={{ width: '100%', flexShrink: 0, paddingHorizontal: space.md }}>
              <Card {...one} />
            </View>
          ))}
        </View>
      </View>
      {count > 1 && (
        <View layout={{ flexDirection: 'row', justifyContent: 'center' }}>
          {accounts.map(({ account, name }, i) => (
            <Accessible key={account} label={`${name} limits`} role="button" selected={i === page}>
              <Press onTap={() => go(i)} layout={{ height: DOT_TOUCH, minWidth: DOT_TOUCH, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ background: i === page ? accountTint(account) : color.off, cornerRadius: radius.pill }} layout={{ width: i === page ? DOT * 2.5 : DOT, height: DOT }} />
              </Press>
            </Accessible>
          ))}
        </View>
      )}
    </View>
  )
}
