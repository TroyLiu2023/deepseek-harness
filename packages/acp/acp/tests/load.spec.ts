import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { makeBridgeHarness, textResponse, type BridgeHarness } from './harness.ts'

/** One scripted step: reasoning, then a tool call whose result feeds the final answer. */
function toolCallResponse(): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'reasoning' },
    { type: 'reasoning-delta', index: 0, text: 'inspect first' },
    { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'inspect first' } },
    { type: 'block-start', index: 1, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 1, id: brandString<ToolCallId>('call-1'), name: 'echo', argumentsDelta: '{}' },
    { type: 'block-end', index: 1, block: { type: 'tool-call', id: brandString<ToolCallId>('call-1'), name: 'echo', arguments: '{}' } },
    { type: 'usage', usage: { inputTokens: 8, outputTokens: 2, reasoningTokens: 1 } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

/** Create a session, run one prompt through the scripted tool call, and leave it closed. */
async function closedToolSession(harness: BridgeHarness): Promise<string> {
  await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
  const { sessionId } = await harness.client.newSession({ cwd: process.cwd(), mcpServers: [] })
  await harness.client.prompt({ sessionId, prompt: [{ type: 'text', text: 'remember 42' }] })
  await harness.client.closeSession({ sessionId })
  return sessionId
}

/** List the event types one persisted log holds, without taking write ownership. */
async function persistedEventTypes(harness: BridgeHarness, sessionId: string): Promise<string[]> {
  await using log = await harness.ctx.sessionPersistence.open(brandString<SessionId>(sessionId), 'read')
  return (await log.read()).events.map(event => event.type)
}

describe('ACP session/load', () => {
  let harness: BridgeHarness | undefined

  afterEach(async () => {
    await harness?.dispose()
    harness = undefined
  })

  it('replays a closed transcript in log order with the replay marker and no side effects', async () => {
    harness = await makeBridgeHarness({ script: [toolCallResponse(), textResponse('done')] })
    harness.ctx.tools.register(defineContentToolFixture({
      name: 'echo',
      description: 'Return a deterministic result.',
      parameters: {},
      execute: () => Promise.resolve([{ type: 'text', text: 'tool result' }]),
    }))
    const sessionId = await closedToolSession(harness)
    const live = harness.notifications.length
    const requests = harness.adapter.requests.length
    const stored = await persistedEventTypes(harness, sessionId)

    const loaded = await harness.client.loadSession({ sessionId, cwd: process.cwd(), mcpServers: [] })

    expect(Array.isArray(loaded.configOptions)).toBe(true)
    const replayed = harness.notifications.slice(live)
    expect(replayed.map(notification => notification.update.sessionUpdate)).toEqual([
      'user_message_chunk',
      'agent_thought_chunk',
      'tool_call',
      'tool_call_update',
      'agent_message_chunk',
    ])
    expect(replayed.every(notification => notification.sessionId === sessionId)).toBe(true)
    expect(replayed.every(notification => notification._meta?.isReplay === true)).toBe(true)
    expect(harness.notifications.slice(0, live).some(notification => notification._meta?.isReplay === true)).toBe(false)
    const userChunk = replayed[0]?.update
    expect(userChunk).toMatchObject({
      sessionUpdate: 'user_message_chunk',
      content: { type: 'text', text: 'remember 42' },
    })
    if (userChunk?.sessionUpdate !== 'user_message_chunk') throw new Error('expected the replayed user chunk')
    expect(typeof userChunk.messageId).toBe('string')
    expect(replayed[1]?.update).toMatchObject({
      sessionUpdate: 'agent_thought_chunk',
      content: { type: 'text', text: 'inspect first' },
    })
    expect(replayed[2]?.update).toMatchObject({
      sessionUpdate: 'tool_call',
      toolCallId: 'call-1',
      title: 'echo',
      status: 'in_progress',
      rawInput: {},
    })
    expect(replayed[3]?.update).toMatchObject({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'call-1',
      status: 'completed',
      rawInput: {},
      rawOutput: [{ type: 'text', text: 'tool result' }],
      content: [{ type: 'content', content: { type: 'text', text: 'tool result' } }],
    })
    expect(replayed[4]?.update).toMatchObject({
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'done' },
    })
    expect(harness.adapter.requests).toHaveLength(requests)
    // Restore appends its own lifecycle marker, exactly as session/resume does; the replay adds nothing.
    expect(await persistedEventTypes(harness, sessionId)).toEqual([...stored, 'session/end-seed'])
  })

  it('replays a persisted session from another process and continues it without duplicating history', async () => {
    const persistenceRoot = await mkdtemp(join(tmpdir(), 'dsh-acp-load-'))
    try {
      harness = await makeBridgeHarness({ persistenceRoot, script: [textResponse('first answer')] })
      const sessionId = await closedToolSession(harness)
      await harness.dispose()
      harness = undefined

      harness = await makeBridgeHarness({ persistenceRoot, script: [textResponse('second answer')] })
      await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
      await expect(harness.client.listSessions({})).resolves.toMatchObject({
        sessions: [{ sessionId, cwd: process.cwd() }],
      })

      await harness.client.loadSession({ sessionId, cwd: process.cwd(), mcpServers: [] })

      const replayedTexts = harness.notifications.flatMap((notification) => {
        const { update } = notification
        return update.sessionUpdate === 'user_message_chunk' || update.sessionUpdate === 'agent_message_chunk'
          ? [update.content]
          : []
      })
      expect(replayedTexts).toEqual([
        { type: 'text', text: 'remember 42' },
        { type: 'text', text: 'first answer' },
      ])
      // The loaded session is live for prompts and hidden from the resumable listing.
      await expect(harness.client.listSessions({})).resolves.toEqual({ sessions: [] })
      await harness.client.prompt({ sessionId, prompt: [{ type: 'text', text: 'second prompt' }] })
      const history = harness.adapter.requests[0]?.messages.map(message => message.content) ?? []
      expect(history.filter(content => JSON.stringify(content) === JSON.stringify([{ type: 'text', text: 'remember 42' }])))
        .toHaveLength(1)
      expect(history.filter(content => JSON.stringify(content) === JSON.stringify([{ type: 'text', text: 'first answer' }])))
        .toHaveLength(1)
    } finally {
      await harness?.dispose()
      harness = undefined
      await rm(persistenceRoot, { recursive: true, force: true })
    }
  })

  it('rejects unknown ids, widened scopes, active sessions, and mismatched workspaces before composing an Agent', async () => {
    harness = await makeBridgeHarness({ script: [textResponse('persisted')] })
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const resume = vi.spyOn(harness.ctx.agents, 'resume')
    await expect(harness.client.loadSession({ sessionId: 'missing', cwd: process.cwd(), mcpServers: [] }))
      .rejects.toThrow(/not resumable/)
    await expect(harness.client.loadSession({ sessionId: 'missing', cwd: 'relative', mcpServers: [] }))
      .rejects.toThrow(/absolute path/)
    await expect(harness.client.loadSession({
      sessionId: 'missing',
      cwd: process.cwd(),
      mcpServers: [],
      additionalDirectories: [tmpdir()],
    })).rejects.toThrow(/additionalDirectories is not supported/)
    expect(resume).not.toHaveBeenCalled()

    const sessionId = await closedToolSession(harness)
    await expect(harness.client.loadSession({ sessionId, cwd: tmpdir(), mcpServers: [] }))
      .rejects.toThrow(/cwd does not match/)
    expect(resume).not.toHaveBeenCalled()
  })

  it('rejects a session another frontend or this bridge already holds live', async () => {
    harness = await makeBridgeHarness({ script: [textResponse('persisted')] })
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const { sessionId } = await harness.client.newSession({ cwd: process.cwd(), mcpServers: [] })
    await expect(harness.client.loadSession({ sessionId, cwd: process.cwd(), mcpServers: [] }))
      .rejects.toThrow(/already active/)
  })

  it('stops the replay and rolls back when the client cancels the request mid-replay', async () => {
    const script: StreamChunk[][] = []
    harness = await makeBridgeHarness({ script })
    const ref = await harness.attachments!.saveImage({ data: Uint8Array.of(1), mediaType: 'image/png' })
    script.push([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'before' } },
      { type: 'block-start', index: 1, blockType: 'image' },
      { type: 'block-end', index: 1, block: { type: 'image', attachment: ref } },
      { type: 'block-start', index: 2, blockType: 'text' },
      { type: 'block-end', index: 2, block: { type: 'text', text: 'after' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ])
    const sessionId = await closedToolSession(harness)
    const live = harness.notifications.length
    // The replay parks on the image read, so the cancel lands between two replayed updates.
    const parked: PromiseWithResolvers<void> = Promise.withResolvers()
    harness.attachments!.beforeRead = () => parked.promise
    const signals: AbortSignal[] = []
    const open = harness.ctx.sessionPersistence.open.bind(harness.ctx.sessionPersistence)
    vi.spyOn(harness.ctx.sessionPersistence, 'open').mockImplementation((id, access, options) => {
      if (options?.signal !== undefined) signals.push(options.signal)
      return open(id, access, options)
    })
    const controller = new AbortController()

    const pending = harness.client.loadSession(
      { sessionId, cwd: process.cwd(), mcpServers: [] },
      { cancellationSignal: controller.signal },
    )
    await vi.waitFor(() => { expect(harness!.notifications.slice(live)).toHaveLength(1) })
    controller.abort()
    await vi.waitFor(() => { expect(signals.every(signal => signal.aborted)).toBe(true) })
    parked.resolve()

    await expect(pending).rejects.toThrow()
    // The assistant message converts as a whole, so nothing after the parked image reaches the client.
    expect(harness.notifications.slice(live).map(notification => notification.update.sessionUpdate))
      .toEqual(['user_message_chunk'])
    expect(harness.ctx.agents.list()).toHaveLength(0)
    await expect(harness.client.listSessions({})).resolves.toMatchObject({
      sessions: [{ sessionId, cwd: process.cwd() }],
    })
  })

  it('rolls back the loaded session when a replayed attachment cannot be read', async () => {
    harness = await makeBridgeHarness({ script: [[
      { type: 'block-start', index: 0, blockType: 'image' },
      {
        type: 'block-end',
        index: 0,
        block: {
          type: 'image',
          attachment: {
            attachmentId: brandString<AttachmentId>(`sha256:${'a'.repeat(64)}`),
            mediaType: 'image/png',
            bytes: 1,
            width: 1,
            height: 1,
          },
        },
      },
      { type: 'finish', reason: { kind: 'stop' } },
    ]] })
    await harness.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const { sessionId } = await harness.client.newSession({ cwd: process.cwd(), mcpServers: [] })
    // The live turn fails output delivery, but its committed image stays in the log.
    await expect(harness.client.prompt({ sessionId, prompt: [{ type: 'text', text: 'draw' }] }))
      .rejects.toThrow(/output delivery failed/)
    await harness.client.closeSession({ sessionId })
    const live = harness.notifications.length

    await expect(harness.client.loadSession({ sessionId, cwd: process.cwd(), mcpServers: [] }))
      .rejects.toThrow(/session\/load replay failed/)

    expect(harness.notifications.slice(live).map(notification => notification.update.sessionUpdate))
      .toEqual(['user_message_chunk'])
    expect(harness.ctx.agents.list()).toHaveLength(0)
    await expect(harness.client.listSessions({})).resolves.toMatchObject({
      sessions: [{ sessionId, cwd: process.cwd() }],
    })
  })
})
