/**
 * Workspace accounting request store (`ctx.workspaceAccounting`): the durable
 * hand-off from a session's creator to the Workspace registry that owns the
 * account. A composition that creates sessions without mounting the registry
 * mounts this plugin beside the creator, and the composition that mounts the
 * registry mounts it too, so the registry can read and delete the requests.
 * @module @deepseek-ai/dsh-workspace-accounting
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { DomainFacility, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { workspaceAccountingSpec } from './spec.ts'
import type { WorkspaceAccountingRequest } from './spec.ts'

export type { WorkspaceAccountingRequest } from './spec.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    workspaceAccounting: WorkspaceAccounting
  }
}

/**
 * The request store. A consumer that may run without it reads it with
 * `ctx.get('workspaceAccounting')`; a row that needs it lists it in `inject`.
 * Every call opens the request domain and closes it before it settles, so no
 * call keeps the domain open against the next one.
 */
export interface WorkspaceAccounting {
  /**
   * Store the accounting request of one durably stored session.
   * Recording the same session again replaces its earlier request.
   * @param request - The session id, the working directory recorded in its header, and its creation time.
   * @returns Resolution after the request is durable. A failed write rejects with that failure.
   */
  record(request: WorkspaceAccountingRequest): Promise<void>
  /**
   * List every stored request in storage order.
   * @returns The stored requests; empty when none is stored.
   */
  requests(): Promise<WorkspaceAccountingRequest[]>
  /**
   * Delete the accounting request of one session.
   * @param sessionId - The session whose request is deleted; an absent request leaves the store unchanged.
   * @returns Resolution after the deletion is durable.
   */
  remove(sessionId: SessionId): Promise<void>
}

/** Cordis plugin name. */
export const name = 'workspace-accounting'

/** The domain facility stores requests, so the plugin row waits for it. */
export const inject = ['storageDomain']

/**
 * Run one operation on the open request table.
 * @param storage - Domain facility of this process.
 * @param use - The operation; its result or failure settles after the domain is closed.
 * @returns The operation's result.
 */
async function withRequests<T>(
  storage: DomainFacility,
  use: (requests: KvTable<SessionId, WorkspaceAccountingRequest>) => T | Promise<T>,
): Promise<T> {
  const domain = await storage.open(workspaceAccountingSpec)
  try {
    return await use(domain.table('requests'))
  } finally {
    await domain.close()
  }
}

/**
 * Provide {@link WorkspaceAccounting} over the mounted domain facility.
 * @param ctx - Plugin context carrying `storageDomain`.
 */
export function apply(ctx: Context): void {
  const storage = ctx.storageDomain
  ctx.provide('workspaceAccounting', {
    record: request => withRequests(storage, async (requests) => {
      await requests.put(request.sessionId, request)
    }),
    requests: () => withRequests(storage, requests => [...requests.entries()].map(([, request]) => request)),
    remove: sessionId => withRequests(storage, async (requests) => {
      await requests.delete(sessionId)
    }),
  })
}
