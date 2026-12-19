/**
 * Personal acceptance check of this fork's own Workspace accounting change, across
 * processes and in the built form the automation client and Desktop really run: a built
 * `acp` process creates a session, then the built Web profile starts on the same Harness
 * home. The assertions read the Workspace ledger and the request documents on disk.
 */

import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { TestContext } from 'vitest'
import { withDefaultWeb } from './default-web-process.ts'
import { createSessionWithBuiltAcp } from './personal-acp-stdio.ts'

/** A Workspace record of the `workspace` storage unit, reduced to what these checks read. */
interface WorkspaceRecord {
  readonly path: string
  readonly sessionIds: readonly string[]
}

/** What the first step leaves behind for the assertions after the Web start. */
interface Created {
  readonly home: string
  readonly project: string
  readonly sessionId: string
}

/** The `acp` row of the shipped bundle. A patch replaces the row's whole config, so an opt-out repeats these. */
const SHIPPED_ACP_CONFIG = { provider: 'deepseek-official', model: 'deepseek-v4-flash' } as const

/** The Workspace ledger as the registry leaves it. */
async function ledger(home: string): Promise<readonly WorkspaceRecord[]> {
  const unit = JSON.parse(await readFile(join(home, 'storages', 'workspace.json'), 'utf8')) as {
    tables: { workspaces: Record<string, WorkspaceRecord> }
  }
  return Object.values(unit.tables.workspaces)
}

/** The path of a session's accounting request under a Harness home. */
function requestPath(home: string, sessionId: string): string {
  return join(home, 'storages', 'workspace_accounting', 'requests', `${sessionId}.json`)
}

/**
 * Leave the Harness home the way a registry that already completed its first start
 * leaves it: initialized, with no Workspace. The first-start bootstrap then cannot
 * account the session by its directory; only its request can.
 */
async function seedInitializedLedger(home: string): Promise<void> {
  await mkdir(join(home, 'storages'), { recursive: true })
  await writeFile(join(home, 'storages', 'workspace.json'), `${JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, workspaceIds: [], archivedSessionIds: [], pinnedSessionIds: [] },
    tables: { workspaces: {} },
  })}\n`)
}

/** Create a session through the built `acp` profile in a project directory under `root`. */
async function createSession(test: TestContext, root: string, overlay?: readonly unknown[]): Promise<Created> {
  const home = join(root, 'home')
  await seedInitializedLedger(home)
  const project = join(root, 'project')
  await mkdir(project)
  const sessionId = await createSessionWithBuiltAcp(test, { home, cwd: project, ...(overlay === undefined ? {} : { overlay }) })
  return { home, project, sessionId }
}

it('personal: an ACP-created session joins its project at the next Web start', async (test) => {
  let created: Created | undefined
  await withDefaultWeb(test, async () => {
    if (created === undefined) throw new Error('the prepare step did not create the session')
    const { home, project, sessionId } = created
    const owners = (await ledger(home)).filter(workspace => workspace.sessionIds.includes(sessionId))
    expect(owners.map(workspace => workspace.path)).toEqual([await realpath(project)])
    await expect(readFile(requestPath(home, sessionId), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  }, {
    prepare: async (root) => {
      const state = await createSession(test, root)
      created = state
      // The ACP process is gone and no registry has run: the request is all that accounts the session.
      expect(JSON.parse(await readFile(requestPath(state.home, state.sessionId), 'utf8')))
        .toMatchObject({ record: { sessionId: state.sessionId, cwd: await realpath(state.project) } })
    },
  })
})

it('personal: an ACP session created with accounting off stays outside every Workspace', async (test) => {
  let created: Created | undefined
  await withDefaultWeb(test, async () => {
    if (created === undefined) throw new Error('the prepare step did not create the session')
    const { home, sessionId } = created
    const owners = (await ledger(home)).filter(workspace => workspace.sessionIds.includes(sessionId))
    expect(owners).toEqual([])
  }, {
    prepare: async (root) => {
      const state = await createSession(test, root, [{ id: 'acp', config: { ...SHIPPED_ACP_CONFIG, workspaceAccounting: false } }])
      created = state
      await expect(readFile(requestPath(state.home, state.sessionId), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    },
  })
})
