import { test, expect, type Page } from '@playwright/test'
import { addLocalVault, readVaultFile } from './localVault'

/**
 * Entries kept on this device while no folder is connected, from a fresh
 * profile. The rules are unit-tested in `vaultRegistry.test.ts` and
 * `writeStash.test.ts`; only a real browser reloads or closes a page.
 */

const title = (page: Page) => page.getByPlaceholder('Title')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const saved = (page: Page) => expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
const skipTour = (page: Page) => page.addInitScript(() => { localStorage.setItem('meridian.tourDone', '1') })

async function create(page: Page, name: string, params = ''): Promise<void> {
  // Via another page: going to the URL already open is a reload, which resumes the draft.
  await page.goto('/')
  await page.goto(`/entry/new${params}`)
  await title(page).fill(name)
  await saved(page)
}

test('entries and the links between them survive a reload', async ({ page }) => {
  await skipTour(page)
  await create(page, 'Errands')
  await create(page, 'Call the plumber')
  await create(page, 'Buy stamps')
  await expect(page.getByText('Only in this browser. Clearing its data deletes this.')).toBeVisible()
  await button(page, 'add to list').click()
  await page.getByPlaceholder('Find or create a list…').fill('Errands')
  await page.getByRole('option', { name: /Errands/ }).first().click()

  await page.goto('/entry/_device/errands')
  await expect(title(page)).toHaveValue('Errands')
  await expect(page.getByText('Buy stamps')).toBeVisible()
  await page.goto('/')
  await expect(button(page, 'Call the plumber')).toBeVisible()
  await expect(button(page, 'Buy stamps')).toBeVisible()
  // The Tutorial's own notes are still there beside them.
  await expect(button(page, 'Welcome to Meridian')).toBeVisible()
})

test('an edit made just before the page closes survives', async ({ page }) => {
  await skipTour(page)
  await create(page, 'Note')
  await page.goto('/entry/_device/note')
  await page.locator('.cm-content').click()
  await page.keyboard.type('EDITED')
  const next = await page.context().newPage()
  await Promise.all([page.waitForEvent('close'), page.close({ runBeforeUnload: true })])
  await next.goto('/entry/_device/note')
  await expect(next.locator('.cm-content')).toContainText('EDITED')
})

test('a deleted entry stays gone, and Undo keeps it', async ({ page }) => {
  await skipTour(page)
  await create(page, 'Old task')
  const remove = async () => {
    await page.goto('/')
    await button(page, 'Old task').click()
    await button(page, 'Delete').click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(button(page, 'Old task')).toHaveCount(0)
  }
  await remove()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(button(page, 'Old task')).toBeVisible()
  await page.reload()
  await expect(button(page, 'Old task')).toBeVisible()

  await remove()
  await page.reload()
  await expect(button(page, 'Welcome to Meridian')).toBeVisible()
  await expect(button(page, 'Old task')).toHaveCount(0)
})

test('a folder takes over new entries while it is connected, and device entries stay', async ({ page }) => {
  await skipTour(page)
  await create(page, 'Kept here')
  await addLocalVault(page)
  await page.goto('/')
  await expect(button(page, 'Kept here')).toBeVisible()
  await expect(button(page, 'Welcome to Meridian')).toHaveCount(0)
  await create(page, 'In the folder')
  await expect.poll(() => readVaultFile(page, 'in-the-folder.md')).toContain('title: In the folder')

  await page.goto('/settings/vault/vault')
  await button(page, 'Remove').click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove folder', exact: true }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await create(page, 'Back here')
  await page.goto('/entry/_device/back-here')
  await expect(title(page)).toHaveValue('Back here')
})

test('a fresh profile gets the tour, and nothing waits to sync', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('dialog', { name: 'Welcome to Meridian' })).toBeVisible()
  await page.getByRole('button', { name: /skip/i }).click()
  await create(page, 'Local only')
  await page.goto('/')
  await button(page, 'Sync status').click()
  await expect(page.getByText('Only on this device', { exact: true })).toBeVisible()
  await expect(page.getByText(/waiting to sync|not synced yet/i)).toHaveCount(0)
  await expect(button(page, 'Sync now')).toHaveCount(0)
})

for (const answer of ['Hide', 'Keep'] as const) {
  test(`${answer} answers the offer to hide the Tutorial for good`, async ({ page }) => {
    const offer = page.getByRole('region', { name: 'Hide the Tutorial' })
    await page.goto('/')
    await page.getByRole('button', { name: /skip/i }).click()
    await expect(button(page, 'Welcome to Meridian')).toBeVisible()
    await expect(offer).toHaveCount(0)

    await create(page, 'Call the bank')
    await page.goto('/')
    await offer.getByRole('button', { name: answer }).click()
    await expect(offer).toHaveCount(0)

    await page.reload()
    await expect(button(page, 'Call the bank')).toBeVisible()
    await expect(button(page, 'Welcome to Meridian')).toHaveCount(answer === 'Hide' ? 0 : 1)
    await expect(offer).toHaveCount(0)

    if (answer === 'Hide') {
      await page.goto('/settings/vault/new')
      await expect(page.getByRole('button', { name: /Tutorial/ })).toBeVisible()
    }
  })
}
