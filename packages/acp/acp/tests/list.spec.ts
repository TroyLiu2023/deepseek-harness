import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { type SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import type { ProjectionSnapshot } from '@deepseek-ai/dsh-session-projection'
import { fallbackSessionTitle } from '@deepseek-ai/dsh-session-title'
import { makeBridgeHarness, textResponse, type BridgeHarness } from './harness.ts'

const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const PROMPT = 'list the directory'

/** Creation time of one persisted session, straight from its stored header. */
async function createdAtOf(harness: BridgeHarness, sessionId: string): Promise<number> {
  return (await harness.ctx.sessionPersistence.stat(brandString<SessionId>(sessionId)))!.header.createdAt
}

/** Wait until the live title service has committed the fallback title for one session. */
async function waitForLiveTitle(harness: BridgeHarness, sessionId: string): Promise<void> {
  await vi.waitFor(() => {
    const live = harness.ctx.sessions.get(brandString<SessionId>(sessionId))
    expect(live !== undefined && harness.ctx.sessionProjections.getProjections(live, ['title']).values.title)
      .toBe(fallbackSessionTitle(PROMPT, 5, 40))
  })
}

describe('ACP session/list metadata', () => {
  let harness: BridgeHarness | undefined

  afterEach(async () => {
    await harness?.dispose()
    harness = undefined
  })

  it('lists closed sessions with their cached title and an activity time no earlier than creation', async () => {
    harness = await makeBridgeHarness({ script: [textResponse('answer')], projectionCache: true })
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const prompted = await harness.client.newSession({ cwd: process.cwd(), mcpServers: [] })
    const empty = await harness.client.newSession({ cwd: process.cwd(), mcpServers: [] })
    await harness.client.prompt({ sessionId: prompted.sessionId, prompt: [{ type: 'text', text: PROMPT }] })
    await waitForLiveTitle(harness, prompted.sessionId)
    await harness.client.closeSession({ sessionId: prompted.sessionId })
    await harness.client.closeSession({ sessionId: empty.sessionId })
    const promptedCreatedAt = await createdAtOf(harness, prompted.sessionId)
    const emptyCreatedAt = await createdAtOf(harness, empty.sessionId)

    const listed = await vi.waitFor(async () => {
      const page = await harness!.client.listSessions({})
      expect(page.sessions.find(session => session.sessionId === prompted.sessionId)?.title).toBeDefined()
      return page
    })

    // Newest first: the empty session was created after the prompted one.
    expect(listed.sessions.map(session => session.sessionId)).toEqual([empty.sessionId, prompted.sessionId])
    const [emptyEntry, promptedEntry] = listed.sessions
    expect(promptedEntry).toMatchObject({ cwd: process.cwd(), title: fallbackSessionTitle(PROMPT, 5, 40) })
    expect(ISO_8601.test(promptedEntry!.updatedAt ?? '')).toBe(true)
    expect(Date.parse(promptedEntry!.updatedAt!)).toBeGreaterThanOrEqual(promptedCreatedAt)
    // The empty session has a cache row without a title: the field is absent, and activity is the creation time.
    expect(emptyEntry).toEqual({
      sessionId: empty.sessionId,
      cwd: process.cwd(),
      updatedAt: new Date(emptyCreatedAt).toISOString(),
    })
  })

  it('serves the persisted cache row to a later process without reopening the log', async () => {
    const persistenceRoot = await mkdtemp(join(tmpdir(), 'dsh-acp-list-sessions-'))
    const storageRoot = await mkdtemp(join(tmpdir(), 'dsh-acp-list-storage-'))
    try {
      harness = await makeBridgeHarness({ persistenceRoot, projectionCache: storageRoot, script: [textResponse('answer')] })
      await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
      const { sessionId } = await harness.client.newSession({ cwd: process.cwd(), mcpServers: [] })
      await harness.client.prompt({ sessionId, prompt: [{ type: 'text', text: PROMPT }] })
      await waitForLiveTitle(harness, sessionId)
      await harness.client.closeSession({ sessionId })
      await harness.dispose()
      harness = undefined

      harness = await makeBridgeHarness({ persistenceRoot, projectionCache: storageRoot, script: [] })
      await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
      const stat = vi.spyOn(harness.ctx.sessionPersistence, 'open')

      const listed = await harness.client.listSessions({ cwd: process.cwd() })

      expect(listed.sessions).toHaveLength(1)
      expect(listed.sessions[0]).toMatchObject({
        sessionId,
        cwd: process.cwd(),
        title: fallbackSessionTitle(PROMPT, 5, 40),
      })
      expect(ISO_8601.test(listed.sessions[0]!.updatedAt ?? '')).toBe(true)
      // Listing is a header-and-cache read: no session log is opened.
      expect(stat).not.toHaveBeenCalled()
    } finally {
      await harness?.dispose()
      harness = undefined
      await rm(persistenceRoot, { recursive: true, force: true })
      await rm(storageRoot, { recursive: true, force: true })
    }
  })

  it('lists without titles when no projection cache is mounted', async () => {
    harness = await makeBridgeHarness({ script: [textResponse('answer')] })
    expect(harness.ctx.get('sessionProjectionCache')).toBeUndefined()
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const { sessionId } = await harness.client.newSession({ cwd: process.cwd(), mcpServers: [] })
    await harness.client.prompt({ sessionId, prompt: [{ type: 'text', text: PROMPT }] })
    await harness.client.closeSession({ sessionId })
    const createdAt = await createdAtOf(harness, sessionId)

    await expect(harness.client.listSessions({})).resolves.toEqual({
      sessions: [{ sessionId, cwd: process.cwd(), updatedAt: new Date(createdAt).toISOString() }],
    })
  })

  it('omits the title and keeps listing when the cache read fails', async () => {
    harness = await makeBridgeHarness({ script: [textResponse('answer')], projectionCache: true })
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const { sessionId } = await harness.client.newSession({ cwd: process.cwd(), mcpServers: [] })
    await harness.client.closeSession({ sessionId })
    const createdAt = await createdAtOf(harness, sessionId)
    const warn = vi.spyOn(harness.ctx.logger, 'warn')
    vi.spyOn(harness.ctx.sessionProjections, 'getProjectionsFromCache')
      .mockImplementation(() => { throw new Error('cache offline') })

    await expect(harness.client.listSessions({})).resolves.toEqual({
      sessions: [{ sessionId, cwd: process.cwd(), updatedAt: new Date(createdAt).toISOString() }],
    })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('session/list summary'))
  })

  it('reads a predecessor checkpoint title when the current lifecycle has no row', async () => {
    harness = await makeBridgeHarness({ script: [], projectionCache: true })
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const { sessionId } = await harness.client.newSession({ cwd: process.cwd(), mcpServers: [] })
    await harness.client.closeSession({ sessionId })
    const createdAt = await createdAtOf(harness, sessionId)
    const predecessor: ProjectionSnapshot = { asOfSeq: SessionSeq(3), values: { title: 'Earlier lifecycle' }, meta: {} }
    vi.spyOn(harness.ctx.sessionProjections, 'getProjectionsFromCache').mockImplementation((_header, _keys, options) =>
      options?.acceptLowerFormatVersion === true ? predecessor : undefined)

    const listed = await harness.client.listSessions({})

    expect(listed.sessions[0]).toEqual({
      sessionId,
      cwd: process.cwd(),
      title: 'Earlier lifecycle',
      updatedAt: new Date(createdAt).toISOString(),
    })
  })
})
