/** A Web start settles the Workspace accounting request that an earlier process stored. */

import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, describe, expect, it, onTestFailed } from 'vitest'
import { launchWebScaffold, seedSession, watchConsole, type WebScaffold } from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

// Another scenario's committed fixture, reused read-only: this spec needs one stored Session row.
const SEED = fileURLToPath(new URL('../../../snapshots/web/seeded-history/session.v3.jsonl', import.meta.url))
const SESSION_ID = 'workspace-accounting-web-e2e'

describe('web e2e: workspace accounting requests', () => {
  let scaffold: WebScaffold | undefined
  let browser: Browser | undefined

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('starts with the session under the project of its directory when its request was stored earlier', async () => {
    const createdAt = Date.now() - 60_000
    const left: { cwd?: string; request?: string } = {}
    scaffold = await launchWebScaffold({
      beforeBoot: async (roots) => {
        // What an earlier process leaves behind: a stored Session, its accounting request, and a
        // registry that already completed its one-time history bootstrap.
        await seedSession(roots, await readFile(SEED, 'utf8'), SESSION_ID, undefined, { createdAt })
        // The storage root exists only once a unit opens, so the earlier process created it.
        await mkdir(roots.storageRoot, { recursive: true })
        await writeFile(join(roots.storageRoot, 'workspace.json'), `${JSON.stringify({
          unit: { name: 'workspace', version: 2 },
          global: { initialized: true, workspaceIds: [], archivedSessionIds: [], pinnedSessionIds: [] },
          tables: { workspaces: {} },
        })}\n`)
        const requests = join(roots.storageRoot, 'workspace_accounting', 'requests')
        await mkdir(requests, { recursive: true })
        const request = join(requests, `${SESSION_ID}.json`)
        await writeFile(request, `${JSON.stringify({
          version: 1,
          record: { sessionId: SESSION_ID, cwd: roots.workspaceCwd, createdAt },
        })}\n`)
        left.cwd = roots.workspaceCwd
        left.request = request
      },
    })
    const booted = scaffold
    if (left.cwd === undefined || left.request === undefined) throw new Error('the beforeBoot hook did not run')

    // Durable: this start settled the request before the registry became available. The registry
    // was already initialized, so the project comes from the request, not from the history bootstrap.
    expect(booted.ctx.workspaceRegistry.list().map(workspace => [workspace.path, workspace.sessionIds]))
      .toEqual([[left.cwd, [SESSION_ID]]])
    await expect(stat(left.request)).rejects.toMatchObject({ code: 'ENOENT' })
    const [workspace] = booted.ctx.workspaceRegistry.list()
    if (workspace === undefined) throw new Error('expected the settled Workspace')

    // User-visible: the session row sits in that project's group, and no Ungrouped bucket exists.
    browser = await chromium.launch()
    const page: Page = await newEnglishPage(browser)
    onTestFailed(() => saveFailureShot(page, 'web-e2e-ws-accounting'))
    const tripwire = watchConsole(page)
    await page.goto(booted.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    const groupRow = page.locator('[role="treeitem"]').filter({ hasText: workspace.title }).first()
    await groupRow.waitFor({ timeout: 10_000 })
    // The sidebar expands the group of the startup Session by itself. A click decided while the
    // group still reads collapsed would land after that expansion and collapse it again, so act
    // only on a collapsed read and settle on the expanded state.
    await expect.poll(async () => {
      if (await groupRow.getAttribute('aria-expanded') !== 'true') await groupRow.click()
      return groupRow.getAttribute('aria-expanded')
    }, { timeout: 10_000 }).toBe('true')
    const groupSection = groupRow.locator('xpath=ancestor::*[contains(@class, "groupSection")][1]')
    const sessionRow = groupSection.locator('[role="treeitem"]')
      .filter({ hasNot: page.getByText(workspace.title, { exact: true }) })
      .filter({ hasNot: page.getByText('New Session', { exact: true }) })
    await expect.poll(() => sessionRow.count(), { timeout: 10_000 }).toBe(1)
    await expect.poll(() => page.getByText('Ungrouped', { exact: true }).count(), { timeout: 10_000 }).toBe(0)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)
})
