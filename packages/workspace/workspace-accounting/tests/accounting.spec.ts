/** The Workspace accounting request store over the JSON storage backend. */

import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import { afterEach, describe, expect, it } from 'vitest'
import * as WorkspaceAccountingPlugin from '../src/index.ts'
import type { WorkspaceAccounting, WorkspaceAccountingRequest } from '../src/index.ts'

describe('Workspace accounting request store', () => {
  let ctx: Context | undefined
  const owned: string[] = []

  afterEach(async () => {
    await ctx?.fiber.dispose()
    ctx = undefined
    await Promise.all(owned.splice(0).map(path => rm(path, { recursive: true, force: true })))
  })

  async function temporaryDirectory(prefix: string): Promise<string> {
    const path = await mkdtemp(join(tmpdir(), prefix))
    owned.push(path)
    return path
  }

  /** Boot the storage stack and the store over `root`, the way a profile that creates sessions does. */
  async function boot(root: string): Promise<WorkspaceAccounting> {
    ctx = new Context()
    await ctx.plugin(Storage)
    await ctx.plugin(StorageJson, { root })
    await ctx.plugin(StorageDomain, { backend: 'json' })
    await ctx.plugin(WorkspaceAccountingPlugin)
    return ctx.workspaceAccounting
  }

  const request = (sessionId: string, cwd: string, createdAt = 0): WorkspaceAccountingRequest =>
    ({ sessionId: brandString<SessionId>(sessionId), cwd, createdAt })
  const bySessionId = (left: WorkspaceAccountingRequest, right: WorkspaceAccountingRequest): number =>
    String(left.sessionId).localeCompare(String(right.sessionId))

  it('stores each request as its own document and lists and removes it by session id', async () => {
    const root = await temporaryDirectory('ws-accounting-')
    const store = await boot(root)

    await store.record(request('acp', '/projects/a', 200))
    await store.record(request('other', '/projects/b', 100))

    const requests = join(root, 'workspace_accounting', 'requests')
    expect((await readdir(requests)).sort()).toEqual(['acp.json', 'other.json'])
    expect(JSON.parse(await readFile(join(requests, 'acp.json'), 'utf8')))
      .toEqual({ version: 1, record: { sessionId: 'acp', cwd: '/projects/a', createdAt: 200 } })
    expect((await store.requests()).sort(bySessionId))
      .toEqual([request('acp', '/projects/a', 200), request('other', '/projects/b', 100)].sort(bySessionId))

    await store.remove(brandString<SessionId>('acp'))

    expect((await store.requests()).map(stored => stored.sessionId)).toEqual([brandString<SessionId>('other')])
    await expect(stat(join(requests, 'acp.json'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await readdir(requests)).sort()).toEqual(['other.json'])
  })

  it('replaces the earlier request when the same session is recorded again', async () => {
    const root = await temporaryDirectory('ws-accounting-')
    const store = await boot(root)

    await store.record(request('acp', '/projects/a', 200))
    await store.record(request('acp', '/projects/b', 200))

    expect(await store.requests()).toEqual([request('acp', '/projects/b', 200)])
    expect((await readdir(join(root, 'workspace_accounting', 'requests'))).sort()).toEqual(['acp.json'])
  })

  it('lists nothing and removes nothing when no request is stored', async () => {
    const store = await boot(await temporaryDirectory('ws-accounting-empty-'))

    expect(await store.requests()).toEqual([])
    await store.remove(brandString<SessionId>('absent'))
    expect(await store.requests()).toEqual([])
  })

  it('rejects record, requests, and remove when the request unit cannot be opened', async () => {
    // A regular file as the storage root: every unit open fails when it creates the root directory.
    const blocked = join(await temporaryDirectory('ws-accounting-blocked-'), 'not-a-directory')
    await writeFile(blocked, '')
    const store = await boot(blocked)

    await expect(store.record(request('acp', '/projects/a'))).rejects.toThrow()
    await expect(store.requests()).rejects.toThrow()
    await expect(store.remove(brandString<SessionId>('acp'))).rejects.toThrow()
  })
})
