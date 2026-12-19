---
description: "Workspace accounting request store (ctx.workspaceAccounting) for compositions that create sessions and mount Workspace registries over one storage root: the durable request a creator records and the next registry start settles."
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-accounting

English | [中文](README.zh.md)

## Summary

Use this package when sessions are created in a process that does not mount the Workspace registry, such as the ACP profile, and a Web or Desktop process later lists them. The creator records one accounting request per session; the next start of a profile that mounts the registry reads the stored requests, joins each session to the Workspace of its directory, and deletes the request. The JSON storage backend has no cross-process write locking, so the creator never writes the Workspace account itself. The package needs the domain data form and adds no model-visible content.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin in every profile that shares a storage root and either creates sessions or mounts the Workspace registry:

```yaml
- name: '@deepseek-ai/dsh-storage'
- name: '@deepseek-ai/dsh-storage-json'
- name: '@deepseek-ai/dsh-storage-domain'
  config:
    backend: json
- name: '@deepseek-ai/dsh-workspace-accounting'
```

The row waits for `storageDomain` and then provides `ctx.workspaceAccounting`. A creator reads the service with `ctx.get('workspaceAccounting')`, so a composition without this package still creates sessions, unrecorded; a row that must record or settle lists the service in `inject`.

### Recording a request

After the session is durable, call `record(request)` with the session id, the working directory recorded in the session header, and the session's creation time. The call resolves once the request is its own document under the storage root, at `workspace_accounting/requests/<sessionId>.json`; a failed write rejects with that failure. Recording the same session again replaces its earlier request.

### Reading and removing requests

`requests()` returns every stored request in storage order, and `remove(sessionId)` deletes one; removing a session that has no request leaves the store unchanged. Each call opens the request domain and closes it before it settles, so no call holds the domain against another.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The store is the only reader and writer of the `workspace_accounting` domain. The Workspace registry consumes it at start: it settles each request through `attachSession` and deletes it, and never opens the domain itself. Creators in separate processes append at the same time without writing one unit, because the layout keeps one document per request.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `ctx.workspaceAccounting` with `record`, `requests`, and `remove` over `storageDomain` |
| [`src/spec.ts`](src/spec.ts) | Domain declaration: request schema and `defineDomain` spec |

### Durable shape

The store opens the `workspace_accounting` domain (version 1) with one document per record: a `requests` table keyed by Session id, whose records hold `sessionId`, the canonical `cwd`, and `createdAt`. A record that fails its schema is moved aside when the domain opens, and the open continues without it.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough.

- [Workspace subsystem](../../../docs/subsystems/workspace.md#accounting-requests) — the service signatures and how the registry settles a request.
- [dsh-workspace](../workspace/README.md#grouping-sessions-under-a-project) — the registry that reads and deletes the stored requests.
- [ACP Workspace accounting requests](../../../.agents/notes/implemented/architecture/2026-12-15-acp-workspace-accounting-requests.md) — why a creator records a request instead of writing the Workspace account.

-----

<a id="model-experience"></a>
## Model Experience

### Workspace accounting requests

#### What the model sees

Nothing. `ctx.workspaceAccounting` serves request storage to host-side consumers only: the package registers no tools, injects no prompts, and writes no session events, so no request field ever carries this package's data.

#### Token effect

Zero direct tokens on every request.

#### KV Cache effect

Independent of live requests: the package never touches a request prefix, so it cannot invalidate provider cache reuse.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define when the request store is a poor fit or needs special operational care. They are current package constraints, not a task backlog.

- **No ordering against a recording creator** — a registry that starts while another process is still recording settles the requests stored before its read; a request recorded afterwards waits for the next start.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
