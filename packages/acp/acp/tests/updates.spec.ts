import { describe, expect, it, vi } from 'vitest'
import type { SessionUpdate } from '@agentclientprotocol/sdk'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId, MessageId } from '@deepseek-ai/dsh-llm'
import { SessionSeq, type Session, type SessionEvent } from '@deepseek-ai/dsh-session'
import { assistantUpdates, replayTranscript, toolCallUpdate, toolResultUpdate } from '../src/updates.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    injected: { kind: 'injected' }
  }
}

/** Minimal committed assistant event for pure update projection tests. */
function assistantEvent(
  content: SessionEvent<'assistant/message'>['data']['message']['content'],
  usage?: SessionEvent<'assistant/message'>['data']['usage'],
): SessionEvent<'assistant/message'> {
  return {
    type: 'assistant/message',
    surfaceOp: 'append',
    seq: SessionSeq(0),
    time: 0,
    data: {
      stream: [],
      turn: 1,
      step: 1,
      message: {
        id: brandString<MessageId>('message-1'),
        role: 'assistant',
        source: { kind: 'model', provider: 'mock', model: 'mock' },
        content,
      },
      ...usage === undefined ? {} : { usage },
    },
  }
}

/** Bridge context carrying neither an attachment store nor a token meter. */
const bareCtx = { get: () => undefined } as unknown as Context

describe('standard ACP update projection', () => {
  it('omits empty reasoning, unsupported assistant blocks, and absent usage', async () => {
    const ctx = bareCtx
    const session = { requestContext: () => undefined } as unknown as Session
    const event = assistantEvent([
      { type: 'reasoning', text: '' },
      { type: 'tool-call', id: brandString<ToolCallId>('call-hidden'), name: 'hidden', arguments: '{}' },
    ])

    await expect(assistantUpdates(ctx, session, event)).resolves.toEqual([])
  })

  it('requires both measured usage and context capacity', async () => {
    const meter = { measure: vi.fn(() => ({ totalTokens: 7 })) }
    const withMeter = { get: (name: string) => name === 'tokenMeter' ? meter : undefined } as unknown as Context
    const withoutMeter = bareCtx
    const withCapacity = { requestContext: () => ({ contextWindow: 100 }) } as unknown as Session
    const withoutCapacity = { requestContext: () => undefined } as unknown as Session
    const event = assistantEvent([{ type: 'text', text: 'done' }], { inputTokens: 1, outputTokens: 1 })

    expect((await assistantUpdates(withMeter, withoutCapacity, event)).map(update => update.sessionUpdate))
      .toEqual(['agent_message_chunk'])
    expect((await assistantUpdates(withoutMeter, withCapacity, event)).map(update => update.sessionUpdate))
      .toEqual(['agent_message_chunk'])
    expect(meter.measure).not.toHaveBeenCalled()
  })

  it('preserves malformed tool input and projects a failed result without hidden content', async () => {
    const call = toolCallUpdate({
      type: 'tool/call',
      seq: SessionSeq(0),
      time: 0,
      data: { turn: 1, step: 1, callId: brandString<ToolCallId>('call-bad'), name: 'broken', arguments: '{' },
    })
    const result = await toolResultUpdate({ get: () => undefined } as unknown as Context, {
      type: 'tool/result',
      surfaceOp: 'append',
      seq: SessionSeq(0),
      time: 0,
      data: {
        turn: 1,
        step: 1,
        message: {
          id: brandString<MessageId>('tool-message'),
          role: 'tool',
          toolCallId: brandString<ToolCallId>('call-bad'),
          isError: true,
          source: { kind: 'tool', callId: brandString<ToolCallId>('call-bad') },
          content: [{ type: 'reasoning', text: 'hidden' }],
        },
      },
    })

    expect(call).toMatchObject({ rawInput: '{' })
    expect(result).toEqual({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'call-bad',
      status: 'failed',
      content: [],
    })
  })

  it('replays only human prompts, assistant output, and tool terminals from a stored log', async () => {
    const ctx = bareCtx
    const events: SessionEvent[] = [
      { type: 'turn/start', seq: SessionSeq(0), time: 0, data: { turn: 1 } },
      {
        type: 'user/message',
        surfaceOp: 'append',
        seq: SessionSeq(1),
        time: 0,
        data: {
          id: brandString<MessageId>('context'),
          role: 'user',
          source: { kind: 'injected' },
          content: [{ type: 'text', text: 'injected context' }],
        },
      },
      {
        type: 'user/message',
        surfaceOp: 'append',
        seq: SessionSeq(2),
        time: 0,
        data: {
          id: brandString<MessageId>('prompt'),
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text: '' }, { type: 'text', text: 'go' }],
        },
      },
      assistantEvent([{ type: 'text', text: 'done' }], { inputTokens: 1, outputTokens: 1 }),
      { type: 'tool/call', seq: SessionSeq(4), time: 0, data: { turn: 1, step: 1, callId: brandString<ToolCallId>('call-1'), name: 'echo', arguments: '{' } },
      {
        type: 'tool/result',
        surfaceOp: 'append',
        seq: SessionSeq(5),
        time: 0,
        data: {
          turn: 1,
          step: 1,
          message: {
            id: brandString<MessageId>('tool-message'),
            role: 'tool',
            toolCallId: brandString<ToolCallId>('call-1'),
            source: { kind: 'tool', callId: brandString<ToolCallId>('call-1') },
            content: [{ type: 'text', text: 'tool result' }],
          },
        },
      },
      // A legacy log can carry a result whose call it never recorded; the terminal omits raw input.
      {
        type: 'tool/result',
        surfaceOp: 'append',
        seq: SessionSeq(6),
        time: 0,
        data: {
          turn: 1,
          step: 1,
          message: {
            id: brandString<MessageId>('orphan-message'),
            role: 'tool',
            toolCallId: brandString<ToolCallId>('call-orphan'),
            source: { kind: 'tool', callId: brandString<ToolCallId>('call-orphan') },
            content: [],
          },
        },
      },
      { type: 'turn/end', seq: SessionSeq(7), time: 0, data: { turn: 1, reason: { kind: 'completed' } } },
    ]
    const emitted: SessionUpdate[] = []

    await replayTranscript(ctx, events, async (update) => { emitted.push(update) })

    expect(emitted).toEqual([
      { sessionUpdate: 'user_message_chunk', messageId: 'prompt', content: { type: 'text', text: 'go' } },
      { sessionUpdate: 'agent_message_chunk', messageId: 'message-1', content: { type: 'text', text: 'done' } },
      { sessionUpdate: 'tool_call', toolCallId: 'call-1', title: 'echo', kind: 'other', status: 'in_progress', rawInput: '{' },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call-1',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'tool result' } }],
        rawInput: '{',
        rawOutput: [{ type: 'text', text: 'tool result' }],
      },
      { sessionUpdate: 'tool_call_update', toolCallId: 'call-orphan', status: 'completed', content: [], rawOutput: [] },
    ])
  })

  it('stops a replay at the first update the receiver rejects', async () => {
    const ctx = bareCtx
    const events: SessionEvent[] = [
      {
        type: 'user/message',
        surfaceOp: 'append',
        seq: SessionSeq(0),
        time: 0,
        data: {
          id: brandString<MessageId>('prompt'),
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text: 'go' }],
        },
      },
      assistantEvent([{ type: 'text', text: 'done' }]),
    ]
    const emit = vi.fn(async () => { throw new Error('transport closed') })

    await expect(replayTranscript(ctx, events, emit)).rejects.toThrow('transport closed')
    expect(emit).toHaveBeenCalledTimes(1)
  })
})
