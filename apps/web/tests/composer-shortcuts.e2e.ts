/** The shipped composer's Enter chords: application chords leave the draft alone, and the send key scheme reassigns the composer's own. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { acknowledgeReloadConnectionLoss, launchWebScaffold, watchConsole } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, openSettings, saveFailureShot, writeComposerDraft } from './support.ts'

it('preserves the composer draft and menu for application Enter combinations', async () => {
  const scaffold = await launchWebScaffold({})
  const events: SessionEvent[] = []
  const off = scaffold.ctx.on('session/event', (_session, event) => { events.push(event) })
  try {
    const browser = await chromium.launch()
    let failurePage: Page | undefined
    try {
      const page = await newEnglishPage(browser)
      failurePage = page
      const tripwire = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await connectFreshWorkspace(page, scaffold.workspaceCwd, 'composer-shortcuts')
      const input = page.locator('[data-composer-input][contenteditable="true"]').first()
      for (const draft of ['unsent draft', '/']) {
        await writeComposerDraft(page, input, draft)
        const markup = await input.innerHTML()
        for (const chord of ['Alt+Enter', 'Meta+Alt+Enter', 'Control+Alt+Enter', 'Control+Meta+Enter', 'Meta+Shift+Enter', 'Control+Shift+Enter']) {
          await input.press(chord)
          expect(await input.innerHTML(), `${draft}: ${chord}`).toBe(markup)
        }
        await input.press('Escape')
      }
      await writeComposerDraft(page, input, 'first line')
      await input.press('Shift+Enter')
      await page.keyboard.type('second line')
      expect(await input.innerText()).toBe('first line\nsecond line')
      expect(events.filter(event => event.type === 'user/message')).toHaveLength(0)
      expect(tripwire.pageErrors).toEqual([])
      expect(tripwire.warnings).toEqual([])
    } catch (error) {
      if (failurePage !== undefined) await saveFailureShot(failurePage, 'web-e2e-composer-shortcuts')
      throw error
    } finally {
      await browser.close()
    }
  } finally {
    off()
    await scaffold.close()
  }
})

// Zero model calls: only the newline chord is pressed, so a stray stream would fail loud on the open llm seam.
it('moves sending to Cmd/Ctrl+Enter and the line break to Enter from Settings, and persists across reload', async () => {
  const scaffold = await launchWebScaffold({})
  const events: SessionEvent[] = []
  const off = scaffold.ctx.on('session/event', (_session, event) => { events.push(event) })
  try {
    const browser = await chromium.launch()
    let failurePage: Page | undefined
    try {
      const page = await newEnglishPage(browser)
      failurePage = page
      const tripwire = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await connectFreshWorkspace(page, scaffold.workspaceCwd, 'composer-chords')
      const patch = join(scaffold.harnessHome, 'profiles', 'scaffold', 'cordis.patch.yml')
      const input = page.locator('[data-composer-input][contenteditable="true"]').first()
      const settings = () => page.getByRole('dialog', { name: 'Settings' })
      const scheme = () => settings().getByRole('group', { name: 'Send key scheme' })
      const closeDialogs = async (): Promise<void> => {
        await page.keyboard.press('Escape')
        await expect.poll(() => page.getByRole('dialog').count(), { timeout: 5_000 }).toBe(0)
      }

      await openSettings(page, 'en')
      await scheme().waitFor({ timeout: 10_000 })
      await scheme().getByRole('button', { name: 'Send message Enter' }).click()
      await page.getByRole('menuitem', { name: 'Cmd/Ctrl+Enter' }).click()
      // The complementary action held that chord, so it takes the Enter the send action gave up.
      await scheme().getByRole('button', { name: 'Send message Cmd/Ctrl+Enter' }).waitFor({ timeout: 10_000 })
      await scheme().getByRole('button', { name: 'Use the complementary Queue / Steer action Enter' }).waitFor({ timeout: 10_000 })
      await expect.poll(async () => readFile(patch, 'utf8'), { timeout: 5_000 }).toContain('send: primary-enter')
      // Moving the line break onto Enter takes it from the complementary action, which ends on Shift+Enter.
      await scheme().getByRole('button', { name: 'New line Shift+Enter' }).click()
      await page.getByRole('menuitem', { name: 'Enter', exact: true }).click()
      await scheme().getByRole('button', { name: 'New line Enter' }).waitFor({ timeout: 10_000 })
      await scheme().getByRole('button', { name: 'Use the complementary Queue / Steer action Shift+Enter' }).waitFor({ timeout: 10_000 })
      await expect.poll(async () => readFile(patch, 'utf8'), { timeout: 5_000 }).toContain('newline: enter')

      // The shortcut reference names the chord each action now holds.
      await settings().getByRole('button', { name: 'Edit shortcuts', exact: true }).click()
      const referenceDialog = page.getByRole('dialog', { name: 'Keyboard shortcuts', exact: true })
      const reference = referenceDialog
        .getByRole('region', { name: 'Message input', exact: true }).getByRole('listitem')
      await reference.filter({ hasText: 'Send message' }).waitFor({ timeout: 10_000 })
      await expect.poll(async () => reference.filter({ hasText: 'Send message' }).textContent()).toMatch(/Ctrl\s*\+?\s*Enter/)
      await expect.poll(async () => reference.filter({ hasText: 'New line' }).textContent()).not.toMatch(/Ctrl|Shift/)
      await expect.poll(async () => reference.filter({ hasText: 'complementary' }).textContent()).toMatch(/Shift\s*\+?\s*Enter/)
      // The reference stacks over Settings, so it closes first.
      await page.keyboard.press('Escape')
      await expect.poll(() => referenceDialog.count(), { timeout: 5_000 }).toBe(0)
      await closeDialogs()

      // The assembled composer now breaks the line on Enter and sends nothing.
      await writeComposerDraft(page, input, 'first line')
      await input.press('Enter')
      await page.keyboard.type('second line')
      expect(await input.innerText()).toBe('first line\nsecond line')

      const warningStart = tripwire.warnings.length
      await page.reload()
      await input.waitFor({ timeout: 30_000 })
      acknowledgeReloadConnectionLoss(tripwire, warningStart)
      await openSettings(page, 'en')
      await scheme().getByRole('button', { name: 'Send message Cmd/Ctrl+Enter' }).waitFor({ timeout: 10_000 })
      await scheme().getByRole('button', { name: 'New line Enter' }).waitFor({ timeout: 10_000 })
      await closeDialogs()
      await writeComposerDraft(page, input, 'third line')
      await input.press('Enter')
      await page.keyboard.type('fourth line')
      expect(await input.innerText()).toBe('third line\nfourth line')
      expect(events.filter(event => event.type === 'user/message')).toHaveLength(0)

      // Restoring the default is the same two swaps in reverse.
      await openSettings(page, 'en')
      await scheme().getByRole('button', { name: 'Send message Cmd/Ctrl+Enter' }).click()
      await page.getByRole('menuitem', { name: 'Enter', exact: true }).click()
      await scheme().getByRole('button', { name: 'Send message Enter' }).waitFor({ timeout: 10_000 })
      await scheme().getByRole('button', { name: 'New line Cmd/Ctrl+Enter' }).click()
      await page.getByRole('menuitem', { name: 'Shift+Enter' }).click()
      await scheme().getByRole('button', { name: 'New line Shift+Enter' }).waitFor({ timeout: 10_000 })
      await scheme().getByRole('button', { name: 'Use the complementary Queue / Steer action Cmd/Ctrl+Enter' }).waitFor({ timeout: 10_000 })
      await expect.poll(async () => readFile(patch, 'utf8'), { timeout: 5_000 }).toContain('send: enter')
      await closeDialogs()
      expect(tripwire.pageErrors).toEqual([])
    } catch (error) {
      if (failurePage !== undefined) await saveFailureShot(failurePage, 'web-e2e-composer-chords')
      throw error
    } finally {
      await browser.close()
    }
  } finally {
    off()
    await scaffold.close()
  }
}, 120_000)
