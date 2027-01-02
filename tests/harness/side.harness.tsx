import { createRef, useLayoutEffect, useState } from 'react'
import { createNavigationContainerRef } from '@react-navigation/core'
import { afterAll, beforeAll, describe, expect, it, render, waitFor } from 'nitro-ui-harness'
import { Platform } from 'nitro-ui-core'
import { createStackNavigator, NavigationContainer } from 'nitro-ui-navigation'
import { Keyboard, useKeyboardInset, useWindowScene, View, type TextInputRef } from 'nitro-ui-renderer'
import { pair } from '../../src/core/client'
import type { Server } from '../../src/core/contract'
import { ports } from '../../src/platform/ports'
import { App, createStore, type Device, type Routes } from '../../src/ui/App'
import { ChatScreen } from '../../src/ui/ChatScreen'
import { SideChat } from '../../src/ui/SideChat'
import { radius } from '../../src/ui/theme'

const URL = 'http://127.0.0.1:8799'
const CODE = 'BEAST234'
const PARENT = 'claude-atlas-shop-wt-search'
const QUESTION = 'Which file holds the search filters?'
const HOLD = 7000
const TIMEOUT = 120000
const SLOW = { timeout: 30000 }

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })
const pose = async (name: string) => {
  console.log(`POSE ${name}`)
  await wait(HOLD)
}

const stored = new Map<string, string>()
const kv = {
  get: (key: string) => stored.get(key) ?? null,
  set: (key: string, value: string) => void stored.set(key, value),
  remove: (key: string) => void stored.delete(key),
}
let server: Server

const device: Device = {
  ports: { ...ports, kv, secrets: { read: async () => server, write: async () => {} } },
  media: {
    pickPhotos: async () => [],
    takePhoto: async () => [],
    pickFiles: async () => [],
    keepCopied: async () => Promise.reject(new Error('Nothing copied')),
    upload: async () => ({ status: 200, body: '{}' }),
    cancelUpload: () => {},
    discard: () => {},
    requestMicrophone: async () => false,
    startRecording: async () => {},
    stopRecording: async () => undefined,
    level: () => 0,
    fileSize: () => 0,
  },
  copy: () => {},
  report: async () => {},
  push: {
    start: () => () => {},
    setReady: () => {},
    showChat: () => {},
    enable: async () => ({ state: 'off', message: '' }),
    disable: async () => ({ state: 'off', message: '' }),
    forget: async () => ({ state: 'off', message: '' }),
    restore: () => {},
    status: () => ({ state: 'off', message: '' }),
    subscribe: () => () => {},
  },
  usePush: () => {},
}

type Store = ReturnType<typeof createStore>

const stopSide = async (store: Store) => {
  const side = Object.values(store.connection.state()?.runtime.sides ?? {}).map((one) => one.name)
  for (const session of side) await store.write('stop', { session })
}

let screen = 0
let keyboard = 0

function ScreenHeight() {
  const height = useWindowScene().windows[0]!.screen.size.height
  const inset = useKeyboardInset()
  useLayoutEffect(() => {
    screen = height
    keyboard = inset
  }, [height, inset])
  return null
}

const Stack = createStackNavigator<{ Chat: undefined; Side: undefined }>()

let detent = 0

const sheetOptions = () => ({
  presentation: 'modal' as const,
  sheetAllowedDetents: detent && Platform.OS === 'ios' ? [1] : [0.6, 1],
  sheetInitialDetentIndex: Platform.OS === 'ios' ? 0 : detent,
  sheetGrabberVisible: true,
  sheetCornerRadius: radius.sheet,
})

function Sheet({ store, inputRef, navigation }: {
  store: Store
  inputRef: ReturnType<typeof createRef<TextInputRef>>
  navigation: ReturnType<typeof createNavigationContainerRef<{ Chat: undefined; Side: undefined }>>
}) {
  const [main] = useState(() => store.chatOf(PARENT, server))
  return (
    <View layout={{ flex: 1 }}>
      <ScreenHeight />
      <NavigationContainer ref={navigation}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Chat">
            {() => (
              <ChatScreen
                name={PARENT}
                ports={store.ports}
                server={server}
                connection={store.connection}
                plans={store.plans}
                chat={main.chat}
                api={main.api}
                outbox={store.outbox}
                asks={store.asks}
                attachments={store.attachmentsOf(PARENT)}
                dictation={store.dictationOf(PARENT)}
                media={device.media}
                copy={device.copy}
                onTitle={() => {}}
                onBack={() => {}}
                onMenu={() => {}}
                onGlance={() => {}}
                onNext={() => {}}
                onQuestions={() => {}}
                side={{ sides: store.sides, chatOf: (name) => store.chatOf(name, server).chat, open: () => navigation.navigate('Side') }}
              />
            )}
          </Stack.Screen>
          <Stack.Screen name="Side" options={sheetOptions}>
            {() => (
              <SideChat
                parent={PARENT}
                ports={store.ports}
                server={server}
                connection={store.connection}
                sides={store.sides}
                chatOf={(name) => store.chatOf(name, server)}
                outbox={store.outbox}
                asks={store.asks}
                attachments={store.attachmentsOf(`side:${PARENT}`, PARENT)}
                dictation={store.dictationOf(`side:${PARENT}`)}
                media={device.media}
                copy={device.copy}
                demo={false}
                onClose={() => navigation.goBack()}
                inputRef={inputRef}
              />
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </View>
  )
}

const stores: Store[] = []

let dismiss: () => Promise<void> = async () => {}

const openSheet = async (initial: number) => {
  await dismiss()
  stored.clear()
  detent = initial
  const store = createStore(device)
  stores.push(store)
  store.use(server)
  store.connection.start()
  await waitFor(() => expect(store.connection.link()).toBe('live'), SLOW)
  await stopSide(store)
  await waitFor(() => expect(Object.keys(store.connection.state()?.runtime.sides ?? {})).toEqual([]), SLOW)
  const inputRef = createRef<TextInputRef>()
  const navigation = createNavigationContainerRef<{ Chat: undefined; Side: undefined }>()
  await render(<Sheet key={stores.length} store={store} inputRef={inputRef} navigation={navigation} />)
  await waitFor(() => expect(navigation.isReady()).toBe(true))
  await wait(800)
  navigation.navigate('Side')
  dismiss = async () => {
    inputRef.current?.blur()
    if (navigation.canGoBack()) navigation.goBack()
    await wait(800)
    store.end()
    store.connection.stop()
  }
  await waitFor(() => expect(inputRef.current).not.toBe(null), SLOW)
  await wait(800)
  return { store, inputRef, navigation }
}

const answered = async (store: Store) => {
  await waitFor(() => expect(store.sides.of(PARENT).phase).toBe('open'), SLOW)
  const { chat } = store.chatOf(store.sides.of(PARENT).name!, server)
  await waitFor(() => {
    const { working, turns } = chat.state()
    expect(!working && turns.some((turn) => turn.role === 'assistant')).toBe(true)
  }, SLOW)
  return chat
}

const bottomOf = (input: TextInputRef) => {
  const { y, height } = input.getFrameInWindow()
  return y + height
}

const keyboardUpAndDown = async (input: TextInputRef, at: string) => {
  await pose(`${at}-keyboard-down`)
  const closed = bottomOf(input)
  expect(closed).toBeLessThanOrEqual(screen)
  expect(closed).toBeGreaterThan(screen - 130)
  await waitFor(() => {
    input.focus()
    expect(bottomOf(input)).toBeLessThan(screen - 250)
  }, SLOW)
  await wait(800)
  expect(input.getFrameInWindow().y).toBeGreaterThan(0)
  expect(bottomOf(input)).toBeLessThanOrEqual(screen - keyboard)
  await pose(`${at}-keyboard-up`)
  input.blur()
  await waitFor(() => expect(Math.abs(bottomOf(input) - closed)).toBeLessThan(2), SLOW)
}

beforeAll(async () => {
  const paired = await pair(ports, URL, CODE, 'Harness')
  if ('error' in paired) throw new Error(paired.message)
  server = paired
})

afterAll(async () => {
  await dismiss()
  await ports.secrets.write(null)
})

describe('side chat sheet', () => {
  it('asks a question and keeps the box above the keyboard at both detents', async () => {
    const { store, inputRef, navigation } = await openSheet(0)
    await pose('low-empty')
    void store.sides.ask(PARENT, QUESTION)
    expect(store.sides.of(PARENT).phase).toBe('opening')
    await wait(150)
    const chat = await answered(store)
    const { at } = store.sides.of(PARENT)
    expect(chat.state().turns.every((turn) => (turn.ts ?? 0) >= at!)).toBe(true)
    await wait(800)
    await keyboardUpAndDown(inputRef.current!, 'low')
    navigation.goBack()
    await waitFor(() => expect(inputRef.current).toBe(null), SLOW)
    detent = 1
    navigation.navigate('Side')
    await waitFor(() => expect(inputRef.current).not.toBe(null), SLOW)
    await wait(800)
    await keyboardUpAndDown(inputRef.current!, 'high')
  }, TIMEOUT)

  it('keeps the draft while the sheet is closed and shows the dot on the chat', async () => {
    const { store, inputRef, navigation } = await openSheet(0)
    void store.sides.ask(PARENT, QUESTION)
    await answered(store)
    const name = store.sides.of(PARENT).name!
    inputRef.current!.focus()
    store.outbox.setDraft(name, 'half a question')
    await waitFor(() => expect(inputRef.current!.text).toBe('half a question'), SLOW)
    Keyboard.dismiss()
    navigation.goBack()
    await waitFor(() => expect(inputRef.current).toBe(null), SLOW)
    await store.write('send', { session: name, text: 'And the tests?' })
    await pose('chat-dot')
    navigation.navigate('Side')
    await waitFor(() => expect(inputRef.current?.text).toBe('half a question'), SLOW)
  }, TIMEOUT)

  it('says that the side chat is gone and moves the draft to the next one', async () => {
    const { store, inputRef } = await openSheet(1)
    void store.sides.ask(PARENT, QUESTION)
    await answered(store)
    const name = store.sides.of(PARENT).name!
    store.outbox.setDraft(name, 'not sent yet')
    await store.write('stop', { session: name })
    await waitFor(() => expect(store.sides.of(PARENT).phase).toBe('gone'), SLOW)
    await waitFor(() => expect(inputRef.current!.text).toBe('not sent yet'), SLOW)
    expect(store.outbox.draft(`side:${PARENT}`)).toBe('not sent yet')
    await pose('gone')
  }, TIMEOUT)

  it('can be discarded while the copy starts', async () => {
    const { store } = await openSheet(0)
    void store.sides.ask(PARENT, QUESTION)
    await wait(100)
    await store.sides.discard(PARENT)
    expect(store.sides.of(PARENT).phase).toBe('none')
    await wait(2000)
    expect(store.sides.of(PARENT).phase).toBe('none')
  }, TIMEOUT)
})

describe('side chat route', () => {
  it('opens over the chat and closes back to it', async () => {
    await dismiss()
    stored.clear()
    const navigation = createNavigationContainerRef<Routes>()
    await render(<App device={device} navigation={navigation} />)
    await waitFor(() => expect(navigation.isReady()).toBe(true), SLOW)
    navigation.navigate('Chat', { name: PARENT })
    await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('Chat'))
    await wait(800)
    navigation.navigate('Side', { name: PARENT })
    await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('Side'))
    await wait(800)
    navigation.goBack()
    await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('Chat'))
  }, TIMEOUT)
})
