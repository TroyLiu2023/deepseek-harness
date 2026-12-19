/**
 * Requirement checks for this fork's own launcher change: `DSH_DESKTOP_ELECTRON_ARGS`
 * reaches the Linux development launch. `dev.spec.ts` registers them so they run
 * against that file's module mocks. Select them with `vitest run apps/desktop/tests/dev.spec.ts -t personal:`.
 */

import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const APP_ROOT = resolve(import.meta.dirname, '..', '..')

/**
 * Run the launcher once and return the argv of the process it started last.
 * @param platform - Platform the launcher reads.
 * @param electronArgs - Value of `DSH_DESKTOP_ELECTRON_ARGS`; `undefined` removes the variable.
 * @returns The argv of the Electron launch.
 */
async function launch(platform: 'darwin' | 'linux', electronArgs?: string): Promise<readonly string[]> {
  const host = process
  const argv = host.argv
  // Node's parseArgs reads the native process object, not the stubbed global.
  host.argv = ['node', 'dev.ts', '--skip-build']
  // The environment keeps everything except the names this check controls.
  const environment: NodeJS.ProcessEnv = { npm_execpath: 'fixture-pnpm.cjs' }
  const controlled = new Set<string>([
    'DSH_DESKTOP_MAIN_INSPECT_PORT', 'DSH_DESKTOP_RENDERER_DEBUG_PORT', 'DSH_DESKTOP_HOST_INSPECT_PORT', 'DSH_DESKTOP_ELECTRON_ARGS',
  ])
  for (const [name, value] of Object.entries(host.env)) {
    if (value !== undefined && !controlled.has(name)) environment[name] = value
  }
  if (electronArgs !== undefined) environment.DSH_DESKTOP_ELECTRON_ARGS = electronArgs
  vi.stubGlobal('process', { ...host, platform, arch: 'x64', exitCode: undefined, env: environment })
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    vi.resetModules()
    await import('../../scripts/dev.ts')
    expect(error).not.toHaveBeenCalled()
    expect(process.exitCode).toBeUndefined()
    return vi.mocked(spawn).mock.calls.at(-1)![1]
  } finally {
    vi.unstubAllGlobals()
    host.argv = argv
    log.mockRestore(); warning.mockRestore(); error.mockRestore()
  }
}

/** Register the launcher requirement checks under `personal:`. */
export function registerPersonalDevChecks(): void {
  describe('personal: DSH_DESKTOP_ELECTRON_ARGS', () => {
    it('passes the space-separated flags to the Linux development launch after the app', async () => {
      const args = await launch('linux', '--disable-gpu  --disable-software-rasterizer \t')
      expect(args.slice(-2)).toEqual(['--disable-gpu', '--disable-software-rasterizer'])
      expect(resolve(args.at(-3)!)).toBe(APP_ROOT)
    })

    it.each([undefined, '', '   '])('launches Linux with no extra flag when the variable is %j', async (value) => {
      const args = await launch('linux', value)
      expect(args).toEqual([
        '--inspect=127.0.0.1:9229', '--remote-debugging-port=9222', expect.stringMatching(/^--user-data-dir=/u), APP_ROOT,
      ])
    })

    it('keeps the macOS launcher out of it', async () => {
      await launch('darwin', '--disable-gpu')
      expect(vi.mocked(spawn).mock.calls.at(-1)!.slice(0, 2)).toEqual(['fixture-macos-launcher', []])
    })
  })
}
