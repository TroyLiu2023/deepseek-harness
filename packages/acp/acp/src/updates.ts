/** Standard ACP updates derived from committed DSH session events. */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionUpdate, ToolCallContent } from '@agentclientprotocol/sdk'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-token-meter'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import { assistantBlockToAcp } from './content.ts'

/**
 * Notification metadata marking one update as persisted history rather than live output.
 * Clients use it to keep replayed transcript out of the active turn.
 */
export const REPLAY_META = { isReplay: true } as const

/** The standard terminal tool-call update variant, so callers can extend one result. */
type ToolResultUpdate = Extract<SessionUpdate, { sessionUpdate: 'tool_call_update' }>

/**
 * Convert one committed assistant message and its context usage in block order.
 * @param ctx - bridge context carrying attachment and token-meter services.
 * @param session - durable session used for context pressure.
 * @param event - committed assistant message event.
 * @returns ordered standard thought, message, and optional usage updates.
 */
export async function assistantUpdates(
  ctx: Context,
  session: Session,
  event: SessionEvent<'assistant/message'>,
): Promise<SessionUpdate[]> {
  const updates = await assistantContentUpdates(ctx, event)
  const usage = usageUpdate(ctx, session, event)
  if (usage !== undefined) updates.push(usage)
  return updates
}

/**
 * Convert one committed assistant message's blocks in order, without context usage.
 * @param ctx - bridge context carrying the attachment store.
 * @param event - committed assistant message event.
 * @returns ordered standard thought and message updates.
 */
export async function assistantContentUpdates(
  ctx: Context,
  event: SessionEvent<'assistant/message'>,
): Promise<SessionUpdate[]> {
  const updates: SessionUpdate[] = []
  for (const block of event.data.message.content) {
    if (block.type === 'reasoning') {
      if (block.text.length > 0) {
        updates.push({
          sessionUpdate: 'agent_thought_chunk',
          messageId: event.data.message.id,
          content: { type: 'text', text: block.text },
        })
      }
      continue
    }
    const content = await assistantBlockToAcp(ctx, block)
    if (content !== undefined) {
      updates.push({
        sessionUpdate: 'agent_message_chunk',
        messageId: event.data.message.id,
        content,
      })
    }
  }
  return updates
}

/**
 * Start one generic ACP tool lifecycle from the durable call fact.
 * @param event - committed DSH tool-call event.
 * @returns the standard generic tool-call update.
 */
export function toolCallUpdate(event: SessionEvent<'tool/call'>): SessionUpdate {
  return {
    sessionUpdate: 'tool_call',
    toolCallId: event.data.callId,
    title: event.data.name,
    kind: 'other',
    status: 'in_progress',
    rawInput: parseToolArguments(event.data.arguments),
  }
}

/**
 * Finish one generic ACP tool lifecycle from its committed model-facing result.
 * @param ctx - bridge context carrying the attachment store.
 * @param event - committed DSH tool-result event.
 * @returns the standard completed or failed tool-call update.
 */
export async function toolResultUpdate(
  ctx: Context,
  event: SessionEvent<'tool/result'>,
): Promise<ToolResultUpdate> {
  const message = event.data.message
  const content: ToolCallContent[] = []
  for (const block of message.content) {
    const converted = await assistantBlockToAcp(ctx, block)
    if (converted !== undefined) content.push({ type: 'content' as const, content: converted })
  }
  return {
    sessionUpdate: 'tool_call_update',
    toolCallId: message.toolCallId,
    status: message.isError === true ? 'failed' : 'completed',
    content,
  }
}

/**
 * Project one stored transcript into standard replay updates in log order.
 * Only human prompts, assistant output, and the tool lifecycle reach the wire: synthetic
 * user-role context, context usage, and log-only records stay off it. A tool result
 * carries its call's raw input and its model-facing content blocks as raw output, so a
 * client that never saw the live stream can render the terminal state alone.
 * @param ctx - bridge context carrying the attachment store.
 * @param events - contiguous stored events in sequence order.
 * @param emit - receives each update in order; its rejection stops the replay.
 */
export async function replayTranscript(
  ctx: Context,
  events: readonly SessionEvent[],
  emit: (update: SessionUpdate) => Promise<void>,
): Promise<void> {
  const inputs = new Map<ToolCallId, string>()
  for (const event of events) {
    switch (event.type) {
      case 'user/message': {
        if (event.data.source.kind !== 'user') continue
        for (const block of event.data.content) {
          const content = await assistantBlockToAcp(ctx, block)
          if (content !== undefined) {
            await emit({ sessionUpdate: 'user_message_chunk', messageId: event.data.id, content })
          }
        }
        break
      }
      case 'assistant/message':
        for (const update of await assistantContentUpdates(ctx, event)) await emit(update)
        break
      case 'tool/call':
        inputs.set(event.data.callId, event.data.arguments)
        await emit(toolCallUpdate(event))
        break
      case 'tool/result': {
        const input = inputs.get(event.data.message.toolCallId)
        const result = await toolResultUpdate(ctx, event)
        await emit({
          ...result,
          ...input === undefined ? {} : { rawInput: parseToolArguments(input) },
          rawOutput: event.data.message.content,
        })
        break
      }
      /* v8 ignore next 2 -- SessionEvent is merge-extensible; every transcript-bearing member is handled above. */
      default:
        break
    }
  }
}

/** Report current context occupancy only when DSH has both usage and capacity facts. */
function usageUpdate(
  ctx: Context,
  session: Session,
  event: SessionEvent<'assistant/message'>,
): SessionUpdate | undefined {
  if (event.data.usage === undefined) return undefined
  const size = session.requestContext()?.contextWindow
  const meter = ctx.get('tokenMeter')
  if (size === undefined || meter === undefined) return undefined
  return {
    sessionUpdate: 'usage_update',
    used: meter.measure(session).totalTokens,
    size,
  }
}

/** Preserve malformed model output as opaque input instead of dropping the call update. */
function parseToolArguments(value: string): unknown {
  try {
    return JSON.parse(value) as unknown
  } catch (_invalidModelJson) {
    return value
  }
}
