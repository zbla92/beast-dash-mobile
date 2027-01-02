import { Children, createContext, isValidElement, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react'
import { Accessible, BDChrome } from 'app-bdchrome'
import { RichText } from 'app-bdtext'
import { Platform } from 'nitro-ui-core'
import { isLiquidGlassSupported, LiquidGlassContainerView, LiquidGlassView } from 'nitro-ui-glass'
import {
  AnimationCurve, GestureRecognizerState, Image, LongPressGestureRecognizer, TapGestureRecognizer, Text, TextInput, useKeyboardInset, useSafeAreaInsets, useViewSize, View,
  type TextInputRef, type ViewProps, type ViewRef, type ViewSpec,
} from 'nitro-ui-renderer'
import type { Image as Picture } from 'nitro-ui-renderer/hybrids'
import mark from '../assets/mark.png'
import type { Ctx, Link, Project } from '../core/contract'
import SHARED_CHAT from '../core/shared-chat.cjs'
import { ctxLevel, ctxMark, ctxPct, fmtTok } from '../core/context'
import { iconOf, NO_ICONS, type Icons } from '../core/icons'
import { isBlocked, isLit, linkWords } from './chatChrome'
import { icons, type IconName } from './icons'
import { ContextLine } from './Meter'
import { toneTint, type Signal } from './next'
import { Press } from './rows/parts'
import { color, MONO_ADVANCE, motion, orgColor, radius, space, techGlyph, textScale, TOUCH, type, weight } from './rows/tokens'
import { Glyph, Mark } from './signal'

type Shape = 'circle' | 'capsule' | 'composer' | 'dock'
type Layout = ViewProps['layout']

const android = Platform.OS === 'android'

export const TOP_INSET = TOUCH + 14
export const TITLE_INSET = TOP_INSET + 16

const glass = isLiquidGlassSupported && !BDChrome.reduceTransparency()
const shadows = !android || BDChrome.osVersion() >= 31

const shadow = (alpha: number) => (shadows ? [{ offsetX: 0, offsetY: 8, blurRadius: 24, color: `rgba(0,0,0,${alpha})` }] : [])

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))

const mix = (top: string, bottom: string, share: number) => {
  const under = channels(bottom)
  return `#${channels(top).map((value, i) => Math.round(value * share + under[i]! * (1 - share)).toString(16).padStart(2, '0')).join('')}`
}

const faded = (alpha: number, of: string = color.bg) => `rgba(${channels(of).join(',')},${alpha})`

const cornerOf = (shape: Shape) => (shape === 'composer' ? radius.composer : android ? radius.input : shape === 'dock' ? radius.sheet : TOUCH / 2)

const PRESS_SLIDE = 24

function usePress(onPress: (() => void) | undefined, scales: boolean) {
  const tap = useMemo(() => new TapGestureRecognizer(), [])
  const press = useMemo(() => {
    const recognizer = new LongPressGestureRecognizer()
    recognizer.minimumPressDuration = 0
    recognizer.shouldRecognizeSimultaneouslyWith = () => true
    recognizer.onLongPress = ({ state }, view) => {
      if (state === GestureRecognizerState.Changed || (state === GestureRecognizerState.Began && BDChrome.reduceMotion())) return
      const to = state === GestureRecognizerState.Began ? motion.pressScale : 1
      view.animateSpring(motion.spring, motion.damping, () => view.setScale(to, to, 1)).startAnimation()
    }
    return recognizer
  }, [])
  const hold = useMemo(() => {
    const recognizer = new LongPressGestureRecognizer()
    recognizer.minimumPressDuration = 0
    recognizer.shouldRecognizeSimultaneouslyWith = () => true
    return recognizer
  }, [])
  const start = useRef({ x: 0, y: 0, left: 0, top: 0 })
  const tapped = useRef(false)
  tap.onTap = () => {
    tapped.current = true
    onPress?.()
  }
  // Android drops a tap that lasts over 400 ms or slides 8 dp, and a thumb does both.
  hold.onLongPress = ({ state }, view) => {
    if (state === GestureRecognizerState.Changed) return
    if (state !== GestureRecognizerState.Began) {
      const counted = tapped.current
      tapped.current = false
      if (counted || state !== GestureRecognizerState.Ended) return
    }
    const { x, y } = hold.location(view)
    const { x: left, y: top } = view.getFrameInWindow()
    if (state === GestureRecognizerState.Began) {
      start.current = { x, y, left, top }
      return
    }
    const scrolled = Math.hypot(left - start.current.left, top - start.current.top) > 1
    if (!scrolled && Math.hypot(x - start.current.x, y - start.current.y) <= PRESS_SLIDE) onPress?.()
  }
  if (!onPress) return []
  if (android) return [tap, hold]
  return scales ? [tap, press] : [tap]
}

export function Icon({ name, size, color: tint }: { name: IconName; size: number; color: string }) {
  return <Image image={icons[android && name === 'back' ? 'arrow-left' : name]} resizeMode="contain" style={{ tintColor: tint }} layout={{ width: size, height: size }} />
}

export function RoundButton({ icon, label, onPress, onHold, tint = color.text, fill, selected, disabled }: { icon: IconName; label: string; onPress: () => void; onHold?: () => void; tint?: string; fill?: string; selected?: boolean; disabled?: boolean }) {
  return (
    <Accessible label={label} role="button" selected={selected} disabled={disabled} ripple={color.ripple} style={{ cornerRadius: TOUCH / 2 }}>
      <Press onTap={onPress} onHold={onHold} layout={{ width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ background: fill, cornerRadius: radius.pill }} layout={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={18} color={tint} />
        </View>
      </Press>
    </Accessible>
  )
}

export function useCopied() {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  return [copied, setCopied] as const
}

export function useNow(every: number, running = true, since?: number | null): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(timer)
  }, [every, running, since])
  return now
}

export function Appear({ children }: { children: ReactNode }) {
  const ref = useRef<ViewRef>(null)
  useLayoutEffect(() => {
    const view = ref.current
    if (!view) return
    view.opacity = 0
    if (!BDChrome.reduceMotion()) view.setScale(motion.appearScale, motion.appearScale, 1)
    const show = () => {
      view.opacity = 1
      view.setScale(1, 1, 1)
    }
    const animator = android ? view.animate(motion.appear, AnimationCurve.EaseOut, show) : view.animateSpring(motion.spring, motion.damping, show)
    animator.startAnimation()
  }, [])
  return <View ref={ref}>{children}</View>
}

export function Float({ shape, children, layout, onPress }: { shape: Shape; children?: ReactNode; layout?: Layout; onPress?: () => void }) {
  const gestures = usePress(onPress, !glass)
  const cornerRadius = cornerOf(shape)
  const composer = shape === 'composer'
  const content: Layout = {
    minHeight: composer ? 52 : TOUCH,
    ...(shape === 'circle' ? { width: TOUCH, height: TOUCH } : {}),
    ...(composer ? {} : { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }),
    ...layout,
  }
  return (
    <View gestureRecognizers={gestures} style={{ cornerRadius, boxShadow: shadow(glass ? 0.35 : 0.45) }}>
      {!glass ? (
        <View style={{ background: color.surface2, borderColor: color.edge, cornerRadius }} layout={{ ...content, borderWidth: 1 }}>{children}</View>
      ) : composer ? (
        <View layout={content}>
          <View style={{ background: faded(0.45, color.surface), cornerRadius }} layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} />
          <LiquidGlassView tintColor={faded(0.35, color.surface)} style={{ cornerRadius }} layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} />
          {children}
        </View>
      ) : (
        <LiquidGlassView interactive={onPress !== undefined} style={{ cornerRadius }} layout={content}>{children}</LiquidGlassView>
      )}
    </View>
  )
}

export function TopFade() {
  const { top } = useSafeAreaInsets()
  const height = top + 86
  const alphas = glass ? [0.97, 0.94, 0.72, 0] : [1, 1, 0.86, 0]
  return (
    <View
      isUserInteractionEnabled={false}
      style={{ background: { type: 'linear-gradient', colors: alphas.map((alpha) => faded(alpha)), locations: [0, top / height, (top + 52) / height, 1] } }}
      layout={{ position: 'absolute', top: 0, left: 0, right: 0, height }}
    />
  )
}

export function BottomFade() {
  return (
    <View
      isUserInteractionEnabled={false}
      style={{ background: { type: 'linear-gradient', colors: [faded(0), faded(0.92), faded(0.92)], locations: [0, 0.72, 1] } }}
      layout={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 150 }}
    />
  )
}

export function TopItems({ children }: { children: ReactNode }) {
  const safe = useSafeAreaInsets()
  const row: Layout = { position: 'absolute', top: safe.top + space.xs, left: safe.left + space.md, right: safe.right + space.md, flexDirection: 'row', alignItems: 'center', gap: space.sm }
  return (
    <>
      <TopFade />
      {glass ? (
        <LiquidGlassContainerView spacing={space.xs} layout={row}>{children}</LiquidGlassContainerView>
      ) : (
        <View layout={row}>{children}</View>
      )}
    </>
  )
}

export function IconButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Accessible label={label} role="button" ripple={color.ripple} style={{ cornerRadius: cornerOf('circle') }}>
      <Float shape="circle" onPress={onPress}>
        <Icon name={icon} size={20} color={color.text} />
      </Float>
    </Accessible>
  )
}

const avatarSizes = { 36: { corner: 10, glyph: 13 }, 32: { corner: 9, glyph: 12 }, 28: { corner: 8, glyph: 11 } }

export const IconsContext = createContext<Icons<Picture>>(NO_ICONS)

export function Avatar({ project, size, live }: { project: Project | null | undefined; size: 36 | 32 | 28; live: boolean }) {
  const store = useContext(IconsContext)
  const url = iconOf(project) ?? undefined
  const image = useSyncExternalStore(store.subscribe, () => store.get(url))
  const tint = live ? orgColor(project?.org) : color.dim
  const { corner, glyph } = avatarSizes[size]
  const side = project?.icon ? size - 4 : Math.round(size * 0.56)
  return (
    <View layout={{ width: size, height: size }}>
      <View style={{ background: mix(tint, color.bg, image ? 0.1 : 0.18), cornerRadius: corner, opacity: image && !live ? 0.45 : 1 }} layout={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
        {image ? (
          <Image image={image} recyclingKey={url} resizeMode="contain" style={{ cornerRadius: project?.icon ? corner - 2 : 0 }} layout={{ width: side, height: side }} />
        ) : (
          <Text fontSize={glyph / textScale()} fontWeight={weight('bold')} color={tint} numberOfLines={1} iosRenderer="core-text">{techGlyph(project)}</Text>
        )}
      </View>
    </View>
  )
}

const isUpdating = (link: Link) => link === 'connecting' || link === 'stale'

function linkLook(link: Link, savedAt: number | null) {
  const saved = link !== 'live' && savedAt ? `saved ${new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''
  const blocked = isBlocked(link)
  const spoken = [linkWords[link], saved].filter(Boolean).join(' · ')
  return {
    words: blocked ? linkWords[link] : spoken,
    spoken,
    saved,
    blocked,
    dot: link === 'live' ? color.green : blocked ? color.red : color.muted,
  }
}

function waitWords(link: Link, saved: string, slow: boolean, short = false) {
  if (!slow) return ''
  if (saved) return short ? 'Saved' : saved.replace('s', 'S')
  return link === 'connecting' && !short ? 'Still connecting…' : short ? linkWords.connecting : 'Reconnecting…'
}

const PING = { delay: 400, every: 1800, seconds: 1.2, alpha: 0.45, scale: 2.6 }

function LinkDot({ link, tint, size }: { link: Link; tint: string; size: number }) {
  const halo = useRef<ViewRef>(null)
  const dot = useRef<ViewRef>(null)
  const waited = useRef(false)
  const look = isUpdating(link) ? 'updating' : link
  useLayoutEffect(() => {
    const ring = halo.current
    const arrived = waited.current && look === 'live'
    waited.current = look === 'updating'
    if (!ring || !dot.current) return
    const calm = BDChrome.reduceMotion()
    const shown = look === 'updating' && calm
    const spread = shown ? 1.9 : 1
    ring.opacity = shown ? 0.25 : 0
    ring.setScale(spread, spread, 1)
    if (calm) return
    const send = (alpha: number, seconds: number) => {
      ring.opacity = alpha
      ring.setScale(1, 1, 1)
      ring.animate(seconds, AnimationCurve.EaseOut, () => {
        ring.opacity = 0
        ring.setScale(PING.scale, PING.scale, 1)
      }).startAnimation()
    }
    if (arrived) {
      const core = dot.current
      send(0.5, 0.45)
      core.setScale(1.5, 1.5, 1)
      core.animateSpring(motion.spring, 0.55, () => core.setScale(1, 1, 1)).startAnimation()
    }
    if (look !== 'updating') return
    const ping = () => {
      send(PING.alpha, PING.seconds)
      timer = setTimeout(ping, PING.every)
    }
    let timer = setTimeout(ping, PING.delay)
    return () => clearTimeout(timer)
  }, [look])
  if (link === 'offline') return <Icon name="wifi-off" size={12} color={color.muted} />
  return (
    <View layout={{ width: size, height: size }}>
      <View ref={halo} style={{ background: tint, cornerRadius: radius.pill }} layout={{ position: 'absolute', width: size, height: size }} />
      <View ref={dot} style={{ background: tint, cornerRadius: radius.pill }} layout={{ width: size, height: size }} />
    </View>
  )
}

export function LinkState({ link, savedAt }: { link: Link; savedAt: number | null }) {
  const { words, spoken, blocked, dot } = linkLook(link, savedAt)
  return (
    <Accessible label={spoken} role="text">
      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <LinkDot link={link} tint={dot} size={6} />
        <Text {...type.caption} fontWeight="regular" color={blocked ? color.red : color.muted} numberOfLines={1} iosRenderer="core-text" layout={{ flexShrink: 1 }}>{words}</Text>
      </View>
    </Accessible>
  )
}

const NAME_LENGTH = 18
const SHORTEST_NAME = 4
const LIVE_EMS = 4.2

const METER_FIXED = 45
const SANS_ADVANCE = 0.5
const LEVELS = { ok: color.muted, warn: color.amber, hot: color.red }

export function TitleCapsule({ title, project, runs = null, ctx, link, savedAt, slow = false, removed = false, signal, onSignal, onPress }: { title: string; project: Project | null | undefined; runs?: string | null; ctx?: Ctx | null; link: Link; savedAt: number | null; slow?: boolean; removed?: boolean; signal?: Signal | null; onSignal?: () => void; onPress?: () => void }) {
  const { words, spoken, saved, blocked, dot } = removed ? { words: 'Removed', spoken: 'Removed', saved: '', blocked: false, dot: color.dim } : linkLook(link, savedAt)
  const live = link === 'live' && !removed
  const lit = isLit(link) && !removed
  const full = lit && !slow
  const scale = textScale()
  const { ref, size } = useViewSize()
  const signalTap = useMemo(() => {
    const recognizer = new TapGestureRecognizer()
    recognizer.shouldBeRequiredToFailBy = () => true
    return recognizer
  }, [])
  signalTap.onTap = () => onSignal?.()
  const em = type.capsuleSub.fontSize * scale
  const room = size ? Math.floor((size.width - LIVE_EMS * em) / (em * MONO_ADVANCE)) : NAME_LENGTH
  const most = Math.min(NAME_LENGTH, room)
  const name = room < SHORTEST_NAME ? undefined : project && project.name.length > most ? `${project.name.slice(0, most - 1)}…` : project?.name
  const used = !removed && ctx?.used ? ctx : null
  const pct = used && ctxPct(used)
  const level = LEVELS[ctxLevel(pct)]
  const context = used && `context ${pct === null ? fmtTok(used.used) : `${pct}%`}`
  const count = used ? fmtTok(used.used) : ''
  const line = full && runs ? runs.replace(/medium$/, 'med') : isUpdating(link) && !removed ? waitWords(link, saved, slow) : words
  const shown = full ? signal : null
  const pill = shown && shown.id !== 'rest' ? shown : null
  const now = useNow(shown?.going && shown.since && Date.now() - shown.since < 60_000 ? 1000 : 15_000, Boolean(shown?.since), shown?.since)
  const span = shown?.since ? SHARED_CHAT.spanText(now - shown.since) : ''
  const ago = span && `${span.split(' ')[0]} ago`
  const resets = pill?.id === 'limit' ? /\d{1,2}:\d{2}/.exec(pill.detail)?.[0] : undefined
  const state = pill ? (resets ? `${pill.word} resets ${resets}` : [pill.long, pill.going ? span : ago].filter(Boolean).join(' ')) : ''
  const rested = shown?.id === 'rest' ? ago : ''
  const counted = !size || METER_FIXED + (line.length + count.length + (state || rested).length) * em * SANS_ADVANCE <= size.width
  const meter = used && <ContextLine pct={pct ?? 0} mark={ctxMark(used)} tint={level} width={counted ? 24 : 14} />
  const merged = live && !counted ? meter : null
  const label = [onPress ? 'Menu' : null, title, state || rested, project?.name, runs, context, spoken].filter(Boolean).join(', ')
  return (
    <Accessible label={label} role={onPress ? 'button' : 'text'} ripple={onPress ? color.ripple : undefined} style={{ cornerRadius: cornerOf('capsule') }} layout={{ flex: 1 }}>
      <Float shape="capsule" onPress={onPress} layout={{ gap: 10, paddingLeft: space.sm, paddingRight: space.md }}>
        <Avatar project={project} size={28} live={lit} />
        <View ref={ref} layout={{ flex: 1 }}>
          <Text {...type.capsule} color={color.text} numberOfLines={1} iosRenderer="core-text">{title}</Text>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 5, height: type.capsuleSub.lineHeight * scale + (pill ? 2 : 0), marginLeft: -5, paddingLeft: 5, overflow: 'hidden' }}>
            {pill ? (
              <View gestureRecognizers={[signalTap]} style={{ borderColor: mix(toneTint[pill.tone], color.bg, 0.55), cornerRadius: radius.pill }} layout={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, paddingHorizontal: 6, flexShrink: 0 }}>
                <Mark sig={pill} size={11} dot={3} still={false} />
                <Text {...type.capsuleSub} fontWeight={weight('semibold')} color={toneTint[pill.tone]} numberOfLines={1} iosRenderer="core-text">{state}</Text>
              </View>
            ) : null}
            {rested ? (
              <>
                <Text {...type.capsuleSub} color={color.dim} numberOfLines={1} iosRenderer="core-text">{rested}</Text>
                <Text {...type.capsuleSub} color={color.muted} numberOfLines={1} iosRenderer="core-text">·</Text>
              </>
            ) : null}
            {full && name && !runs && !pill ? (
              <>
                <RichText runs={[{ text: name, code: true }]} size={type.capsuleSub.fontSize} lineHeight={type.capsuleSub.lineHeight} color={color.muted} isUserInteractionEnabled={false} />
                <Text {...type.capsuleSub} color={color.muted} numberOfLines={1} iosRenderer="core-text">·</Text>
              </>
            ) : null}
            {pill ? null : merged ?? <LinkDot link={link} tint={dot} size={6} />}
            <Text {...type.capsuleSub} color={blocked ? color.red : color.muted} numberOfLines={1} iosRenderer="core-text" layout={{ flexShrink: 1 }}>{pill ? (runs ? line : '') : line}</Text>
            {pill && !counted && meter}
            {used && counted && (
              <>
                {meter}
                <Text {...type.capsuleSub} color={level} numberOfLines={1} iosRenderer="core-text">{count}</Text>
              </>
            )}
          </View>
        </View>
        {onPress && <Icon name="chevron-down" size={14} color={color.dim} />}
      </Float>
    </Accessible>
  )
}

export function Logo({ size, corner }: { size: number; corner: number }) {
  return (
    <View style={{ cornerRadius: corner }} layout={{ width: size, height: size, overflow: 'hidden' }}>
      <Image image={mark} resizeMode="cover" layout={{ width: size, height: size }} />
    </View>
  )
}

export function LiveCapsule({ link, savedAt, slow = false, short, mark: marked }: { link: Link; savedAt: number | null; slow?: boolean; short?: boolean; mark?: boolean }) {
  const { words: all, spoken, saved, blocked, dot } = linkLook(link, savedAt)
  const calm = marked ? '' : linkWords[link]
  const words = link === 'live' ? calm : isUpdating(link) ? waitWords(link, saved, slow, short) || calm : short ? linkWords[link] : all
  return (
    <Accessible label={spoken} role="text" style={{ cornerRadius: cornerOf('capsule') }} layout={{ flexShrink: 1 }}>
      <Float shape="capsule" layout={{ gap: space.sm, paddingLeft: marked ? 9 : 14, paddingRight: 14 }}>
        {marked && <Logo size={26} corner={8} />}
        <LinkDot link={link} tint={dot} size={7} />
        {words ? <Text {...type.callout} fontWeight={weight('semibold')} color={blocked ? color.red : color.text} numberOfLines={1} iosRenderer="core-text" layout={{ flexShrink: 1 }}>{words}</Text> : null}
      </Float>
    </Accessible>
  )
}

export function NextCapsule({ count, word, onPress }: { count: number; word?: string; onPress: () => void }) {
  if (count === 0) return null
  return (
    <Accessible label={`Next waiting chat, ${count}`} role="button" ripple={color.ripple} style={{ cornerRadius: cornerOf('capsule') }}>
      <Float shape="capsule" onPress={onPress} layout={{ gap: 6, paddingLeft: 11, paddingRight: space.sm }}>
        <Glyph shape="bang" fill tint={color.orange} size={18} />
        <Text {...type.callout} fontWeight={weight('semibold')} color={color.text} numberOfLines={1} iosRenderer="core-text">{word ? `${count} ${word}` : String(count)}</Text>
        <Icon name="chevron-right" size={14} color={color.text} />
      </Float>
    </Accessible>
  )
}

const buttonLooks = {
  primary: { background: color.primary, ink: color.onPrimary, ring: undefined },
  secondary: { background: color.surface3, ink: color.text, ring: color.line2 },
  ghost: { background: undefined, ink: color.text, ring: color.line2 },
  danger: { background: color.redSoft, ink: color.red, ring: undefined },
}

export function PillButton({ title, kind, size = 52, icon, busy, disabled, onPress }: {
  title: string
  kind: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 56 | 52 | 44 | 36
  icon?: IconName
  busy?: string | false
  disabled?: boolean
  onPress: () => void
}) {
  const off = disabled === true || Boolean(busy)
  const floating = size === 56
  const cornerRadius = floating && android ? radius.input : size / 2
  const look = off ? { background: color.fill, ink: color.off, ring: undefined } : buttonLooks[kind]
  const font = size >= 52 ? type.rowTitle : size === 44 ? type.capsule : type.sub
  const gestures = usePress(off ? undefined : onPress, floating)
  return (
    <Accessible label={busy || title} role="button" disabled={off} ripple={kind === 'primary' ? color.rippleOnPrimary : color.ripple} style={{ cornerRadius }}>
      <View gestureRecognizers={gestures} style={{ cornerRadius, boxShadow: floating && kind === 'primary' && !off ? shadow(0.5) : [] }} layout={{ minHeight: Math.max(size, TOUCH), justifyContent: 'center' }}>
        <View
          style={{ background: look.background, borderColor: look.ring, cornerRadius }}
          layout={{
            minHeight: size,
            borderWidth: look.ring ? 1 : 0,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: space.sm,
            paddingLeft: floating && icon ? 18 : 14,
            paddingRight: floating && icon ? space.xl : 14,
          }}
        >
          {icon && <Icon name={icon} size={size >= 52 ? 20 : 18} color={look.ink} />}
          <Text {...font} fontWeight={weight(size === 36 ? 'semibold' : 'bold')} color={look.ink} numberOfLines={1} iosRenderer="core-text" textAlign="center" layout={{ flexGrow: icon ? 0 : 1 }}>{busy || title}</Text>
        </View>
      </View>
    </Accessible>
  )
}

export function Tag({ word, color: fill }: { word: string; color: string }) {
  return (
    <View style={{ background: fill, cornerRadius: radius.tag }} layout={{ minHeight: 22, paddingHorizontal: space.sm, alignItems: 'center', justifyContent: 'center' }}>
      <Text {...type.caption} fontWeight={weight('bold')} color={fill === color.amber ? color.onAmber : color.onOrange} numberOfLines={1} iosRenderer="core-text">{word}</Text>
    </View>
  )
}

const fields = { card: { height: 48, corner: radius.field, padding: 14 }, connect: { height: 56, corner: radius.input, padding: space.lg }, search: { height: 48, corner: radius.input, padding: 14 } }

export function Field({ variant = 'card', icon, placeholder, defaultValue, multiline, masked, disabled, error, onTextChanged, ref }: {
  variant?: 'card' | 'connect' | 'search'
  icon?: IconName
  placeholder: string
  defaultValue?: string
  multiline?: boolean
  masked?: boolean
  disabled?: boolean
  error?: string | null
  onTextChanged: (text: string) => void
  ref?: Ref<TextInputRef>
}) {
  const { height, corner, padding } = fields[variant]
  const input = useRef<TextInputRef>(null)
  const keyboard = useKeyboardInset()
  const [focused, setFocused] = useState(false)
  useImperativeHandle(ref, () => input.current!, [])
  useLayoutEffect(() => {
    if (masked !== undefined) BDChrome.setMasked(input.current!, masked)
  }, [masked])
  useEffect(() => {
    if (keyboard === 0) {
      setFocused(false)
      return
    }
    const check = () => setFocused(input.current?.isFocused ?? false)
    check()
    const timer = setInterval(check, 150)
    return () => clearInterval(timer)
  }, [keyboard])
  const bad = error !== undefined && error !== null
  return (
    <View layout={{ gap: space.xs }}>
      <View
        style={{ background: color.fill, borderColor: bad ? color.red : focused ? color.accent : color.line, cornerRadius: corner }}
        layout={{ minHeight: multiline ? 72 * textScale() : height, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: padding }}
      >
        {icon && <Icon name={icon} size={18} color={color.dim} />}
        <TextInput
          ref={input}
          multiline={multiline}
          placeholder={placeholder}
          defaultValue={defaultValue}
          isUserInteractionEnabled={!disabled}
          onTextChanged={(change) => onTextChanged(change.text)}
          style={{ background: 'transparent' }}
          layout={{ flex: 1, height: (multiline ? 72 * textScale() : height) - 2, paddingVertical: multiline ? space.md : 0 }}
        />
      </View>
      {error ? <Text {...type.sub} color={color.red} layout={{ paddingHorizontal: space.xs }}>{error}</Text> : null}
    </View>
  )
}

const LastRow = createContext(false)

export function Group({ children }: { children: ReactNode }) {
  const rows = Children.toArray(children)
  return (
    <View style={{ background: color.surface, borderColor: color.line, cornerRadius: radius.card }} layout={{ borderWidth: 1, overflow: 'hidden' }}>
      {rows.map((row, i) => <LastRow.Provider key={isValidElement(row) ? row.key : i} value={i === rows.length - 1}>{row}</LastRow.Provider>)}
    </View>
  )
}

export function useRowFill() {
  const [down, setDown] = useState(false)
  const hold = useMemo(() => {
    const recognizer = new LongPressGestureRecognizer()
    const start = { x: 0, y: 0 }
    const spot = (view: ViewSpec) => {
      const at = recognizer.location(view)
      const frame = view.getFrameInWindow()
      return { x: frame.x + at.x, y: frame.y + at.y }
    }
    recognizer.minimumPressDuration = motion.pressFill
    recognizer.shouldRecognizeSimultaneouslyWith = () => true
    recognizer.onLongPress = ({ state }, view) => {
      if (state === GestureRecognizerState.Began) {
        Object.assign(start, spot(view))
        setDown(true)
      } else if (state !== GestureRecognizerState.Changed || Math.hypot(spot(view).x - start.x, spot(view).y - start.y) > 8) {
        setDown(false)
      }
    }
    return recognizer
  }, [])
  return { fill: down ? color.fill : undefined, holds: android ? [] : [hold] }
}

const TRAVEL = 18

function Switch({ on }: { on: boolean }) {
  const thumb = useRef<ViewRef>(null)
  const shown = useRef(false)
  useLayoutEffect(() => {
    const view = thumb.current
    if (!view) return
    const move = () => view.setTranslation(on ? TRAVEL : 0, 0, 0)
    if (shown.current && !BDChrome.reduceMotion()) view.animateSpring(motion.spring, motion.damping, move).startAnimation()
    else move()
    shown.current = true
  }, [on])
  return (
    <View style={{ background: on ? color.accent : faded(0.32, color.off), cornerRadius: radius.pill }} layout={{ width: 56, height: 28, padding: 2 }}>
      <View ref={thumb} style={{ background: color.primary, cornerRadius: radius.pill }} layout={{ width: 34, height: 24 }} />
    </View>
  )
}

export function GroupRow({ label, icon, leading, value, on, chevron, selected, disabled, danger, mono, onPress }: {
  label: string
  icon?: IconName
  leading?: ReactNode
  value?: string
  chevron?: boolean | 'down'
  on?: boolean
  selected?: boolean
  disabled?: boolean
  danger?: boolean
  mono?: boolean
  onPress?: () => void
}) {
  const lastInGroup = useContext(LastRow)
  const tap = useMemo(() => new TapGestureRecognizer(), [])
  const { fill, holds } = useRowFill()
  tap.onTap = () => onPress?.()
  const ink = disabled ? color.off : danger ? color.red : color.text
  const spoken = on === undefined ? value : on ? 'on' : 'off'
  const gestures = !onPress || disabled ? [] : [tap, ...holds]
  return (
    <Accessible label={spoken ? `${label}, ${spoken}` : label} role={onPress ? 'button' : 'text'} disabled={disabled} selected={selected} ripple={onPress ? color.ripple : undefined}>
      <View
        gestureRecognizers={gestures}
        style={{ background: selected ? color.accentSoft : fill }}
        layout={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: leading ? space.md : 14, paddingLeft: leading ? space.md : space.lg }}
      >
        {leading ?? (icon && <Icon name={icon} size={20} color={ink} />)}
        <View layout={{ flex: 1, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingRight: space.lg }}>
          <View layout={{ flex: 1 }}>
            {mono ? (
              <RichText runs={[{ text: label, code: true }]} size={type.capsule.fontSize} lineHeight={type.rowTitle.lineHeight} color={ink} isUserInteractionEnabled={false} />
            ) : (
              <Text {...type.rowTitle} fontWeight={weight('medium')} color={ink} numberOfLines={1} iosRenderer="core-text">{label}</Text>
            )}
          </View>
          {value ? <Text {...type.sub} color={color.dim} numberOfLines={1} iosRenderer="core-text">{value}</Text> : null}
          {chevron && <Icon name={chevron === 'down' ? 'chevron-down' : 'chevron-right'} size={16} color={color.dim} />}
          {on !== undefined && <Switch on={on} />}
          {selected && <Icon name="check" size={18} color={color.accent} />}
          {!lastInGroup && <View style={{ background: color.line }} layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 1 }} />}
        </View>
      </View>
    </Accessible>
  )
}

export function SectionLabel({ title, inset = 20, spoken = title, children }: { title: string; inset?: number; spoken?: string; children?: ReactNode }) {
  return (
    <Accessible label={spoken} role="header">
      <View layout={{ paddingTop: 20, paddingBottom: space.sm, paddingHorizontal: inset, flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Text {...type.caption} color={color.dim} numberOfLines={1} iosRenderer="core-text" layout={{ flex: 1 }}>{title.toUpperCase()}</Text>
        {children}
      </View>
    </Accessible>
  )
}

const demoLook = { background: color.demoFill, borderColor: color.demoEdge, cornerRadius: cornerOf('capsule') }

export function DemoMark({ short, onLeave }: { short?: boolean; onLeave: () => void }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => setOpen(false), 4000)
    return () => clearTimeout(timer)
  }, [open])
  const word = <Text {...type.callout} fontWeight={weight('bold')} color={color.amber} numberOfLines={1} iosRenderer="core-text">Demo</Text>
  if (short && !open) {
    return (
      <Accessible label="Demo" role="button" ripple={color.ripple} style={{ cornerRadius: cornerOf('capsule') }}>
        <Press onTap={() => setOpen(true)} style={demoLook} layout={{ minHeight: TOUCH, minWidth: TOUCH, borderWidth: 1, paddingHorizontal: space.lg, alignItems: 'center', justifyContent: 'center' }}>
          {word}
        </Press>
      </Accessible>
    )
  }
  return (
    <View style={demoLook} layout={{ minHeight: TOUCH, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 14, paddingRight: 6 }}>
      {word}
      <Accessible label="Leave demo" role="button" ripple={color.ripple} style={{ cornerRadius: radius.input }}>
        <Press onTap={onLeave} layout={{ height: TOUCH - 2, justifyContent: 'center' }}>
          <View style={{ background: color.panel2, cornerRadius: radius.input }} layout={{ minHeight: 32, paddingHorizontal: space.md, justifyContent: 'center' }}>
            <Text {...type.callout} fontWeight={weight('semibold')} color={color.text} numberOfLines={1} iosRenderer="core-text">Leave demo</Text>
          </View>
        </Press>
      </Accessible>
    </View>
  )
}

export function Banner({ words, onRetry, onBrowser }: { words: string; onRetry: () => void; onBrowser?: () => void }) {
  return (
    <Appear>
      <View
        style={{ background: color.surface2, borderColor: color.redEdge, cornerRadius: radius.card, boxShadow: shadow(0.45) }}
        layout={{ marginTop: space.sm, marginHorizontal: space.md, borderWidth: 1, paddingHorizontal: space.lg, paddingVertical: 14, gap: space.md }}
      >
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Icon name="alert" size={18} color={color.red} />
          <Text {...type.rowTitle} fontWeight={weight('bold')} color={color.red} layout={{ flexShrink: 1 }}>{words}</Text>
        </View>
        <View layout={{ flexDirection: 'row', gap: 10 }}>
          <View layout={{ flex: 1 }}>
            <PillButton title="Try again" kind="secondary" size={44} onPress={onRetry} />
          </View>
          {onBrowser && (
            <View layout={{ flex: 1 }}>
              <PillButton title="Open in browser" kind="ghost" size={44} onPress={onBrowser} />
            </View>
          )}
        </View>
      </View>
    </Appear>
  )
}
