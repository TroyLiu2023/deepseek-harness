/**
 * Composer submission policy. It owns the live busy-Enter preference and the
 * Enter-chord assignment, and resolves submission gestures into queue/steer
 * delivery modes; Host and Agent keep the actual delivery-window authority.
 */
import {
  createSnapshotStore, type SnapshotStore,
} from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type {
  BusyEnterBehavior, ComposerSubmitGesture, InputSubmitMode,
} from '../contract/composer-submission.ts'
import {
  BUSY_ENTER_FIELD, DEFAULT_BUSY_ENTER_BEHAVIOR, DEFAULT_ENTER_CHORDS, ENTER_CHORDS_FIELD,
  enterChordsOf, withEnterChord,
} from '../../submission-settings.ts'
import type {
  ConversationSettings, EnterChord, EnterChordAction, EnterChords,
} from '../../submission-settings.ts'

export { DEFAULT_BUSY_ENTER_BEHAVIOR } from '../../submission-settings.ts'

/**
 * Resolve one submission gesture against the busy-Enter preference. The send
 * chord and the primary Send button share the `enter` gesture, so the button
 * delivers exactly what the send chord would. Direct `steer` is intentionally
 * best-effort: AgentLoop turns a closed-window submission into the next waking
 * Queue item.
 * @param preferred - the live busy-Enter preference.
 * @param running - whether the addressed agent currently reports busy.
 * @param gesture - the send chord (or the Send button) or the complementary chord.
 * @param steeringAvailable - whether this session transport supports steering.
 * @returns Queue outside steer-capable busy state; otherwise the preferred mode or its opposite.
 */
export function resolveSubmitMode(
  preferred: BusyEnterBehavior,
  running: boolean,
  gesture: ComposerSubmitGesture,
  steeringAvailable: boolean,
): InputSubmitMode {
  if (!running || !steeringAvailable) return 'queue'
  if (gesture === 'enter') return preferred
  return preferred === 'queue' ? 'steer' : 'queue'
}

/**
 * Busy-Enter preference and Enter-chord assignment shared by the composer bar,
 * the Settings rows, and the fixed shortcut rows: live stores the bar's
 * submission gestures and Send label read, backed by the Host user-settings
 * document when one is composed.
 */
export class ComposerSubmissionPolicy {
  /** Reactive preference source for the composer bar and the Settings row. */
  readonly busyEnter: SnapshotStore<BusyEnterBehavior> = createSnapshotStore(DEFAULT_BUSY_ENTER_BEHAVIOR)
  /** Reactive chord assignment for the composer keymap, the Settings row, and the fixed shortcut rows. */
  readonly enterChords: SnapshotStore<EnterChords> = createSnapshotStore(DEFAULT_ENTER_CHORDS)
  private readonly unsubscribe: (() => void) | undefined
  private readonly host: ConfigForm<ConversationSettings> | undefined

  /**
   * @param host Shared configuration form; omitted keeps the browser-local default.
   */
  constructor(host?: ConfigForm<ConversationSettings>) {
    this.host = host
    if (host !== undefined) {
      this.unsubscribe = host.subscribe(() => { this.adopt(host) })
      this.adopt(host)
    }
  }

  /** Release the preference subscription. */
  dispose(): void { this.unsubscribe?.() }

  /**
   * Change the busy-state submission behavior; the live value publishes
   * before the durable write starts.
   * @param behavior - Queue or Steer.
   */
  setBusyEnter(behavior: BusyEnterBehavior): void {
    if (this.busyEnter.getSnapshot() === behavior) return
    this.busyEnter.set(behavior)
    void this.host?.set(BUSY_ENTER_FIELD, behavior)
  }

  /**
   * Give one composer action an Enter chord; the action that held the chord
   * takes the chord `action` held. The live value publishes before the durable
   * write starts, and an assignment that does not change writes nothing.
   * @param action - action that receives the chord.
   * @param chord - chord it receives.
   */
  setEnterChord(action: EnterChordAction, chord: EnterChord): void {
    const current = this.enterChords.getSnapshot()
    const next = withEnterChord(current, action, chord)
    if (next === current) return
    this.enterChords.set(next)
    void this.host?.set(ENTER_CHORDS_FIELD, next)
  }

  /**
   * Adopt the scope's accepted durable values without writing them back. Each
   * accepted assignment resolves to its shared object, so an unchanged value
   * keeps its identity.
   * @param host - the constructor-narrowed scope driving this adoption.
   */
  private adopt(host: ConfigForm<ConversationSettings>): void {
    const section = host.getSnapshot().value
    if (section === undefined) return
    if (this.busyEnter.getSnapshot() !== section.busyEnter) this.busyEnter.set(section.busyEnter)
    const enterChords = enterChordsOf(section.enterChords.send, section.enterChords.newline)
    if (this.enterChords.getSnapshot() !== enterChords) this.enterChords.set(enterChords)
  }
}
