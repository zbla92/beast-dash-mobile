import { useContext, useState, useSyncExternalStore } from 'react'
import { Accessible, Dots, Shimmer, Spinner } from 'app-bdchrome'
import { RichText } from 'app-bdtext'
import { Text, useSafeAreaInsets, View } from 'nitro-ui-renderer'
import type { BackgroundWork, EndRow, WorkTask } from '../../core/contract'
import { backgroundText, countText, durationText, TASK_NOUNS } from '../../core/rows'
import { ChatLive, ComposerHeight } from '../chatChrome'
import { Icon, useNow } from '../kit'
import type { RowActions } from './actions'
import { Press } from './parts'
import { color, radius, space, TOUCH, type } from './tokens'

function Task({ task, now, onStop }: { task: WorkTask; now: number; onStop: (id: string) => void }) {
  const stopping = task.stop?.state === 'stopping'
  const failed = task.stop?.state === 'failed' ? `Could not stop: ${task.stop.error}` : null
  const note = failed ?? task.progress
  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: TOUCH }}>
      <View layout={{ flex: 1, paddingVertical: space.xs }}>
        <Text {...type.sub} color={color.text} numberOfLines={3} ellipsizeMode="tail">{task.description}</Text>
        {note !== null && <Text {...type.sub} color={failed ? color.red : color.muted} numberOfLines={3} ellipsizeMode="tail">{note}</Text>}
        {task.startedAt !== null && <Text {...type.monoSm} color={color.dim}>{durationText(Math.max(0, now - task.startedAt))}</Text>}
      </View>
      {task.stoppable && (
        <Accessible label={`Stop ${TASK_NOUNS[task.kind]}, ${task.description}`} role="button" disabled={stopping} ripple={color.ripple} style={{ cornerRadius: radius.md }}>
          <Press onTap={stopping ? undefined : () => onStop(task.id)} layout={{ minHeight: TOUCH, minWidth: TOUCH, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.sm }}>
            <Text {...type.caption} color={stopping ? color.dim : color.red}>{stopping ? 'Stopping…' : 'Stop'}</Text>
          </Press>
        </Accessible>
      )}
    </View>
  )
}

function Working({ since, tasks, toolRunning, onStop }: { since: number | null; tasks: WorkTask[]; toolRunning: boolean; onStop: (id: string) => void }) {
  const now = useNow(1000, true, since)
  const { codex, connected } = useContext(ChatLive)
  const [open, setOpen] = useState(false)
  const expands = tasks.length > 0
  if (open && !expands) setOpen(false)
  const time = since ? `Working for ${durationText(Math.max(0, now - since))}` : 'Working…'
  const words = expands ? `${time} · ${countText(tasks)}` : time
  return (
    <View>
      <View layout={{ flexDirection: 'row' }}>
        <Accessible label={expands ? `${words}, ${open ? 'expanded' : 'collapsed'}` : words} role={expands ? 'button' : 'text'} ripple={color.ripple} style={{ cornerRadius: radius.md }} layout={{ flexShrink: 1 }}>
          <Press onTap={expands ? () => setOpen(!open) : undefined} layout={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs }}>
            {codex ? (
              <Shimmer active={connected} pulse>
                <Icon name="openai" size={16} color={color.text} />
              </Shimmer>
            ) : (
              <Dots color={color.claude} square={toolRunning} active={connected} layout={{ width: 26, height: 20 }} />
            )}
            <Text {...type.callout} color={color.muted} layout={{ flexShrink: 1 }}>{words}</Text>
            {expands && <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} color={color.muted} />}
          </Press>
        </Accessible>
      </View>
      {open && expands && (
        <View style={{ background: color.surface2, cornerRadius: radius.card }} layout={{ paddingHorizontal: 14, paddingVertical: space.xs }}>
          {tasks.map((task) => <Task key={task.id} task={task} now={now} onStop={onStop} />)}
        </View>
      )}
    </View>
  )
}

function Background({ work }: { work: BackgroundWork }) {
  const now = useNow(1000, true, work.since)
  const { connected } = useContext(ChatLive)
  const [open, setOpen] = useState(false)
  const words = backgroundText(work)
  const expands = work.items.length > 0
  return (
    <View layout={{ flexDirection: 'row', paddingVertical: space.sm }}>
      <Accessible label={words} role={expands ? 'button' : 'text'} ripple={color.ripple} style={{ cornerRadius: radius.card }}>
        <Press
          onTap={expands ? () => setOpen(!open) : undefined}
          style={{ background: color.surface2, cornerRadius: radius.card }}
          layout={{ minHeight: 44, justifyContent: 'center', gap: space.xs, paddingHorizontal: 14, paddingVertical: space.sm }}
        >
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Spinner color={color.muted} size={14} lineWidth={2} animating={connected} />
            <View layout={{ flexShrink: 1 }}>
              <RichText runs={[{ text: words }]} size={type.sub.fontSize} lineHeight={type.sub.lineHeight} color={color.text} />
            </View>
            {work.since !== null && (
              <RichText
                runs={[{ text: durationText(Math.max(0, now - work.since)), code: true }]}
                size={type.mono.fontSize}
                lineHeight={type.mono.lineHeight}
                color={color.dim}
              />
            )}
            {expands && <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} color={color.dim} />}
          </View>
          {open && work.items.map((item, i) => (
            <RichText key={i} runs={[{ text: item }]} size={type.sub.fontSize} lineHeight={type.sub.lineHeight} color={color.muted} />
          ))}
        </Press>
      </Accessible>
    </View>
  )
}

export function End({ data, actions }: { data: EndRow; actions: Pick<RowActions, 'stopTask'> }) {
  const safe = useSafeAreaInsets()
  const height = useContext(ComposerHeight)
  const composer = useSyncExternalStore(height.subscribe, height.get)
  return (
    <View>
      {data.working && <Working since={data.since} tasks={data.tasks} toolRunning={data.toolRunning} onStop={actions.stopTask} />}
      {data.background && <Background work={data.background} />}
      <View layout={{ height: composer + space.lg + safe.bottom }} />
    </View>
  )
}
