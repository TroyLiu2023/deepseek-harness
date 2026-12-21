// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import {
  ComposerSubmissionPolicy, DEFAULT_BUSY_ENTER_BEHAVIOR, resolveSubmitMode,
} from '../src/client/input/submission-policy.ts'
import { DEFAULT_ENTER_CHORDS, ENTER_CHORD_LAYOUTS } from '../src/submission-settings.ts'
import type { ConversationSettings } from '../src/submission-settings.ts'

describe('resolveSubmitMode', () => {
  it('queues outside steer-capable busy state and applies the preference to the enter gesture', () => {
    expect(resolveSubmitMode('queue', false, 'enter', true)).toBe('queue')
    expect(resolveSubmitMode('queue', false, 'accelerated', true)).toBe('queue')
    expect(resolveSubmitMode('queue', true, 'enter', true)).toBe('queue')
    expect(resolveSubmitMode('queue', true, 'accelerated', true)).toBe('steer')
    expect(resolveSubmitMode('queue', true, 'enter', false)).toBe('queue')
    expect(resolveSubmitMode('queue', true, 'accelerated', false)).toBe('queue')

    expect(resolveSubmitMode('steer', true, 'enter', true)).toBe('steer')
    expect(resolveSubmitMode('steer', true, 'accelerated', true)).toBe('queue')
    expect(resolveSubmitMode('steer', false, 'enter', true)).toBe('queue')
    expect(resolveSubmitMode('steer', false, 'accelerated', true)).toBe('queue')
    expect(resolveSubmitMode('steer', true, 'enter', false)).toBe('queue')
  })
})

describe('ComposerSubmissionPolicy', () => {
  it('defaults to Queue and publishes preference changes', () => {
    const policy = new ComposerSubmissionPolicy()
    expect(policy.busyEnter.getSnapshot()).toBe(DEFAULT_BUSY_ENTER_BEHAVIOR)

    const changed = vi.fn()
    policy.busyEnter.subscribe(changed)
    policy.setBusyEnter('steer')
    expect(changed).toHaveBeenCalledTimes(1)
    expect(policy.busyEnter.getSnapshot()).toBe('steer')
  })

  it('writes an explicit change through the scope after publishing it locally', () => {
    const host = stubConfigForm<ConversationSettings>()
    const observed: string[] = []
    let liveBehavior = (): string => 'unconstructed'
    const scope: typeof host.scope = {
      ...host.scope,
      set: (field, value) => {
        observed.push(`${field}=${String(value)}:${liveBehavior()}`)
        return host.scope.set(field, value)
      },
    }
    const policy = new ComposerSubmissionPolicy(scope)
    liveBehavior = () => policy.busyEnter.getSnapshot()
    policy.setBusyEnter('steer')
    expect(observed).toEqual(['busyEnter=steer:steer'])
    expect(host.set).toHaveBeenCalledWith('busyEnter', 'steer')
    expect(host.set).toHaveBeenCalledOnce()
  })

  it('adopts a Host preference without writing it back and leaves an identical write untouched', () => {
    const host = stubConfigForm<ConversationSettings>()
    const policy = new ComposerSubmissionPolicy(host.scope)
    host.publish({ status: 'ready', value: { busyEnter: 'steer', enterChords: DEFAULT_ENTER_CHORDS }, revision: 1, writable: true })
    expect(policy.busyEnter.getSnapshot()).toBe('steer')
    policy.setBusyEnter('steer')
    expect(host.set).not.toHaveBeenCalled()
    host.publish({ value: { busyEnter: 'steer', enterChords: DEFAULT_ENTER_CHORDS }, revision: 2 })
    expect(policy.busyEnter.getSnapshot()).toBe('steer')
  })

  it('adopts a section already standing at construction', () => {
    const host = stubConfigForm<ConversationSettings>()
    host.publish({ status: 'ready', value: { busyEnter: 'steer', enterChords: DEFAULT_ENTER_CHORDS }, revision: 1, writable: true })
    const policy = new ComposerSubmissionPolicy(host.scope)
    expect(policy.busyEnter.getSnapshot()).toBe('steer')
  })

  it('swaps the chord of the action that held the picked one and writes after publishing', () => {
    const host = stubConfigForm<ConversationSettings>()
    const policy = new ComposerSubmissionPolicy(host.scope)
    const changed = vi.fn()
    policy.enterChords.subscribe(changed)
    expect(policy.enterChords.getSnapshot()).toBe(DEFAULT_ENTER_CHORDS)

    // Complementary held Cmd/Ctrl+Enter, so it takes the Enter the send action gave up.
    policy.setEnterChord('send', 'primary-enter')
    expect(policy.enterChords.getSnapshot()).toEqual({ send: 'primary-enter', newline: 'shift-enter', complementary: 'enter' })
    expect(changed).toHaveBeenCalledTimes(1)
    expect(host.set).toHaveBeenCalledWith('enterChords', { send: 'primary-enter', newline: 'shift-enter', complementary: 'enter' })
  })

  it('leaves the assignment and the Host untouched when the action already holds the chord', () => {
    const host = stubConfigForm<ConversationSettings>()
    const policy = new ComposerSubmissionPolicy(host.scope)
    const before = policy.enterChords.getSnapshot()
    policy.setEnterChord('newline', 'shift-enter')
    expect(policy.enterChords.getSnapshot()).toBe(before)
    expect(host.set).not.toHaveBeenCalled()
  })

  it('adopts a Host assignment as its shared object and keeps that identity across an equal republish', () => {
    const host = stubConfigForm<ConversationSettings>()
    const policy = new ComposerSubmissionPolicy(host.scope)
    host.publish({ status: 'ready', value: { busyEnter: 'queue', enterChords: ENTER_CHORD_LAYOUTS[2] }, revision: 1, writable: true })
    const adopted = policy.enterChords.getSnapshot()
    expect(adopted).toBe(ENTER_CHORD_LAYOUTS[2])

    const changed = vi.fn()
    policy.enterChords.subscribe(changed)
    host.publish({ value: { busyEnter: 'queue', enterChords: { ...ENTER_CHORD_LAYOUTS[2] } }, revision: 2 })
    expect(policy.enterChords.getSnapshot()).toBe(adopted)
    expect(changed).not.toHaveBeenCalled()
    expect(host.set).not.toHaveBeenCalled()
  })
})
