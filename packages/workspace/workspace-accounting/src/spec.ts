/**
 * The Workspace accounting request declaration: the record schema and the
 * `defineDomain` spec this package opens. The zod schema validates the shipped
 * format at the durability boundary.
 * @module @deepseek-ai/dsh-workspace-accounting/src/spec
 */

import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'

const sessionId = z.string().transform(value => brandString<SessionId>(value))

/**
 * Durable shape of one Workspace accounting request: the session its creator
 * wants accounted, the working directory recorded for that session, and the
 * session's creation time, which orders settlement. `cwd` is the canonical
 * spelling the creator recorded in the session header; the settling registry
 * resolves the stored header again and drops a request the two no longer agree
 * with.
 */
export const workspaceAccountingRequest = z.object({
  sessionId: sessionId,
  cwd: z.string(),
  createdAt: z.number().int().nonnegative(),
})

/** One stored Workspace accounting request, inferred from {@link workspaceAccountingRequest}. */
export type WorkspaceAccountingRequest = z.infer<typeof workspaceAccountingRequest>

/**
 * Per-session Workspace accounting requests: the durable hand-off from a
 * session's creator to the registry that owns the Workspace account. Each
 * request is its own document at `requests/<sessionId>.json`, so creators in
 * separate processes append without writing one unit. A request that fails its
 * schema is moved aside when the domain opens, and the open continues without it.
 */
export const workspaceAccountingSpec = defineDomain({
  name: 'workspace_accounting',
  version: 1,
  layout: 'per-record',
  invalidRecords: 'backup-and-skip',
  tables: {
    requests: domainTable<SessionId, WorkspaceAccountingRequest>(workspaceAccountingRequest),
  },
})
