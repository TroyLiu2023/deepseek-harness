/** Workspace accounting requests recorded by `session/new`. */

import { PROTOCOL_VERSION, RequestError } from '@agentclientprotocol/sdk'
import type { SessionHeader } from '@deepseek-ai/dsh-session'
import type { WorkspaceAccountingRequest } from '@deepseek-ai/dsh-workspace-accounting'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeBridgeHarness, type BridgeHarness } from './harness.ts'

/**
 * Every stored accounting request, read from the documents the recorder left under
 * the storage root: the same files a later registry start reads.
 */
async function storedRequests(harness: BridgeHarness): Promise<WorkspaceAccountingRequest[]> {
  const { storageRoot } = harness
  if (storageRoot === undefined) throw new Error('expected the harness to mount storage')
  const requests = join(storageRoot, 'workspace_accounting', 'requests')
  const names = await readdir(requests).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  })
  const documents = await Promise.all(names.filter(name => name.endsWith('.json')).sort()
    .map(async name => JSON.parse(await readFile(join(requests, name), 'utf8')) as { record: WorkspaceAccountingRequest }))
  return documents.map(document => document.record)
}

/** The session headers one harness stored, read without opening a log. */
async function storedHeaders(harness: BridgeHarness): Promise<SessionHeader[]> {
  return (await harness.ctx.sessionPersistence.list()).map(({ header }) => header)
}

/** The rejection of one call, or undefined when the call resolves. */
async function rejectionOf(call: unknown): Promise<unknown> {
  try {
    await call
    return undefined
  } catch (error: unknown) {
    return error
  }
}

describe('ACP workspace accounting', () => {
  let harness: BridgeHarness | undefined
  const owned: string[] = []

  afterEach(async () => {
    await harness?.dispose()
    harness = undefined
    await Promise.all(owned.splice(0).map(path => rm(path, { recursive: true, force: true })))
  })

  async function temporaryDirectory(prefix: string): Promise<string> {
    const path = await mkdtemp(join(tmpdir(), prefix))
    owned.push(path)
    return path
  }

  it('records one request per created session, keyed by the session id and its canonical cwd', async () => {
    const workdir = await temporaryDirectory('acp-accounting-cwd-')
    harness = await makeBridgeHarness({ storageRoot: await temporaryDirectory('acp-accounting-storage-') })
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })

    const { sessionId } = await harness.client.newSession({ cwd: workdir, mcpServers: [] })
    const { storageRoot } = harness
    if (storageRoot === undefined) throw new Error('expected the harness to mount storage')

    const header = (await storedHeaders(harness)).find(candidate => candidate.id === sessionId)
    expect(header?.cwd).toEqual(expect.any(String))
    expect(await storedRequests(harness)).toEqual([{ sessionId, cwd: header?.cwd, createdAt: header?.createdAt }])
    const document = JSON.parse(await readFile(join(storageRoot, 'workspace_accounting', 'requests', `${sessionId}.json`), 'utf8')) as {
      version: number
      record: WorkspaceAccountingRequest
    }
    expect(document).toEqual({ version: 1, record: { sessionId, cwd: header?.cwd, createdAt: header?.createdAt } })
  })

  it('creates the session without a request when the composition provides no workspaceAccounting service', async () => {
    harness = await makeBridgeHarness()
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })

    const { sessionId } = await harness.client.newSession({ cwd: process.cwd(), mcpServers: [] })

    expect(harness.ctx.get('workspaceAccounting')).toBeUndefined()
    expect((await storedHeaders(harness)).map(header => header.id)).toEqual([sessionId])
  })

  it('fails session/new with the session id when the request cannot be stored', async () => {
    const workdir = await temporaryDirectory('acp-accounting-cwd-')
    // A regular file as the storage root: every unit open fails when it creates the root directory.
    const blocked = join(await temporaryDirectory('acp-accounting-blocked-'), 'not-a-directory')
    await writeFile(blocked, '')
    harness = await makeBridgeHarness({ storageRoot: blocked })
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })

    const failure = await rejectionOf(harness.client.newSession({ cwd: workdir, mcpServers: [] }))

    expect(failure).toBeInstanceOf(RequestError)
    if (!(failure instanceof RequestError)) throw new Error('expected a request error')
    expect(failure.message).toMatch(/session was created but its Workspace accounting request failed/)
    // The created session stays stored and closed, so the client can name it.
    const stored = await storedHeaders(harness)
    expect(stored).toHaveLength(1)
    const created = stored[0]
    if (created === undefined) throw new Error('expected the created session to stay stored')
    expect(failure.data).toEqual({ sessionId: created.id })
    expect(harness.ctx.agents.get(created.id)).toBeUndefined()
  })

  it('records nothing when workspaceAccounting is false', async () => {
    harness = await makeBridgeHarness({
      storageRoot: await temporaryDirectory('acp-accounting-storage-'),
      config: { workspaceAccounting: false },
    })
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })

    const { sessionId } = await harness.client.newSession({ cwd: process.cwd(), mcpServers: [] })

    expect(await storedRequests(harness)).toEqual([])
    expect((await storedHeaders(harness)).map(header => header.id)).toEqual([sessionId])
  })

  it('records nothing for session/resume and session/load', async () => {
    harness = await makeBridgeHarness({ storageRoot: await temporaryDirectory('acp-accounting-storage-') })
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const cwd = process.cwd()
    const { sessionId } = await harness.client.newSession({ cwd, mcpServers: [] })
    await harness.client.closeSession({ sessionId })

    await harness.client.resumeSession({ sessionId, cwd, mcpServers: [] })
    await harness.client.closeSession({ sessionId })
    await harness.client.loadSession({ sessionId, cwd, mcpServers: [] })

    expect((await storedRequests(harness)).map(request => request.sessionId)).toEqual([sessionId])
  })
})
