// @vitest-environment jsdom
import { contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { allowAllAccess, bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { EnterChordsRow } from '../src/client/settings/EnterChordsRow.tsx'
import type { EnterChordsRowProps } from '../src/client/settings/EnterChordsRow.tsx'
import { ComposerSubmissionPolicy } from '../src/client/input/submission-policy.ts'
import { en } from '../src/client/locales.ts'
import { ENTER_CHORD_LAYOUTS, type EnterChord, type EnterChordAction } from '../src/submission-settings.ts'

// Every fixture carries the resource hook the resources plugin merges into GlobalStandardProps.
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']

afterEach(() => {
  cleanup()
  localStorage.clear()
})

function emptySessions() {
  return bindSnapshotSelector(createSnapshotStore<SessionListState>({
    ids: [], byId: {}, phase: 'ready', projectionsBySession: {},
  }))
}

function emptyWorkspaces() {
  return bindSnapshotSelector(createSnapshotStore<WorkspaceSnapshot>({
    items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  }))
}

function noPendingInteraction() {
  return bindSnapshotSelector(createSnapshotStore<SessionStatusSnapshot>(new Map()))
}

function mount() {
  const policy = new ComposerSubmissionPolicy()
  const setEnterChord = vi.fn((action: EnterChordAction, chord: EnterChord) => { policy.setEnterChord(action, chord) })
  const props: EnterChordsRowProps = {
    usePanelInfo: selector => selector({ activePanelId: null }),
    useSessions: emptySessions(),
    useSessionStatus: noPendingInteraction(),
    useSessionRetainInfo: () => undefined,
    useResource,
    useWorkspaces: emptyWorkspaces(),
    ...allowAllAccess,
    useContextMenu: contextMenuHook(),
    ...responsiveHooks(), ...themeHooks(),
    useEnterChords: bindSnapshotSelector(policy.enterChords),
    setEnterChord,
    t: makeTranslate(en),
  }
  render(<EnterChordsRow {...props} />)
  return { policy, setEnterChord }
}

describe('EnterChordsRow', () => {
  it('shows each composer action with the chord it holds', () => {
    mount()
    const group = screen.getByRole('group', { name: 'Send key scheme' })
    expect(group).toBeDefined()
    expect(screen.getByText('The keys for sending, line breaks, and the complementary action; choosing a key already in use swaps the two'))
      .toBeDefined()
    expect(screen.getByRole('button', { name: 'Send message Enter' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'New line Shift+Enter' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Use the complementary Queue / Steer action Cmd/Ctrl+Enter' })).toBeDefined()
  })

  it('offers every chord, hands the picked one to its action, and follows the swap', () => {
    const b = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Send message Enter' }))
    expect(screen.getByRole('menuitem', { name: 'Enter' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: 'Shift+Enter' })).toBeDefined()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cmd/Ctrl+Enter' }))
    expect(b.setEnterChord).toHaveBeenCalledWith('send', 'primary-enter')
    // Complementary held Cmd/Ctrl+Enter, so it takes the Enter the send action gave up.
    expect(screen.getByRole('button', { name: 'Send message Cmd/Ctrl+Enter' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'New line Shift+Enter' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Use the complementary Queue / Steer action Enter' })).toBeDefined()
    expect(screen.queryByRole('menuitem')).toBeNull()
  })

  it('follows a later assignment change and closes on an outside press', () => {
    const b = mount()
    act(() => { b.policy.enterChords.set(ENTER_CHORD_LAYOUTS[3]) })
    expect(screen.getByRole('button', { name: 'Send message Shift+Enter' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Use the complementary Queue / Steer action Enter' })).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'New line Cmd/Ctrl+Enter' }))
    expect(screen.getByRole('menuitem', { name: 'Shift+Enter' })).toBeDefined()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menuitem')).toBeNull()
    expect(b.setEnterChord).not.toHaveBeenCalled()
  })
})
