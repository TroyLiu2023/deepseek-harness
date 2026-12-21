/** Conversation plugin configuration shared by the Host and Client faces; types only. */
import type { Volatile } from '@deepseek-ai/cordis'
import type { BusyEnterBehavior, EnterChords } from './submission-settings.ts'

/** Live preferences; the browser receives every field through its synced Config. */
export interface ConversationConfig {
  /** Delivery mode of the send key and Send button while a turn is running. */
  busyEnter: Volatile<BusyEnterBehavior>
  /** Enter chords assigned to sending, line breaks, and the complementary action. */
  enterChords: Volatile<EnterChords>
  /** Maximum generic-file uploads allowed to run concurrently in browser Workers. */
  maxConcurrentFileUploads: Volatile<number>
}
