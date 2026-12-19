# Agent Note: ACP sessions enter Workspaces through accounting requests

Status: implemented

English | [中文](2026-12-15-acp-workspace-accounting-requests.zh.md)

## Problem

Which Workspace a Session belongs to is recorded once, in the ordered `sessionIds` of one Workspace record, and is never derived again from the Session's cwd ([Workspace subsystem](../../../../docs/subsystems/workspace.md)). Two paths write that account: the API gateway calls `attachSession` for each Session it creates, and the registry's one-time first start groups already stored Sessions by directory. After that start, a Session joins a Workspace only through `attachSession`.

The ACP profile ([automation-only protocol](../simplification/2026-07-23-acp-automation-only-protocol.md)) has neither path. `session/new` stores a Session whose header records the client's `cwd`, and nothing accounts for it. The Session shares the storage root with Web and Desktop but belongs to no Workspace, so the sidebar lists it under Ungrouped. The ACP wire offers nothing to attach to: `session/new` accepts a working directory and no project identity.

## Decision

`dsh-acp` does not write the Workspace account, and neither does any other process that mounts no registry. [`@deepseek-ai/dsh-workspace-accounting`](../../../../packages/workspace/workspace-accounting/README.md) owns the hand-off as one capability seam: its plugin provides `ctx.workspaceAccounting` over `storageDomain`, and every call opens the `workspace_accounting` domain, a separate per-record domain, and closes it before it settles. `record(request)` stores one document per Session holding the Session id, the canonical cwd from the Session header, and the Session's creation time; `requests()` lists the stored documents; `remove(sessionId)` deletes one.

Two packages consume the service. After `session/new` has stored the Session, `dsh-acp` calls `record`. At each start, `WorkspaceRegistry` reads `ctx.get('workspaceAccounting')`, settles the listed requests oldest first, and deletes each; it never opens the domain. The shipped compositions mount the plugin on both sides and pin the order with row-level `inject`: the `acp` row of [`dsh-acp-app`](../../../../packages/bundle/acp-app/README.md) and the `workspace` row of [`dsh-web-app`](../../../../packages/bundle/web-app/README.md) each wait for the service. A composition that mounts the registry without the store starts and settles nothing, and no request is created where the store is absent.

Settlement resolves the stored header's cwd again, and a request whose directory still matches joins the Session to the Workspace at that canonical path, creating the Workspace when none owns the directory, through the same `attachSession` validation the gateway path uses. A request is dropped with a warning when its Session is not stored, its header has no cwd, or its directory is missing or resolves to another path. Any other failure keeps the request for the next start, and no failure rejects the start.

Only `session/new` records a request. `session/resume` and `session/load` return Sessions that already exist, and `workspaceAccounting: false` turns recording off. A composition that provides no `workspaceAccounting` service creates Sessions unrecorded. A failed record fails `session/new` with an internal error whose `data` carries the Session id, and the stored Session remains, as it does when the gateway's Workspace attachment fails.

Both consumers reach the store only through its service declaration, which they import for types as an optional peer; `dsh-acp` and `dsh-workspace` load no code of the store until its row is mounted.

## Alternatives considered

**Let `dsh-acp` call `attachSession` directly.** Rejected. The JSON storage backend has no cross-process write locking ([storage-json limits](../../../../packages/storage/storage-json/README.md)): an ACP process writing the `workspace` unit while Web or Desktop writes it can interleave replacements, and the last completion wins, so the account can lose a Workspace or a Session the other process just wrote.

**Compose `WorkspaceRegistry` in the ACP profile.** Rejected. A mounted registry runs its one-time bootstrap and writes the initialized marker. Done from an ACP process before the first Web or Desktop start, it consumes the bootstrap there, and Desktop never groups the user's stored history.

**Settle requests while a registry is running.** Rejected. The Host has no watcher over the storage root for Sessions another process stores; one added for this case would be a second trigger for registry writes outside the operation chain that serializes them. A Session another process stored reaches a running sidebar only through its next list request, and until the registry restarts it is listed under Ungrouped.

**Record a request from `session/resume` and `session/load` too.** Rejected. Both return an existing Session whose accounting state was fixed when it was created. Recording there would account Sessions that predate this decision, which is the first-start bootstrap's job and stays one-time.

**Let a request store that cannot be read fail the registry start.** Rejected. Requests are input to the account, not part of it. The failure is logged, the start continues, and the requests wait for a later start.

**Share the request format as a function exported from `dsh-workspace`.** Rejected. A plugin entry exports only what the Loader loads and the Service Definition classes other packages extend ([package surface rule](../../../../docs/defensive-patterns/package-surface.md)); the write would be API any package imports without the Loader row that scopes it.

**Declare the request format once in `dsh-workspace` and once in `dsh-acp`.** Rejected. Two declarations of one durable format stay in step only by hand, and the clone detection gate rejects the duplicated declaration. One package owns the format and both sides reach it through its service.

**Expose the store as a second Loader entry of `dsh-workspace`.** Rejected. A package's `exports` map uses the standard key set of the same rule, and a new key is an exception that needs the domain owner's confirmation. A package of its own needs none.

**Require the store in `WorkspaceRegistry`.** Rejected. Compositions that account their sessions in-process mount the registry without the store and would gain a dependency only to satisfy the inject. The registry reads the service when it is present, and the shipped Web composition pins the order with a row-level `inject`.

## Consequences

An ACP-created Session joins the Workspace of its directory, and the next Web or Desktop start lists it under that project instead of Ungrouped. A directory with no Workspace gets one, including the temporary directories automation clients pass as `cwd`; `workspaceAccounting` exists for deployments that do not want those projects. The account keeps one writer: every write to `sessionIds` comes from a mounted registry.

The Session is grouped only after a registry start, so a Web or Desktop process that is already running lists it under Ungrouped until it restarts. `session/new` can fail after the Session is stored. Each registry start with the store mounted lists the requests once under the storage root, outside the [startup gate's](../testing/2026-12-01-workspace-startup-io.md) counted persistence root; a start that finds a request for a Session not yet indexed lists stored headers once more.

The workspace group gains its second package, and a profile that creates sessions without the registry mounts one more row to have them accounted.

Two GUI processes sharing one storage root still write the `workspace` unit without cross-process locking; this decision leaves that open.
