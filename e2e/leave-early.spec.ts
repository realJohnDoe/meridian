import { test, expect, type Page } from '@playwright/test'
import { addLocalVault, readVaultFile, VAULT_ID } from './localVault'

/**
 * Leaving the page before a change has reached IndexedDB must not lose it.
 * Only a real browser tears a page down mid-write, so jsdom can't see this;
 * the replay rules are unit-tested in `src/storage/__tests__/writeStash.test.ts`.
 */

const ENTRY = `/entry/${VAULT_ID}/note`

/** Ways to leave. Each returns the page to look for the change on. */
const LEAVE: Array<[name: string, leave: (page: Page) => Promise<Page>]> = [
  ['reloading', async page => { await page.reload(); return page }],
  ['opening another URL', async page => { await page.goto('/settings'); return page }],
  ['closing the tab', async page => {
    const next = await page.context().newPage()
    // `runBeforeUnload` closes like a user does; a plain close() skips `pagehide`.
    await Promise.all([page.waitForEvent('close'), page.close({ runBeforeUnload: true })])
    await next.goto('/')
    return next
  }],
]

test.describe('an untitled new entry', () => {
  const BODY = 'gate code is 4417'
  const ways: typeof LEAVE = [
    ...LEAVE,
    ['tapping Back', async page => { await page.getByRole('button', { name: 'Back', exact: true }).click(); return page }],
    ['using the browser Back', async page => { await page.goBack(); return page }],
  ]
  for (const [name, leave] of ways) {
    test(`is saved under its first line when ${name}`, async ({ page }) => {
      await page.getByRole('button', { name: 'Back', exact: true }).click()
      await page.getByRole('button', { name: 'New entry', exact: true }).click()
      await page.locator('.cm-content').click()
      await page.keyboard.type(BODY)
      const next = await leave(page)
      await expect.poll(() => readVaultFile(next, 'gate-code-is-4417.md')).toContain(`title: ${BODY}`)
    })
  }
})

test.beforeEach(async ({ page }) => {
  await addLocalVault(page, { 'note.md': '---\ntitle: Note\n---\n\nold body\n' })
  // Opened from the list: after a `goto`, the app's own Back is a page load.
  await page.goto('/notes')
  await page.getByRole('button', { name: 'Note', exact: true }).click()
  await expect(page.locator('.cm-content')).toContainText('old body')
})

for (const [name, leave] of LEAVE) {
  test(`keeps a body edit when ${name} inside the autosave window`, async ({ page }) => {
    await page.locator('.cm-content').click()
    await page.keyboard.type('EDITED ')
    const next = await leave(page)
    await expect.poll(() => readVaultFile(next, 'note.md')).toContain('EDITED')
    await next.goto(ENTRY)
    await expect(next.locator('.cm-content')).toContainText('EDITED')
  })

  test(`keeps a delete when ${name} inside the undo window`, async ({ page }) => {
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('button', { name: 'Undo' }).waitFor()
    const next = await leave(page)
    await expect.poll(() => readVaultFile(next, 'note.md')).toBeNull()
  })
}
