import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished } from 'vitest'
import * as HostPlugin from '../src/index.ts'
import { liveConfig, omitsGeneratedPage } from '../../../settings/settings/tests/live-config.ts'
import { plainConfig } from '../../../settings/settings/src/schema.ts'
import {
  DEFAULT_BUSY_ENTER_BEHAVIOR,
} from '@deepseek-ai/dsh-client-ui-conversation'
import { DEFAULT_ENTER_CHORDS, ENTER_CHORD_LAYOUTS } from '../src/submission-settings.ts'


describe('ui-conversation host', () => {
  it('registers, validates, and disposes the durable busy-Enter preference', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(SessionStore)
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    const configuration = await liveConfig(ctx, HostPlugin)
    const { fiber } = configuration
    expect(plainConfig(configuration.fiber.effectiveConfig)).toEqual({
      busyEnter: DEFAULT_BUSY_ENTER_BEHAVIOR, enterChords: DEFAULT_ENTER_CHORDS, maxConcurrentFileUploads: 2,
    })
    await configuration.update({ busyEnter: 'steer' })
    expect(plainConfig(configuration.fiber.effectiveConfig))
      .toEqual({ busyEnter: 'steer', enterChords: DEFAULT_ENTER_CHORDS, maxConcurrentFileUploads: 2 })
    await expect(configuration.update({ busyEnter: 'invalid' })).rejects.toThrow()
    await fiber.dispose()
  })

  it('accepts only one-chord-per-action Enter assignments', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(SessionStore)
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    const configuration = await liveConfig(ctx, HostPlugin)
    const { fiber } = configuration
    // Cmd/Ctrl+Enter sends, Enter breaks the line, Shift+Enter complements.
    const swapped = ENTER_CHORD_LAYOUTS[4]
    await configuration.update({ enterChords: swapped })
    expect(plainConfig(fiber.effectiveConfig)).toEqual({
      busyEnter: DEFAULT_BUSY_ENTER_BEHAVIOR, enterChords: swapped, maxConcurrentFileUploads: 2,
    })
    // Two actions on one chord, and a chord outside the three Enter chords, are both refused.
    await expect(configuration.update({
      enterChords: { send: 'enter', newline: 'enter', complementary: 'shift-enter' },
    })).rejects.toThrow()
    await expect(configuration.update({
      enterChords: { send: 'enter', newline: 'shift-enter', complementary: 'alt-enter' },
    })).rejects.toThrow()
    expect(plainConfig(fiber.effectiveConfig)).toEqual({
      busyEnter: DEFAULT_BUSY_ENTER_BEHAVIOR, enterChords: swapped, maxConcurrentFileUploads: 2,
    })
    await fiber.dispose()
  })
})

it('keeps its own instance off the generated Settings pages', () => omitsGeneratedPage(async (ctx) => {
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  return ctx.plugin(HostPlugin)
}))
