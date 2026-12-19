/**
 * Requirement checks for this fork's own Desktop change: the Linux window icon
 * and close-to-quit. `main-startup.spec.ts` registers them so they run against
 * that file's Electron harness, and they read only what a window and the app
 * expose. Select them with `vitest run apps/desktop/tests/main-startup.spec.ts -t personal:`.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Mock } from 'vitest'
import { describe, expect, it, vi } from 'vitest'

/** A window the harness created, reduced to what these checks read. */
export interface PersonalWindow {
  readonly options: { readonly show: boolean; readonly icon?: { readonly path: string } }
  close(): void
  isDestroyed(): boolean
  readonly hide: Mock
}

/** The Host of a started workspace, reduced to what a completed quit settles. */
export interface PersonalHost {
  readonly stop: Mock
  readonly stopping: { readonly promise: Promise<void> }
  readonly exited: { resolve(): void }
}

/** The parts of the Electron harness these checks read. */
export interface PersonalDesktopHarness {
  readonly windows: readonly PersonalWindow[]
  readonly app: { isPackaged: boolean; quit: Mock; emit(event: string): boolean }
  readonly quitCompleted: { readonly promise: Promise<void> }
}

/** What the registering spec hands over from its own harness. */
export interface PersonalDesktopContext {
  readonly harness: PersonalDesktopHarness
  readonly readyWorkspace: () => Promise<PersonalHost>
}

/**
 * Register the Desktop requirement checks under `personal:`.
 * @param context - The registering spec's Electron harness and workspace start.
 */
export function registerPersonalDesktopChecks(context: PersonalDesktopContext): void {
  /** Start the workspace on `platform` with the packaged flag main.ts reads. */
  async function startOn(platform: 'linux' | 'darwin' | 'win32', packaged: boolean): Promise<PersonalHost> {
    vi.stubGlobal('process', { ...process, platform, arch: 'x64', resourcesPath: 'desktop-test-resources' })
    context.harness.app.isPackaged = packaged
    return context.readyWorkspace()
  }

  describe('personal: Linux desktop', () => {
    it.each([
      ['development', false, join('desktop-test-app', 'resources', 'icon.png')],
      ['packaged', true, join('desktop-test-resources', 'icon.png')],
    ] as const)('gives the main window the %s icon on Linux', async (_launch, packaged, icon) => {
      await startOn('linux', packaged)
      expect(context.harness.windows[0]!.options.icon).toEqual({ path: icon })
    })

    it.each(['win32', 'darwin'] as const)('leaves the window icon to the platform on %s', async (platform) => {
      await startOn(platform, true)
      expect(context.harness.windows[0]!.options.icon).toBeUndefined()
    })

    it('ships the development icon that the Linux window loads', () => {
      expect(existsSync(fileURLToPath(new URL('../../resources/icon.png', import.meta.url)))).toBe(true)
    })

    it('ends the app when its main window closes on Linux', async () => {
      const host = await startOn('linux', true)
      const window = context.harness.windows[0]!
      window.close()
      expect(window.isDestroyed()).toBe(true)
      expect(window.hide).not.toHaveBeenCalled()
      // Electron emits window-all-closed once its last window is gone, and the app quits there.
      context.harness.app.emit('window-all-closed')
      expect(context.harness.app.quit).toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(0)
      await host.stopping.promise
      host.exited.resolve()
      await context.harness.quitCompleted.promise
    })

    it.each(['win32', 'darwin'] as const)('keeps the app running behind a hidden window on %s', async (platform) => {
      const host = await startOn(platform, true)
      const window = context.harness.windows[0]!
      const hides = window.hide.mock.calls.length
      window.close()
      expect(window.isDestroyed()).toBe(false)
      expect(window.hide).toHaveBeenCalledTimes(hides + 1)
      expect(context.harness.app.quit).not.toHaveBeenCalled()
      expect(host.stop).not.toHaveBeenCalled()
    })
  })
}
