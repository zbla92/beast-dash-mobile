import { Accessible } from 'app-bdchrome'
import { Text, View } from 'nitro-ui-renderer'
import { textScale, weight } from './rows/tokens'
import { color, radius, space, type } from './theme'

const COLUMNS = 45
const COLUMN_MS = 4 * 2000
const FAINT = 0.3
const LABEL_WIDTH = 64

export const levelTint = (value: number, warn: number, hot: number): string => (value > hot ? color.red : value > warn ? color.amber : color.cyan)

const within = (pct: number) => Math.min(100, Math.max(0, pct))

export function ContextLine({ pct, mark, tint, width }: { pct: number; mark: number | null; tint: string; width: number }) {
  return (
    <View layout={{ width, height: 7, justifyContent: 'center' }}>
      <View style={{ background: color.line2, cornerRadius: radius.pill }} layout={{ height: 3, overflow: 'hidden' }}>
        <View style={{ background: tint, cornerRadius: radius.pill }} layout={{ height: 3, width: `${Math.max(2, within(pct))}%` }} />
      </View>
      {mark !== null && <View style={{ background: color.text }} layout={{ position: 'absolute', top: 0, left: `${within(mark)}%`, marginLeft: -1, width: 2, height: 7 }} />}
    </View>
  )
}

export function Bar({ pct, tint }: { pct: number; tint: string }) {
  return (
    <View style={{ background: color.panel2, cornerRadius: radius.pill }} layout={{ height: 4, overflow: 'hidden' }}>
      <View style={{ background: tint, cornerRadius: radius.pill }} layout={{ height: 4, width: `${within(pct)}%` }} />
    </View>
  )
}

export function columns(times: number[], values: number[]): number[] {
  const peaks = new Map<number, number>()
  values.forEach((value, i) => {
    const column = Math.floor(times[i]! / COLUMN_MS)
    peaks.set(column, Math.max(peaks.get(column) ?? 0, value))
  })
  return [...peaks.values()].slice(-COLUMNS)
}

export function Columns({ times, values, tint, height }: { times: number[]; values: number[]; tint: string; height: number }) {
  const peaks = columns(times, values)
  const slots = [...Array<null>(COLUMNS - peaks.length).fill(null), ...peaks]
  return (
    <View isUserInteractionEnabled={false} layout={{ height, flexDirection: 'row', alignItems: 'flex-end', gap: 1 }}>
      {slots.map((peak, i) => (
        <View
          key={i}
          style={{ background: peak === null ? undefined : tint, opacity: i === COLUMNS - 1 ? 1 : FAINT }}
          layout={{ flex: 1, height: peak === null ? 0 : Math.max(2, (within(peak) / 100) * height) }}
        />
      ))}
    </View>
  )
}

export function Meter({ label, value, pct, tint, note }: { label: string; value: string; pct: number; tint: string; note?: string }) {
  return (
    <Accessible label={[label, value, note].filter(Boolean).join(', ')} role="text">
      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 22 * textScale() }}>
        <Text {...type.sub} color={color.muted} numberOfLines={1} iosRenderer="core-text" layout={{ width: LABEL_WIDTH * textScale() }}>{label}</Text>
        <View layout={{ flex: 1 }}><Bar pct={pct} tint={tint} /></View>
        <Text {...type.caption} fontWeight={weight('regular')} color={color.text} numberOfLines={1} iosRenderer="core-text">{note ? `${value} · ${note}` : value}</Text>
      </View>
    </Accessible>
  )
}
