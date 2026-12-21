/** General Settings row assigning the three Enter chords to composer actions. */
import { useCallback, useId, useState } from 'react'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ENTER_CHORDS, type EnterChord, type EnterChordAction, type EnterChords } from '../../submission-settings.ts'
import { ENTER_CHORD_LABEL_KEYS } from '../contract/composer-submission.ts'
import type { ConversationKey } from '../locales.ts'
import css from './EnterChordsRow.module.css'

/** Registration-side chord-assignment face. */
export interface EnterChordsRowInjected {
  hooks: {
    /** Persisted chord assignment bound as useEnterChords. */
    enterChords: SnapshotStore<EnterChords>
  }
  /** Give one composer action an Enter chord; the action that held the chord swaps. */
  setEnterChord(action: EnterChordAction, chord: EnterChord): void
}

/** Full Settings-row props. */
export type EnterChordsRowProps =
  PropsRuntime<'settings.general.group.interaction.item'>
  & PropsLocale<'conversation'>
  & InjectFace<EnterChordsRowInjected>

/** Composer actions in display order, each with the label the shortcut reference shows. */
const ACTIONS: readonly {
  action: EnterChordAction
  label: ConversationKey
}[] = [
  { action: 'send', label: 'input.send' },
  { action: 'newline', label: 'shortcut.newline' },
  { action: 'complementary', label: 'shortcut.complementary' },
]

/**
 * Render one action's chord selector.
 * @param props - the action, its label, the chord it holds, and the assignment action.
 * @returns the selector row.
 */
function ChordSelect({ action, label, chord, onPick, t }: {
  action: EnterChordAction
  label: string
  chord: EnterChord
  onPick: EnterChordsRowInjected['setEnterChord']
  t: EnterChordsRowProps['t']
}) {
  const [open, setOpen] = useState(false)
  const labelId = useId()
  const valueId = useId()
  const closeMenu = useCallback((): void => { setOpen(false) }, [])
  const selectChord = useCallback((id: string): void => {
    setOpen(false)
    onPick(action, id as EnterChord)
  }, [action, onPick])
  return (
    <li className={css.choice}>
      <span id={labelId} className={css.choiceLabel}>{label}</span>
      <Menu
        open={open}
        onClose={closeMenu}
        items={ENTER_CHORDS.map(candidate => ({ id: candidate, label: t(ENTER_CHORD_LABEL_KEYS[candidate]) }))}
        selectedId={chord}
        onSelect={selectChord}
        align="end"
        portal
        anchor={(
          <button
            type="button"
            className={css.selector}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-labelledby={`${labelId} ${valueId}`}
            onClick={() => { setOpen(value => !value) }}
          >
            <span id={valueId}>{t(ENTER_CHORD_LABEL_KEYS[chord])}</span>
            <IconChevronDownOutlineRegular className={css.chevron} />
          </button>
        )}
      />
    </li>
  )
}

/**
 * Render the Enter-chord assignment row.
 * @param props - composed Settings slot props.
 * @returns the assignment row.
 */
export function EnterChordsRow({ useEnterChords, setEnterChord, t }: EnterChordsRowProps) {
  const chords = useEnterChords(value => value)
  return (
    <div className={css.root} role="group" aria-label={t('settings.chords.title')}>
      <div className={css.intro}>
        <div className={css.title}>{t('settings.chords.title')}</div>
        <div className={css.desc}>{t('settings.chords.description')}</div>
      </div>
      <ul className={css.choices}>
        {ACTIONS.map(({ action, label }) => (
          <ChordSelect
            key={action}
            action={action}
            label={t(label)}
            chord={chords[action]}
            onPick={setEnterChord}
            t={t}
          />
        ))}
      </ul>
    </div>
  )
}
