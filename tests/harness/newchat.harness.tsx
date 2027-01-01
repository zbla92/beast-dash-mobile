import { useEffect } from 'react'
import { createStackNavigator, NavigationContainer, useNavigation } from 'nitro-ui-navigation'
import { describe, expect, fn, it, render, waitFor } from 'nitro-ui-harness'
import type { Connection } from '../../src/core/contract'
import { createNewChat } from '../../src/core/newchat'
import { NewChat } from '../../src/ui/NewChat'
import { createScreen, Tree } from './screen'

const state = {
  host: { home: '/home/me', devRoot: '/home/me/dev', accounts: ['personal', 'company'] },
  settings: {},
  projects: [
    { id: 'shop', name: 'shop', path: '/home/me/dev/shop' },
    { id: 'weather', name: 'weather', path: '/home/me/dev/weather' },
  ],
  runtime: { ts: 0, sessions: [] },
}
const connection = { subscribe: () => () => {}, link: () => 'live', state: () => state, savedAt: () => null, slow: () => false } as unknown as Connection
const Stack = createStackNavigator<{ List: undefined; NewChat: undefined }>()

function List() {
  const navigation = useNavigation<{ navigate(name: 'NewChat'): void }>()
  useEffect(() => navigation.navigate('NewChat'), [navigation])
  return null
}

describe('new chat', () => {
  it('has the accounts above the projects and no message field, and opens an empty chat', async () => {
    const screen = createScreen()
    const onOpen = fn((_: string) => {})
    const chatNew = fn(async () => ({ ok: true, data: { ok: true, name: 'claude-new' } }))
    const stored = new Map<string, string>()
    const creator = createNewChat({
      kv: { get: (key) => stored.get(key) ?? null, set: (key, value) => void stored.set(key, value), remove: (key) => void stored.delete(key) },
      api: { chatNew: chatNew as never },
      link: () => 'live',
      onUnpaired: () => {},
    })
    await render(
      <Tree ref={screen.ref}>
        <NavigationContainer>
          <Stack.Navigator screenOptions={{ headerShown: false }}>
            <Stack.Screen name="NewChat">{() => <NewChat connection={connection} creator={creator} onOpen={onOpen} />}</Stack.Screen>
          </Stack.Navigator>
        </NavigationContainer>
      </Tree>,
    )
    await waitFor(() => expect(screen.has('Start in shop')).toBe(true))
    const text = screen.text()
    expect(text.indexOf('ACCOUNT')).toBeGreaterThan(-1)
    expect(text.indexOf('ACCOUNT')).toBeLessThan(text.indexOf('PROJECT'))
    expect(text).not.toContain('First message')
    await screen.tap('company')
    await screen.tap('weather')
    await waitFor(() => expect(screen.has('Start in weather')).toBe(true))
    await screen.tap('Start in weather')
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('claude-new'))
    expect(chatNew).toHaveBeenCalledWith({ target: { kind: 'project', id: 'weather' }, account: 'company', empty: true })
  })

  it('offers only the way back to the list when the start is not confirmed', async () => {
    const screen = createScreen()
    const chatNew = fn(async () => ({ ok: false, failure: 'lost', status: null, error: 'lost' }))
    const creator = createNewChat({
      kv: { get: () => null, set: () => {}, remove: () => {} },
      api: { chatNew: chatNew as never },
      link: () => 'live',
      onUnpaired: () => {},
    })
    await render(
      <Tree ref={screen.ref}>
        <NavigationContainer>
          <Stack.Navigator screenOptions={{ headerShown: false }}>
            <Stack.Screen name="List" component={List} />
            <Stack.Screen name="NewChat">{() => <NewChat connection={connection} creator={creator} onOpen={() => {}} />}</Stack.Screen>
          </Stack.Navigator>
        </NavigationContainer>
      </Tree>,
    )
    await screen.tap('Start in shop')
    await waitFor(() => expect(screen.has('Back to the list')).toBe(true))
    expect(screen.has('Try again')).toBe(false)
    await screen.tap('Back to the list')
    await waitFor(() => expect(screen.has('Back to the list')).toBe(false))
    expect(chatNew).toHaveBeenCalledTimes(1)
  })
})
