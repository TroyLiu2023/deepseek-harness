/** Conversation composer preferences stored in the Host user-settings document. */

import z from '@deepseek-ai/schemastery'

/** Settings namespace owned by the conversation plugin. */
export const CONVERSATION_SETTINGS_NAMESPACE = 'ui-conversation'

/** Field carrying the delivery mode for the send key while an agent is busy. */
export const BUSY_ENTER_FIELD = 'busyEnter'

/** Busy-Enter behaviors accepted at settings and input boundaries. */
export const BUSY_ENTER_BEHAVIORS = ['queue', 'steer'] as const

/** Configurable meaning of the send key while the addressed agent is busy. */
export type BusyEnterBehavior = typeof BUSY_ENTER_BEHAVIORS[number]

/** Default preserves Enter-as-Queue for running conversations. */
export const DEFAULT_BUSY_ENTER_BEHAVIOR: BusyEnterBehavior = 'queue'

/** Enter chords the composer distinguishes, in reference order. */
export const ENTER_CHORDS = ['enter', 'shift-enter', 'primary-enter'] as const

/** One Enter chord: plain, with Shift, or with the platform primary modifier. */
export type EnterChord = typeof ENTER_CHORDS[number]

/** Composer action an Enter chord triggers: submit, insert a line break, or submit with the other delivery mode. */
export type EnterChordAction = 'send' | 'newline' | 'complementary'

/** Every valid chord assignment, one distinct chord per action; the first is the default. */
export const ENTER_CHORD_LAYOUTS = [
  { send: 'enter', newline: 'shift-enter', complementary: 'primary-enter' },
  { send: 'enter', newline: 'primary-enter', complementary: 'shift-enter' },
  { send: 'shift-enter', newline: 'enter', complementary: 'primary-enter' },
  { send: 'shift-enter', newline: 'primary-enter', complementary: 'enter' },
  { send: 'primary-enter', newline: 'enter', complementary: 'shift-enter' },
  { send: 'primary-enter', newline: 'shift-enter', complementary: 'enter' },
] as const

/** Assignment of the Enter chords to the composer actions; always one of {@link ENTER_CHORD_LAYOUTS}. */
export type EnterChords = (typeof ENTER_CHORD_LAYOUTS)[number]

/** Field carrying the Enter-chord assignment. */
export const ENTER_CHORDS_FIELD = 'enterChords'

/** Default sends on Enter, breaks the line on Shift+Enter, and complements on Cmd/Ctrl+Enter. */
export const DEFAULT_ENTER_CHORDS: EnterChords = ENTER_CHORD_LAYOUTS[0]

/*
 * Assignment for each send and newline chord; the complementary action takes the
 * remaining chord. An entry whose two chords match is never read, because an
 * assignment gives every action its own chord.
 */
const BY_SEND_AND_NEWLINE: Readonly<Record<EnterChord, Readonly<Record<EnterChord, EnterChords>>>> = {
  enter: { enter: ENTER_CHORD_LAYOUTS[0], 'shift-enter': ENTER_CHORD_LAYOUTS[0], 'primary-enter': ENTER_CHORD_LAYOUTS[1] },
  'shift-enter': { enter: ENTER_CHORD_LAYOUTS[2], 'shift-enter': ENTER_CHORD_LAYOUTS[2], 'primary-enter': ENTER_CHORD_LAYOUTS[3] },
  'primary-enter': { enter: ENTER_CHORD_LAYOUTS[4], 'shift-enter': ENTER_CHORD_LAYOUTS[5], 'primary-enter': ENTER_CHORD_LAYOUTS[4] },
}

/**
 * Resolve the assignment that gives `send` and `newline` these chords.
 * @param send - chord of the send action.
 * @param newline - chord of the newline action.
 * @returns the shared assignment object, so equal assignments keep one identity.
 */
export function enterChordsOf(send: EnterChord, newline: EnterChord): EnterChords {
  return BY_SEND_AND_NEWLINE[send][newline]
}

/**
 * Name the action a chord triggers under an assignment.
 * @param layout - current assignment.
 * @param chord - chord pressed.
 * @returns the action assigned to that chord.
 */
export function enterChordAction(layout: EnterChords, chord: EnterChord): EnterChordAction {
  if (layout.send === chord) return 'send'
  if (layout.newline === chord) return 'newline'
  return 'complementary'
}

/**
 * Give one action a chord. The action that held that chord takes the chord
 * `action` held, so every action keeps its own chord.
 * @param layout - current assignment.
 * @param action - action that receives the chord.
 * @param chord - chord it receives.
 * @returns the resulting shared assignment, or `layout` when `action` already holds the chord.
 */
export function withEnterChord(layout: EnterChords, action: EnterChordAction, chord: EnterChord): EnterChords {
  if (layout[action] === chord) return layout
  const displaced = enterChordAction(layout, chord)
  const afterSwap = (target: EnterChordAction): EnterChord => {
    if (target === action) return chord
    if (target === displaced) return layout[action]
    return layout[target]
  }
  return enterChordsOf(afterSwap('send'), afterSwap('newline'))
}

/** Durable conversation section shared by the Host schema and the browser scope. */
export interface ConversationSettings {
  /** Delivery mode for the send key while the addressed agent is busy. */
  busyEnter: BusyEnterBehavior
  /** Enter chords assigned to sending, line breaks, and the complementary action. */
  enterChords: EnterChords
}

/** Durable conversation schema; also the wire envelope the browser scope validates against. */
export const ConversationSettingsFields = {
  [BUSY_ENTER_FIELD]: z.union([...BUSY_ENTER_BEHAVIORS]).default(DEFAULT_BUSY_ENTER_BEHAVIOR),
  [ENTER_CHORDS_FIELD]: z.union(ENTER_CHORD_LAYOUTS.map(layout => z.const(layout))).default(DEFAULT_ENTER_CHORDS),
}

/** Schema for shared configuration values. */
export const ConversationSettingsSchema = z.object(ConversationSettingsFields)
