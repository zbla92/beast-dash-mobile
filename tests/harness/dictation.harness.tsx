import { describe, expect, it, render, waitFor } from 'nitro-ui-harness'
import type { Dictation, DictationState } from '../../src/core/dictation'
import { VoicePanel } from '../../src/ui/Dictation'
import { createScreen, Tree } from './screen'

describe('dictation', () => {
  it('counts the time while it records', async () => {
    const state: DictationState = { phase: 'recording', startedAt: Date.now(), note: null, error: null, canRetry: false, redo: null }
    const dictation = { state: () => state, subscribe: () => () => {}, level: () => Math.random() } as unknown as Dictation
    const screen = createScreen()
    await render(<Tree ref={screen.ref}><VoicePanel dictation={dictation} /></Tree>)
    await waitFor(() => expect(screen.text()).toContain('0:00'))
    await waitFor(() => expect(screen.text()).toContain('0:02'), { timeout: 4000 })
  })
})
