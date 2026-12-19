/**
 * Launcher and storage readers for the personal ACP checks, which run the shipped
 * `acp` profile as a real subprocess over stdio. Each launch owns a private
 * working directory and Harness home and releases both when its test ends.
 */

import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchAcpTestAgent, type AgentUnderTest, type LaunchedAcpTestAgent } from '@deepseek-ai/dsh-session-snapshot'
import type { TestContext } from 'vitest'
import { cleanupAcpExampleTest } from './cleanup.ts'

/** The shipped `acp` profile, started from source like the other profile tests. */
export const PERSONAL_AGENT: AgentUnderTest = {
  binScript: fileURLToPath(new URL('../../../../src/bin.ts', import.meta.url)),
  configPath: fileURLToPath(new URL('../cordis.yml', import.meta.url)),
  profile: 'acp',
  tsconfigPath: fileURLToPath(new URL('../../../../../../tsconfig.json', import.meta.url)),
}

/** A running personal ACP process and the Harness home it writes to. */
export type PersonalAcp = LaunchedAcpTestAgent & { readonly home: string }

/** One Workspace accounting request as the recorder stores it. */
export interface StoredRequest {
  readonly sessionId: string
  readonly cwd: string
  readonly createdAt: number
}

/**
 * Start the shipped `acp` profile in a private working directory.
 * @param test - Owning Vitest case; its end closes the process and removes the directory.
 * @param overlay - Loader rows applied after the profile's own patches, through a `--patch` file.
 * @returns The connected process once the OS spawned it, with its Harness home.
 */
export async function launchPersonalAcp(test: TestContext, overlay?: readonly unknown[]): Promise<PersonalAcp> {
  const workdir = await mkdtemp(join(tmpdir(), 'acp-personal-'))
  const patch = overlay === undefined ? undefined : join(workdir, 'personal-overlay.json')
  if (patch !== undefined) await writeFile(patch, JSON.stringify(overlay))
  const spawned = launchAcpTestAgent({
    agent: PERSONAL_AGENT,
    cwd: workdir,
    ...(patch === undefined ? {} : { configPath: patch }),
    // The profile boots without a model call; the key only satisfies the adapter's startup check.
    env: { DEEPSEEK_API_KEY: 'sk-dummy-for-boot' },
  })
  test.onTestFinished(() => cleanupAcpExampleTest(spawned, workdir))
  await spawned.spawned
  return Object.assign(spawned, { home: join(workdir, '.dsh') })
}

/**
 * Names inside a directory.
 * @param directory - Directory to list.
 * @returns The entry names; an absent directory reads as empty.
 */
export async function entries(directory: string): Promise<string[]> {
  return readdir(directory).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  })
}

/**
 * Read the accounting requests under a storage root.
 * @param storageRoot - Root of the `storage-json` row to read.
 * @returns The stored requests in file-name order.
 */
export async function storedRequests(storageRoot: string): Promise<StoredRequest[]> {
  const directory = join(storageRoot, 'workspace_accounting', 'requests')
  const names = (await entries(directory)).filter(name => name.endsWith('.json')).sort()
  return Promise.all(names.map(async (name) => {
    const document = JSON.parse(await readFile(join(directory, name), 'utf8')) as { record: StoredRequest }
    return document.record
  }))
}

/**
 * Whether a Harness home stores a session, whatever project directory holds it.
 * @param home - Harness home whose session root is searched.
 * @param sessionId - Session to find.
 * @returns True when a stored directory carries that session id.
 */
export async function storesSession(home: string, sessionId: string): Promise<boolean> {
  const root = join(home, 'sessions')
  for (const project of await entries(root)) {
    if ((await entries(join(root, project))).includes(sessionId)) return true
  }
  return false
}
