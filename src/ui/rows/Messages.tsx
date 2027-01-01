import { View } from 'nitro-ui-renderer'
import type { OutboxRow } from '../../core/contract'
import { Icon, PillButton } from '../kit'
import type { RowActions } from './actions'
import { Machine } from './Blocks'
import { color, space, type } from './tokens'
import { Bubble } from './Turns'

const states = { sending: 'sending…', sent: 'sent', failed: 'Not sent', unconfirmed: 'Not confirmed', dropped: 'Not delivered' }

const tints = { sending: color.dim, sent: color.dim, failed: color.red, unconfirmed: color.amber, dropped: color.amber }

const buttonRow = { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm } as const

export function Outbox({ id, data, actions }: { id: string; data: OutboxRow; actions: RowActions }) {
  const { item } = data
  if (data.from === 'queued') {
    return (
      <View layout={{ gap: space.xs }}>
        <Bubble id={id} text={item.text} fill={color.surface2} edge={color.line2} actions={actions} />
        <View layout={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: space.xs, paddingRight: space.xs }}>
          <Icon name="clock" size={12} color={color.dim} />
          <Machine text="queued" font={type.monoXs} />
        </View>
        {data.item.from === 'schedule' ? (
          <View layout={buttonRow}>
            <PillButton title="Remove" kind="secondary" size={36} onPress={() => actions.dequeue(data.item.id)} />
            <PillButton title="Edit" kind="secondary" size={36} onPress={() => actions.editQueued(data.item)} />
            <PillButton title="Send now" kind="secondary" size={36} onPress={() => actions.sendQueued(data.item.id)} />
          </View>
        ) : null}
      </View>
    )
  }
  const { state, error } = data.item
  const pending = state === 'sending'
  return (
    <View layout={{ gap: space.xs }}>
      <Bubble id={id} text={item.text} fill={pending ? color.userPending : color.user} faded={pending} actions={actions} />
      <View layout={{ alignSelf: 'flex-end', paddingRight: space.xs }}>
        <Machine text={[states[state], error === states[state] ? null : error].filter(Boolean).join(' · ')} font={type.monoXs} tint={tints[state]} />
      </View>
      {state === 'unconfirmed' || state === 'dropped' ? (
        <View layout={buttonRow}>
          {state === 'unconfirmed' ? <PillButton title="Discard" kind="secondary" size={36} onPress={() => actions.discard(data.item)} /> : null}
          <PillButton title="Send again" kind="primary" size={36} onPress={() => actions.sendAgain(data.item)} />
        </View>
      ) : null}
    </View>
  )
}
