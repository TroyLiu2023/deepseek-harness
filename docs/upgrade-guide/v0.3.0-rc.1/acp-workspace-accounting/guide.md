---
kind: upgrade-guide
description: "ACP `session/new` records a Workspace accounting request that the next Web or Desktop start turns into project membership, the shipped `acp` profile mounts one more plugin row, and ACP Sessions no longer stay Ungrouped."
---

# ACP Sessions join Workspaces at the next Web or Desktop start

English | [中文](guide.zh.md)

## Change

In 0.3.0-rc.1, a Session created through the `acp` profile was stored with its `cwd` but accounted to no Workspace, so Web and Desktop listed it under Ungrouped.

The next release makes `session/new` record a Workspace accounting request at `$DSH_HOME/storages/workspace_accounting/requests/<sessionId>.json`. Each Web or Desktop start on the same Harness home deletes those requests and attaches their Sessions to the Workspace of their directory, creating a Workspace when none owns the directory. ACP Sessions therefore move from Ungrouped to their project, and a directory that an ACP client used as `cwd` appears in the sidebar as a project, temporary directories included.

The shipped `acp` profile mounts one more plugin row, `@deepseek-ai/dsh-workspace-accounting`, and its `acp` row waits for the `workspaceAccounting` service that row provides. The shipped `web` profile, which Desktop stacks, mounts the same row so that its Workspace registry settles the requests. `session/new` now fails with an internal error when the request cannot be written; `data.sessionId` names the stored Session.

Deployments that never run the `acp` profile, or that run it on a Harness home no Web or Desktop profile opens, are unaffected beyond the stored request files.

## Migration

1. To keep ACP Sessions out of the project list, set `workspaceAccounting: false`. A patch replaces the whole `config` of the row it targets, so repeat the shipped values in `$DSH_HOME/profiles/acp/cordis.patch.yml` or a `--patch` overlay:

   ```yaml
   - id: acp
     config:
       provider: deepseek-official
       model: deepseek-v4-flash
       workspaceAccounting: false
   ```

2. A profile that mounts `@deepseek-ai/dsh-acp` by hand, without the `dsh-acp-app` bundle, inserts the same row into its patch to record requests; without it its Sessions stay Ungrouped:

   ```yaml
   - insert:
       - id: workspace-accounting
         name: '@deepseek-ai/dsh-workspace-accounting'
   ```

3. In an ACP client, treat an internal error from `session/new` as a failed creation and retry it. The Session named in `data.sessionId` stays stored.
4. An ACP client that redirects the `session-persistence-jsonl` root to keep probe Sessions out of a shared history redirects the `storage-json` root as well. Otherwise each probe leaves a request in the shared storage root, and the next Web or Desktop start drops it with a warning. Disabling the `workspace-accounting` row instead fails the `acp` row at startup.
5. Create a Session through ACP, then start Web or Desktop on the same Harness home and confirm that the Session is listed under its project and that `$DSH_HOME/storages/workspace_accounting/requests/` holds no file for it. With `workspaceAccounting: false`, confirm that `session/new` writes no file there.
