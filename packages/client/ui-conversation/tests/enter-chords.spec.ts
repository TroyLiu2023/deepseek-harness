import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ENTER_CHORDS, ENTER_CHORDS, ENTER_CHORD_LAYOUTS, enterChordAction, enterChordsOf, withEnterChord,
} from '../src/submission-settings.ts'

const ACTIONS = ['send', 'newline', 'complementary'] as const

/** Whether an assignment gives every action its own chord. */
function oneChordPerAction(layout: object): boolean {
  return new Set(Object.values(layout)).size === ACTIONS.length
}

describe('Enter chord assignment', () => {
  it('lists six assignments that each give every action one of the three chords', () => {
    expect(new Set(ENTER_CHORD_LAYOUTS).size).toBe(6)
    for (const layout of ENTER_CHORD_LAYOUTS) {
      expect(oneChordPerAction(layout)).toBe(true)
      expect(Object.values(layout).every(chord => ENTER_CHORDS.includes(chord))).toBe(true)
      // The send and newline chords alone identify the assignment.
      expect(ENTER_CHORD_LAYOUTS.filter(other => other.send === layout.send && other.newline === layout.newline)).toEqual([layout])
      expect(enterChordsOf(layout.send, layout.newline)).toBe(layout)
    }
    expect(DEFAULT_ENTER_CHORDS).toEqual({ send: 'enter', newline: 'shift-enter', complementary: 'primary-enter' })
  })

  it('names the action each chord triggers', () => {
    expect(enterChordAction(DEFAULT_ENTER_CHORDS, 'enter')).toBe('send')
    expect(enterChordAction(DEFAULT_ENTER_CHORDS, 'shift-enter')).toBe('newline')
    expect(enterChordAction(DEFAULT_ENTER_CHORDS, 'primary-enter')).toBe('complementary')
  })

  it('moves the acted-on action to the picked chord and gives its old chord to the action that held the picked one', () => {
    expect(withEnterChord(DEFAULT_ENTER_CHORDS, 'send', 'primary-enter'))
      .toEqual({ send: 'primary-enter', newline: 'shift-enter', complementary: 'enter' })
    expect(withEnterChord(DEFAULT_ENTER_CHORDS, 'send', 'shift-enter'))
      .toEqual({ send: 'shift-enter', newline: 'enter', complementary: 'primary-enter' })
    expect(withEnterChord(DEFAULT_ENTER_CHORDS, 'newline', 'primary-enter'))
      .toEqual({ send: 'enter', newline: 'primary-enter', complementary: 'shift-enter' })
    expect(withEnterChord(DEFAULT_ENTER_CHORDS, 'complementary', 'enter'))
      .toEqual({ send: 'primary-enter', newline: 'shift-enter', complementary: 'enter' })
    expect(withEnterChord(DEFAULT_ENTER_CHORDS, 'complementary', 'shift-enter'))
      .toEqual({ send: 'enter', newline: 'primary-enter', complementary: 'shift-enter' })
  })

  it('returns the same assignment object when the action already holds the chord', () => {
    for (const layout of ENTER_CHORD_LAYOUTS) {
      for (const action of ACTIONS) expect(withEnterChord(layout, action, layout[action])).toBe(layout)
    }
  })

  it('resolves every assignment, action, and chord to a shared one-chord-per-action assignment', () => {
    for (const layout of ENTER_CHORD_LAYOUTS) {
      for (const action of ACTIONS) {
        for (const chord of ENTER_CHORDS) {
          const next = withEnterChord(layout, action, chord)
          expect(ENTER_CHORD_LAYOUTS).toContain(next)
          expect(next[action]).toBe(chord)
          expect(oneChordPerAction(next)).toBe(true)
          const displaced = enterChordAction(layout, chord)
          // The action that held the picked chord ends on the acted-on action's old chord.
          expect(next[displaced]).toBe(layout[action])
        }
      }
    }
  })
})
