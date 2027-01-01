import { memo, useState, useSyncExternalStore } from 'react'
import { Accessible, BDChrome, Spinner } from 'app-bdchrome'
import { useNavigation } from 'nitro-ui-navigation'
import { ScrollView, ScrollViewContent, Text, useKeyboardInset, useSafeAreaInsets, View } from 'nitro-ui-renderer'
import type { Connection, Project } from '../core/contract'
import { findProjects, loginFor, loginName, projectName, projectsInOrder, type Created, type NewChat as Creator } from '../core/newchat'
import { Avatar, BottomFade, Field, Group, GroupRow, IconButton, LiveCapsule, PillButton, SectionLabel, TITLE_INSET, TopItems } from './kit'
import { Press } from './rows/parts'
import { accountTint } from './rows/tokens'
import { color, radius, space, TOUCH, type } from './theme'


const ProjectRow = memo(function ProjectRow({ project, name, selected, live, onPick }: {
  project: Project
  name: string
  selected: boolean
  live: boolean
  onPick: (id: string) => void
}) {
  return (
    <GroupRow
      label={name}
      mono
      leading={<Avatar project={project} size={32} live={live} />}
      value={project.org ?? undefined}
      selected={selected}
      onPress={() => {
        BDChrome.haptic('light')
        onPick(project.id)
      }}
    />
  )
})

export function NewChat({ connection, creator, onOpen }: {
  connection: Connection
  creator: Creator
  onOpen: (name: string) => void
}) {
  const navigation = useNavigation()
  const safe = useSafeAreaInsets()
  const state = useSyncExternalStore(connection.subscribe, connection.state)
  const link = useSyncExternalStore(connection.subscribe, connection.link)
  const savedAt = useSyncExternalStore(connection.subscribe, connection.savedAt)
  const slow = useSyncExternalStore(connection.subscribe, connection.slow)
  const inset = useKeyboardInset()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string | null | undefined>()
  const [login, setLogin] = useState(() => creator.chosenLogin())
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Extract<Created, { ok: false }> | null>(null)

  const devRoot = state?.host.devRoot ?? ''
  const projects = projectsInOrder(state?.projects ?? [], state?.runtime.sessions ?? [], creator.recent())
  const project: Project | null = picked === null ? null : state?.projects.find((p) => p.id === picked) ?? projects[0] ?? null
  const choice = state ? loginFor(state, project?.path ?? devRoot, login) : null
  const found = findProjects(projects, query, devRoot)
  const searching = query.trim() !== ''
  const live = link === 'live'
  const unsure = failure?.reason === 'unconfirmed'

  const start = () => {
    if (!choice || busy) return
    setBusy(true)
    setFailure(null)
    creator.create(project, choice.account).then((created) => {
      setBusy(false)
      if (created.ok) onOpen(created.name)
      else setFailure(created)
    })
  }

  return (
    <View style={{ background: color.bg }} layout={{ flex: 1, paddingBottom: inset }}>
      <View layout={{ flex: 1 }}>
        <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never">
          <ScrollViewContent layout={{ paddingTop: safe.top + TITLE_INSET, paddingLeft: safe.left + space.md, paddingRight: safe.right + space.md, paddingBottom: 150 }}>
            <Accessible label="New chat" role="header">
              <Text {...type.display} color={color.text} layout={{ paddingHorizontal: space.xs }}>New chat</Text>
            </Accessible>
            {state && choice && (state.host.accounts?.length ?? 0) > 1 && (
              <>
                <SectionLabel title="Account" inset={space.sm} />
                <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                  {choice.allowed.map((account) => {
                    const chosen = account === choice.account
                    return (
                      <Accessible key={account} label={loginName(state, account)} role="button" selected={chosen} ripple={color.ripple} style={{ cornerRadius: radius.pill }}>
                        <Press
                          onTap={() => {
                            BDChrome.haptic('light')
                            creator.chooseLogin(account)
                            setLogin(account)
                          }}
                          layout={{ minHeight: TOUCH, justifyContent: 'center' }}
                        >
                          <View
                            style={{ background: chosen ? color.accentSoft : undefined, borderColor: chosen ? color.accentEdge : color.line2, cornerRadius: radius.pill }}
                            layout={{ minHeight: 40, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg }}
                          >
                            <View style={{ background: accountTint(account), cornerRadius: radius.pill }} layout={{ width: 8, height: 8 }} />
                            <Text {...type.capsule} color={chosen ? color.text : color.muted} numberOfLines={1} iosRenderer="core-text">{loginName(state, account)}</Text>
                          </View>
                        </Press>
                      </Accessible>
                    )
                  })}
                </View>
              </>
            )}
            <SectionLabel title="Project" inset={space.sm} />
            {state ? (
              <View layout={{ gap: 10 }}>
                <Field variant="search" icon="search" placeholder="Find a project…" onTextChanged={setQuery} />
                {searching && found.length === 0 ? (
                  <Text {...type.callout} color={color.dim} layout={{ paddingHorizontal: space.sm }}>No project matches.</Text>
                ) : (
                  <Group>
                    {found.map((p) => (
                      <ProjectRow key={p.id} project={p} name={projectName(p, projects, devRoot)} selected={p.id === project?.id} live={live} onPick={setPicked} />
                    ))}
                    {!searching && (
                      <GroupRow
                        key="no-project"
                        label="No project"
                        leading={<Avatar project={null} size={32} live={live} />}
                        selected={!project}
                        onPress={() => {
                          BDChrome.haptic('light')
                          setPicked(null)
                        }}
                      />
                    )}
                  </Group>
                )}
              </View>
            ) : (
              <View layout={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.sm, minHeight: TOUCH }}>
                <Spinner color={color.dim} size={20} lineWidth={2} animating />
                <Text {...type.callout} color={color.dim} layout={{ flexShrink: 1 }}>Waiting for the server…</Text>
              </View>
            )}
          </ScrollViewContent>
        </ScrollView>
        <TopItems>
          <IconButton icon="back" label="Back" onPress={() => navigation.goBack()} />
          <View layout={{ flex: 1 }} />
          <LiveCapsule link={link} savedAt={savedAt} slow={slow} />
        </TopItems>
        <BottomFade />
        <View layout={{ position: 'absolute', left: safe.left + space.md, right: safe.right + space.md, bottom: space.sm, gap: space.sm }}>
          {failure && (
            <Text {...type.sub} color={unsure ? color.amber : color.red} layout={{ paddingHorizontal: space.xs }}>{failure.error}</Text>
          )}
          <PillButton
            title={unsure ? 'Back to the list' : failure ? 'Try again' : project ? `Start in ${projectName(project, projects, devRoot)}` : 'Start without a project'}
            kind="primary"
            size={56}
            busy={busy && 'Opening…'}
            disabled={!unsure && (!live || !choice)}
            onPress={unsure ? () => navigation.goBack() : start}
          />
        </View>
      </View>
    </View>
  )
}
