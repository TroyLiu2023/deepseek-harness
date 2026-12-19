/**
 * Personal checks of this fork's own Workspace accounting change, through the shipped
 * `acp` profile over real stdio. They read what the profile leaves on disk and what it
 * answers, so they hold across internal refactors.
 */

import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import type { TestContext } from 'vitest'
import { describe, expect, it } from 'vitest'
import { entries, launchPersonalAcp, storesSession, storedRequests } from './personal-harness.ts'

/** The `acp` row of the shipped bundle. A patch replaces the row's whole config, so an opt-out repeats these. */
const SHIPPED_ACP_CONFIG = { provider: 'deepseek-official', model: 'deepseek-v4-flash' } as const

/** A private directory that serves as the working directory of a created session. */
async function workingDirectory(test: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'acp-personal-cwd-'))
  test.onTestFinished(() => rm(directory, { recursive: true, force: true }))
  return directory
}

/** The model selector as `session/new` returns it when the shipped model stays selected. */
function shippedModelOption(): unknown {
  return expect.objectContaining({ id: 'model', currentValue: JSON.stringify([SHIPPED_ACP_CONFIG.provider, SHIPPED_ACP_CONFIG.model]) })
}

describe('personal: ACP accounting through the shipped profile', () => {
  it('records one request for the created session and none for resume or load', async (test) => {
    const cwd = await workingDirectory(test)
    const acp = await launchPersonalAcp(test)
    await acp.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const { sessionId } = await acp.client.newSession({ cwd, mcpServers: [] })
    await acp.client.closeSession({ sessionId })
    await acp.client.resumeSession({ sessionId, cwd, mcpServers: [] })
    await acp.client.closeSession({ sessionId })
    await acp.client.loadSession({ sessionId, cwd, mcpServers: [] })

    expect(await storedRequests(join(acp.home, 'storages')))
      .toEqual([{ sessionId, cwd: await realpath(cwd), createdAt: expect.any(Number) as number }])
    expect(await storesSession(acp.home, sessionId)).toBe(true)
  })

  it('records nothing when the documented opt-out patch turns accounting off', async (test) => {
    const cwd = await workingDirectory(test)
    const acp = await launchPersonalAcp(test, [{ id: 'acp', config: { ...SHIPPED_ACP_CONFIG, workspaceAccounting: false } }])
    await acp.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const created = await acp.client.newSession({ cwd, mcpServers: [] })

    expect(await storedRequests(join(acp.home, 'storages'))).toEqual([])
    expect(await storesSession(acp.home, created.sessionId)).toBe(true)
    // Repeating the shipped values keeps the model selection the opt-out patch would otherwise drop.
    expect(created.configOptions).toEqual(expect.arrayContaining([shippedModelOption()]))
  })

  it('keeps the request with the session when a client redirects the storage root', async (test) => {
    const cwd = await workingDirectory(test)
    const isolated = await mkdtemp(join(tmpdir(), 'acp-personal-storages-'))
    test.onTestFinished(() => rm(isolated, { recursive: true, force: true }))
    const acp = await launchPersonalAcp(test, [{ id: 'storage-json', config: { root: isolated } }])
    await acp.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const created = await acp.client.newSession({ cwd, mcpServers: [] })

    expect(await entries(join(acp.home, 'storages'))).toEqual([])
    expect(await storedRequests(isolated))
      .toEqual([{ sessionId: created.sessionId, cwd: await realpath(cwd), createdAt: expect.any(Number) as number }])
    expect(created.configOptions).toEqual(expect.arrayContaining([shippedModelOption()]))
  })

  it('refuses to start when the request store row is disabled', async (test) => {
    const acp = await launchPersonalAcp(test, [{ id: 'workspace-accounting', disabled: true }])

    await expect(acp.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })).rejects.toThrow()
    await expect.poll(() => acp.child.exitCode ?? acp.child.signalCode).not.toBeNull()

    expect(acp.child.exitCode).not.toBe(0)
    expect(acp.stderr()).toMatch(/startup failed: 1 required plugin did not activate/u)
    expect(acp.stderr()).toMatch(/acp \(required\)\s+workspaceAccounting/u)
  })
})
