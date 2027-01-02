import { useState } from 'react'
import { Accessible } from 'app-bdchrome'
import { RichText } from 'app-bdtext'
import { Text, View } from 'nitro-ui-renderer'
import { dollars, type Outlook, type Spend, type SpendRange } from '../core/usage'
import { Press } from './rows/parts'
import { accountTint, textScale, weight } from './rows/tokens'
import { color, radius, space, type } from './theme'

const CHART = 104
const BAR = 6
const MARK = 12
const LABEL_WIDTH = 46
const VALUE_WIDTH = 38
const NOTE_WIDTH = 98
const NUMBER = 34
const FAINT = 0.28
const RESTING = 0.6

const panel = { background: color.surface, borderColor: color.line, cornerRadius: radius.card }
const moreTints = [color.claude, color.org5, color.org6, color.cyan]

const ranges: { key: SpendRange; label: string }[] = [
  { key: 'day', label: 'Today' },
  { key: 'week', label: '7 days' },
  { key: 'fortnight', label: '14 days' },
]

export type LimitData = { label: string; value: string; pct: number | null; tint: string; note: string; outlook: Outlook | null }

export function LimitMeter({ label, value, pct, tint, note, outlook }: LimitData) {
  const early = outlook?.early ?? false
  const reach = outlook?.reach ?? null
  const mark = outlook?.mark ?? null
  const runsOut = early && pct !== 100
  const scale = textScale()
  return (
    <Accessible label={[label, value, outlook?.words, note].filter(Boolean).join(', ')} role="text">
      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 22 * scale }}>
        <Text {...type.sub} color={color.muted} numberOfLines={1} iosRenderer="core-text" layout={{ width: LABEL_WIDTH * scale }}>{label}</Text>
        {pct !== null && (
          <View layout={{ flex: 1, height: MARK, justifyContent: 'center' }}>
            <View style={{ background: color.panel2, cornerRadius: radius.pill }} layout={{ height: BAR, overflow: 'hidden' }}>
              {reach !== null && <View style={{ background: early ? color.amber : tint, cornerRadius: radius.pill, opacity: FAINT }} layout={{ position: 'absolute', left: 0, top: 0, height: BAR, width: `${Math.min(100, reach)}%` }} />}
              <View style={{ background: tint, cornerRadius: radius.pill }} layout={{ height: BAR, width: `${Math.min(100, Math.max(0, pct))}%` }} />
            </View>
            {mark !== null && <View style={{ background: color.text }} layout={{ position: 'absolute', top: 0, left: `${mark}%`, marginLeft: -1, width: 2, height: MARK }} />}
          </View>
        )}
        <View layout={{ width: pct === null ? undefined : VALUE_WIDTH * scale, alignItems: 'flex-end' }}>
          <RichText runs={[{ text: value, code: true, bold: true }]} size={type.mono.fontSize} lineHeight={type.mono.lineHeight} color={tint === color.cyan ? color.text : tint} isUserInteractionEnabled={false} />
        </View>
        <View layout={{ flex: pct === null ? 1 : undefined, width: pct === null ? undefined : NOTE_WIDTH * scale, alignItems: 'flex-end' }}>
          <Text {...type.caption} fontWeight={weight(runsOut ? 'semibold' : 'regular')} color={runsOut ? color.amber : color.dim} numberOfLines={1} iosRenderer="core-text">{runsOut ? outlook!.words.replace('Runs out', 'Out') : note}</Text>
        </View>
      </View>
    </Accessible>
  )
}

function Range({ range, setRange }: { range: SpendRange; setRange: (range: SpendRange) => void }) {
  return (
    <View style={{ background: color.fill, cornerRadius: radius.pill }} layout={{ flexDirection: 'row', padding: 3 }}>
      {ranges.map(({ key, label }) => (
        <Accessible key={key} label={label} role="button" selected={key === range} ripple={color.ripple} style={{ cornerRadius: radius.pill }} layout={{ flex: 1 }}>
          <Press
            onTap={() => setRange(key)}
            style={{ background: key === range ? color.panel2 : undefined, cornerRadius: radius.pill }}
            layout={{ minHeight: 40, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text {...type.sub} fontWeight={weight(key === range ? 'semibold' : 'regular')} color={key === range ? color.text : color.dim} numberOfLines={1} iosRenderer="core-text">{label}</Text>
          </Press>
        </Accessible>
      ))}
    </View>
  )
}

const small = (text: string, tint: string) => (
  <RichText runs={[{ text, code: true }]} size={type.monoXs.fontSize} lineHeight={type.monoXs.lineHeight} color={tint} isUserInteractionEnabled={false} />
)

const axisOf = (range: SpendRange, labels: string[]) =>
  range === 'day' ? ['00', '06', '12', '18'] : labels.map((label) => label.split(' ')[range === 'week' ? 0 : 1]!)

function spendTints(ids: string[]): string[] {
  const tints = ids.map(accountTint)
  let more = 0
  return tints.map((tint, i) => (tints.indexOf(tint) === i ? tint : moreTints[more++ % moreTints.length]!))
}

export type SpendData = { spend: Spend; range: SpendRange; names: string[]; live: boolean; setRange: (range: SpendRange) => void }

export function SpendCard({ spend, range, names, live, setRange }: SpendData) {
  const [picked, setPicked] = useState<{ range: SpendRange; index: number } | null>(null)
  const { columns, accounts } = spend
  const tints = spendTints(accounts.map(({ id }) => id))
  const index = picked?.range === range && picked.index < columns.length ? picked.index : null
  const shown = index === null ? null : columns[index]!
  const top = Math.max(0.01, ...columns.map((column) => column.total))
  const bars = CHART - (range === 'week' ? type.monoXs.lineHeight + space.xs : 0)
  const last = range === 'day' ? null : columns.length - 1
  return (
    <View layout={{ paddingHorizontal: space.md, paddingBottom: space.sm }}>
      <View style={{ ...panel, opacity: live ? 1 : 0.5 }} layout={{ borderWidth: 1, padding: space.lg, gap: space.md }}>
        <Range range={range} setRange={setRange} />
        <View layout={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.md }}>
          <RichText runs={[{ text: dollars(shown?.total ?? spend.total), code: true, bold: true }]} size={NUMBER} lineHeight={NUMBER + 8} color={color.text} isUserInteractionEnabled={false} />
          <Text {...type.sub} color={color.dim} numberOfLines={1} iosRenderer="core-text" layout={{ flex: 1, paddingBottom: 6 }}>{shown?.label ?? spend.note}</Text>
        </View>
        <View layout={{ gap: 6 }}>
          <View layout={{ height: CHART, flexDirection: 'row', alignItems: 'stretch', gap: range === 'week' ? space.sm : 3 }}>
            {columns.map((column, i) => (
              <Accessible key={column.label} label={`${column.label}, ${dollars(column.total)}`} role="button" selected={i === index} layout={{ flex: 1 }}>
                <Press onTap={() => setPicked(i === index ? null : { range, index: i })} layout={{ flex: 1, justifyContent: 'flex-end', gap: space.xs }}>
                  {range === 'week' && column.total > 0 && <View layout={{ alignItems: 'center' }}>{small(`$${Math.round(column.total)}`, i === (index ?? last) ? color.text : color.dim)}</View>}
                  <View style={{ cornerRadius: 4, opacity: index === null ? (last === null || i === last ? 1 : RESTING) : i === index ? 1 : FAINT }} layout={{ overflow: 'hidden' }}>
                    {column.total === 0 && <View style={{ background: color.line2 }} layout={{ height: 2 }} />}
                    {column.parts.map((part, k) => part > 0 && <View key={accounts[k]!.id} style={{ background: tints[k] }} layout={{ height: Math.max(2, (part / top) * bars) }} />)}
                  </View>
                </Press>
              </Accessible>
            ))}
          </View>
          <View layout={{ flexDirection: 'row', gap: range === 'week' ? space.sm : 3 }}>
            {axisOf(range, columns.map((column) => column.label)).map((label) => (
              <View key={label} layout={{ flex: 1, alignItems: range === 'day' ? 'flex-start' : 'center' }}>{small(label, color.dim)}</View>
            ))}
          </View>
        </View>
        {accounts.length > 1 && accounts.map(({ id, total }, k) => (
          <Accessible key={id} label={`${names[k]}, ${dollars(shown?.parts[k] ?? total)}`} role="text">
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <View style={{ background: tints[k], cornerRadius: radius.pill }} layout={{ width: 8, height: 8 }} />
              <Text {...type.sub} color={color.muted} numberOfLines={1} iosRenderer="core-text" layout={{ flex: 1 }}>{names[k]!}</Text>
              <RichText runs={[{ text: dollars(shown?.parts[k] ?? total), code: true }]} size={type.mono.fontSize} lineHeight={type.mono.lineHeight} color={color.text} isUserInteractionEnabled={false} />
            </View>
          </Accessible>
        ))}
        <Text {...type.caption} fontWeight={weight('regular')} color={color.dim}>What this work would cost at API prices</Text>
      </View>
    </View>
  )
}
