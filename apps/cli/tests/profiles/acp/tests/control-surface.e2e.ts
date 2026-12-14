/** Generic keyless ACP v1 automation-control conformance over the real dsh profile. */

import { glob, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import {
  launchAcpTestAgent,
  type AgentUnderTest,
  type LaunchedAcpTestAgent,
} from '@deepseek-ai/dsh-session-snapshot'
import { describe, expect, it } from 'vitest'

const repoRoot = fileURLToPath(new URL('../../../../../../', import.meta.url))
const agent: AgentUnderTest = {
  binScript: join(repoRoot, 'apps/cli/src/bin.ts'),
  libBinScript: join(repoRoot, 'apps/cli/lib/bin.js'),
  configPath: fileURLToPath(new URL('./fixtures/control-surface/cordis.yml', import.meta.url)),
  profile: 'acp',
  tsconfigPath: join(repoRoot, 'tsconfig.json'),
}
const mcpServer = fileURLToPath(new URL('../../../../../../packages/mcp/mcp-client/tests/fixture-server.ts', import.meta.url))

/** Find one named select value in grouped or ungrouped standard options. */
function selectValue(
  options: Awaited<ReturnType<LaunchedAcpTestAgent['client']['newSession']>>['configOptions'],
  configId: string,
  name: string,
): string {
  const option = options?.find(candidate => candidate.id === configId)
  if (option?.type !== 'select') throw new Error(`missing select option: ${configId}`)
  const values = option.options.flatMap(candidate => 'group' in candidate ? candidate.options : [candidate])
  const selected = values.find(candidate => candidate.name === name)
  if (selected === undefined) throw new Error(`missing ${configId} value: ${name}`)
  return selected.value
}

/** Event types of the one persisted session log, read from disk without the ACP bridge. */
async function persistedEventTypes(root: string): Promise<string[]> {
  let file: string | undefined
  for await (const candidate of glob(join(root, '**', 'session.v4.jsonl'))) file = candidate
  if (file === undefined) throw new Error(`no persisted session log under ${root}`)
  return (await readFile(file, 'utf8')).split('\n').filter(Boolean).map((line) => {
    const record = JSON.parse(line) as { type?: unknown }
    if (typeof record.type !== 'string') throw new Error(`persisted record without a type: ${line}`)
    return record.type
  })
}

describe('standard ACP v1 control surface', () => {
  it('selects, mounts MCP, closes, restarts, loads, resumes, and cancels through the SDK only', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'dsh-acp-control-'))
    const persistenceRoot = join(cwd, '.sessions')
    const env = { DSH_CONFORMANCE_PERSISTENCE_ROOT: persistenceRoot, DSH_TELEMETRY_DISABLED: '1' }
    const mcpServers = [{ name: 'fixture', command: process.execPath, args: [mcpServer], env: [] }]
    let first: LaunchedAcpTestAgent | undefined
    let second: LaunchedAcpTestAgent | undefined
    try {
      first = launchAcpTestAgent({ agent, cwd, env })
      await first.spawned
      const initialized = await first.client.initialize({
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: { _meta: { ignored: true } },
      })
      expect(initialized.agentCapabilities).toEqual({
        loadSession: true,
        mcpCapabilities: { http: true },
        promptCapabilities: { image: false, audio: false, embeddedContext: false },
        sessionCapabilities: { close: {}, list: {}, resume: {} },
      })
      expect('_meta' in initialized).toBe(false)
      const created = await first.client.newSession({ cwd, mcpServers })
      const beta = selectValue(created.configOptions, 'model', 'Beta')
      const selectedModel = await first.client.setSessionConfigOption({
        sessionId: created.sessionId,
        configId: 'model',
        value: beta,
      })
      const low = selectValue(selectedModel.configOptions, 'reasoning_effort', 'Low')
      await first.client.setSessionConfigOption({
        sessionId: created.sessionId,
        configId: 'reasoning_effort',
        value: low,
      })

      await expect(first.client.prompt({
        sessionId: created.sessionId,
        prompt: [{ type: 'text', text: 'exercise the attached server' }],
      })).resolves.toEqual({ stopReason: 'end_turn' })
      expect(first.updates.map(update => update.sessionUpdate)).toEqual([
        'agent_thought_chunk',
        'usage_update',
        'tool_call',
        'tool_call_update',
        'agent_message_chunk',
        'usage_update',
      ])
      expect(first.updates).toContainEqual(expect.objectContaining({
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'model=beta; tool=5' },
      }))
      const message = first.updates.find(update => update.sessionUpdate === 'agent_message_chunk')
      expect(message !== undefined && 'messageId' in message && typeof message.messageId === 'string').toBe(true)
      expect(first.notifications.every(notification => notification._meta?.isReplay !== true)).toBe(true)
      await first.client.closeSession({ sessionId: created.sessionId })
      await first.close()
      first = undefined

      second = launchAcpTestAgent({ agent, cwd, env })
      await second.spawned
      await second.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
      // The shipped profile mounts the projection cache and title service: the row carries the
      // deterministic fallback title and an ISO 8601 activity time beside the identity fields.
      const listed = await second.client.listSessions({ cwd })
      expect(listed.sessions).toHaveLength(1)
      expect(listed.sessions[0]).toMatchObject({
        sessionId: created.sessionId,
        cwd,
        title: 'exercise the attached server',
      })
      expect(listed.sessions[0]?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
      // A new process loads the closed session: the replay rebuilds the first process's
      // turn in log order, marks every update as history, and appends nothing but the restore marker.
      const persistedBeforeLoad = await persistedEventTypes(persistenceRoot)
      const loaded = await second.client.loadSession({ sessionId: created.sessionId, cwd, mcpServers: [] })
      expect(Array.isArray(loaded.configOptions)).toBe(true)
      expect(second.updates.map(update => update.sessionUpdate)).toEqual([
        'user_message_chunk',
        'agent_thought_chunk',
        'tool_call',
        'tool_call_update',
        'agent_message_chunk',
      ])
      expect(second.notifications.every(notification => notification._meta?.isReplay === true)).toBe(true)
      expect(second.updates[0]).toMatchObject({
        sessionUpdate: 'user_message_chunk',
        content: { type: 'text', text: 'exercise the attached server' },
      })
      expect(second.updates[3]).toMatchObject({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'control-add',
        status: 'completed',
        rawInput: { a: 2, b: 3 },
        content: [{ type: 'content', content: { type: 'text', text: '5' } }],
      })
      expect(await persistedEventTypes(persistenceRoot)).toEqual([...persistedBeforeLoad, 'session/end-seed'])
      await second.client.closeSession({ sessionId: created.sessionId })

      await second.client.resumeSession({ sessionId: created.sessionId, cwd, mcpServers })
      const liveBeforePrompt = second.updates.length
      const toolFinished = second.waitForUpdate(update => (
        update.sessionUpdate === 'tool_call_update' && update.toolCallId === 'control-cancel-add'
      ))
      const prompt = second.client.prompt({
        sessionId: created.sessionId,
        prompt: [{ type: 'text', text: 'cancel after the tool finishes' }],
      })
      await toolFinished
      await second.client.cancel({ sessionId: created.sessionId })
      await expect(prompt).resolves.toEqual({ stopReason: 'cancelled' })
      // The resumed turn's live output carries no replay marker.
      expect(second.notifications.slice(liveBeforePrompt).some(notification => notification._meta?.isReplay === true)).toBe(false)
      await second.client.closeSession({ sessionId: created.sessionId })
    } finally {
      await Promise.allSettled([first?.close(), second?.close()].filter((value): value is Promise<void> => value !== undefined))
      await rm(cwd, { recursive: true, force: true })
    }
  }, 45_000)
})
