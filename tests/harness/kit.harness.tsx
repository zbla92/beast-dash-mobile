import { createRef, type ReactNode } from 'react'
import { describe, expect, it, render } from 'nitro-ui-harness'
import { Text, View, type ViewRef } from 'nitro-ui-renderer'
import type { Project } from '../../src/core/contract'
import { icons, type IconName } from '../../src/ui/icons'
import {
  Avatar, Banner, BottomFade, DemoMark, Field, Float, Group, GroupRow, Icon, IconButton, LiveCapsule, NextCapsule, PillButton, SectionLabel,
  Tag, TitleCapsule, TOP_INSET, TopItems,
} from '../../src/ui/kit'
import { color, space, TOUCH, type } from '../../src/ui/theme'

const HOLD = 20000
const names = Object.keys(icons) as IconName[]
const project: Project = { id: 'recipe-box', name: 'recipe-box', path: '/demo/recipe-box', org: 'Home', framework: 'next' }
const nothing = () => {}

const sizeOf = async (children: ReactNode) => {
  const ref = createRef<ViewRef>()
  const { unmount } = await render(
    <View layout={{ width: 340, alignItems: 'flex-start' }}>
      <View ref={ref}>{children}</View>
    </View>,
  )
  const frame = ref.current!.getFrame()
  await unmount()
  return { width: Math.round(frame.width), height: Math.round(frame.height) }
}

const showcase = (
  <View style={{ background: color.bg }} layout={{ flex: 1 }}>
    <View layout={{ flex: 1, paddingTop: 110, paddingHorizontal: space.lg, gap: space.md }}>
      <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
        {names.map((name) => <Icon key={name} name={name} size={22} color={color.text} />)}
      </View>
      <View layout={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm }}>
        <PillButton title="Allow" kind="primary" size={56} icon="check" onPress={nothing} />
        <PillButton title="Answer" kind="primary" onPress={nothing} />
        <PillButton title="Try again" kind="secondary" size={44} icon="refresh" onPress={nothing} />
        <PillButton title="Open in browser" kind="ghost" size={44} onPress={nothing} />
        <PillButton title="Deny" kind="danger" size={36} onPress={nothing} />
        <PillButton title="Send" kind="primary" size={44} busy="Sending…" onPress={nothing} />
      </View>
      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Avatar project={project} size={36} live />
        <Avatar project={project} size={32} live />
        <Avatar project={project} size={28} live={false} />
        <Tag word="needs you" color={color.amber} />
        <Tag word="permission" color={color.orange} />
      </View>
      <View layout={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm }}>
        <LiveCapsule link="live" savedAt={null} mark />
        <LiveCapsule link="offline" savedAt={Date.now()} />
        <DemoMark short onLeave={nothing} />
        <DemoMark onLeave={nothing} />
      </View>
      <Group>
        <GroupRow label="Auto-send after dictation" icon="mic" on={false} onPress={nothing} />
        <GroupRow label="Auto-send after dictation" icon="mic" on onPress={nothing} />
      </Group>
    </View>
    <BottomFade />
    <View layout={{ paddingHorizontal: space.md, paddingBottom: space.xl }}>
      <Float shape="composer" layout={{ padding: space.lg }}>
        <Text {...type.field} color={color.dim}>Message</Text>
      </Float>
    </View>
    <TopItems>
      <IconButton icon="back" label="Back" onPress={nothing} />
      <TitleCapsule title="Fix the form" project={project} link="live" savedAt={null} onPress={nothing} />
      <NextCapsule count={2} onPress={nothing} />
    </TopItems>
  </View>
)

describe('the kit', () => {
  it('draws every icon at its size', async () => {
    expect(names).toHaveLength(54)
    for (const name of names) expect(await sizeOf(<Icon name={name} size={20} color={color.text} />)).toEqual({ width: 20, height: 20 })
  })

  it('gives every control a full touch area', async () => {
    expect(await sizeOf(<IconButton icon="x" label="Close" onPress={nothing} />)).toEqual({ width: TOUCH, height: TOUCH })
    for (const size of [56, 52, 44, 36] as const) {
      expect((await sizeOf(<PillButton title="Allow" kind="primary" size={size} onPress={nothing} />)).height).toBe(Math.max(size, TOUCH))
    }
    expect((await sizeOf(<NextCapsule count={1} onPress={nothing} />)).height).toBe(TOUCH)
    expect((await sizeOf(<DemoMark onLeave={nothing} />)).height).toBe(TOUCH)
  })

  it('hides the next capsule at zero', async () => {
    expect((await sizeOf(<NextCapsule count={0} onPress={nothing} />)).height).toBe(0)
  })

  it('lays out the rows, the field and the banner', async () => {
    const rows = await sizeOf(
      <View layout={{ width: 340 }}>
        <Group>
          <GroupRow label="Settings" onPress={nothing} />
          <GroupRow label="Opus" selected onPress={nothing} />
          <GroupRow label="Auto-send after dictation" on onPress={nothing} />
        </Group>
      </View>,
    )
    expect(rows.height).toBe(170)
    expect((await sizeOf(<Field placeholder="Name" onTextChanged={nothing} />)).height).toBe(48)
    expect((await sizeOf(<SectionLabel title="Waiting" />)).height).toBeGreaterThan(28)
    expect((await sizeOf(<Banner words="Offline" onRetry={nothing} onBrowser={nothing} />)).height).toBeGreaterThan(90)
  })

  it('leaves the room the lists ask for under the top items', () => {
    expect(TOP_INSET).toBe(space.xs + TOUCH + 10)
  })

  it('holds one screen with the icons, the buttons and the floating items for a screenshot', async () => {
    await render(showcase)
    await new Promise((resolve) => setTimeout(resolve, HOLD))
  }, HOLD + 10000)
})
