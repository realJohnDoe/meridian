import { test as base, expect, type Page } from '@playwright/test'
import { addLocalVault, readVaultFile, VAULT_ID } from './localVault'

/**
 * The core entry flows against a writable vault in a real browser, covering
 * editor → store → cache → disk. Each flow asserts on the file itself: what the
 * UI shows comes from the store and cache, and would look right with nothing
 * ever reaching the folder.
 */

/** Fails the test on any uncaught page error. */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const errors: Error[] = []
    page.on('pageerror', e => errors.push(e))
    await use(page)
    expect(errors, 'no uncaught page errors').toEqual([])
  },
})

const title = (page: Page) => page.getByPlaceholder('Title')
const body = (page: Page) => page.locator('.cm-content')
const card = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const note = (name: string, text: string) => `---\ntitle: ${name}\n---\n\n${text}\n`

test('create: a new entry is written to disk and survives a reload', async ({ page }) => {
  await addLocalVault(page)
  await page.goto(`/entry/new?vault=${VAULT_ID}`)
  await title(page).fill('Flow test')
  await body(page).fill('Written in a real browser.')

  await expect.poll(() => readVaultFile(page, 'flow-test.md')).toContain('Written in a real browser.')
  expect(await readVaultFile(page, 'flow-test.md')).toContain('title: Flow test')

  // A fresh load of the entry's own URL: reloading /entry/new shows a blank draft.
  await page.goto(`/entry/${VAULT_ID}/flow-test`)
  await expect(title(page)).toHaveValue('Flow test')
  await expect(body(page)).toHaveText('Written in a real browser.')
})

/**
 * The clock is paused before typing, so the editor's debounced autosave can
 * never fire: only a flush on the way out can get the edit to disk. (Reload,
 * URL navigation and tab close within the debounce window are a known bug and
 * deliberately not covered.)
 */
for (const way of ['Back', 'hiding the page'] as const) {
  test(`edit: ${way} before the autosave fires still writes the edit`, async ({ page }) => {
    await page.clock.install()
    await addLocalVault(page, { 'leave-early.md': note('Leave early', 'Before.') })
    await page.goto('/notes')
    await card(page, 'Leave early').click()
    await expect(body(page)).toHaveText('Before.')

    await page.clock.pauseAt(Date.now() + 60_000)
    await body(page).fill('After.')
    if (way === 'Back') {
      await card(page, 'Back').click()
      await expect(body(page)).toHaveCount(0)
    }

    // Hiding the page also pushes the cache to disk at once, without the push's
    // own debounce timer (frozen too). After Back no editor is mounted, so it
    // cannot flush anything Back itself did not.
    await expect.poll(async () => {
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      return readVaultFile(page, 'leave-early.md')
    }).toContain('After.')
  })
}

test('complete: ticking one occurrence of a recurring task leaves its neighbours open', async ({ page }) => {
  const day = (offset: number) => {
    const d = new Date()
    d.setDate(d.getDate() + offset)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  await addLocalVault(page, {
    'water-plants.md': `---\ntitle: Water plants\ndate: "${day(0)}"\nrepeat:\n  type: schedule\n  freq: daily\ndefaults:\n  done: false\n---\n`,
  })
  // The agenda lists the series from its first day: today, tomorrow, the day after.
  const tick = (offset: number) =>
    page.getByTestId('entry-card').filter({ hasText: 'Water plants' }).nth(offset).getByRole('checkbox')

  await page.goto('/')
  await tick(1).click()
  await expect.poll(() => readVaultFile(page, 'water-plants.md')).toContain('done: true')
  const file = (await readVaultFile(page, 'water-plants.md'))!
  expect(file.match(/done: true/g)).toHaveLength(1)
  expect(file).toContain(day(1))

  await page.reload()
  for (const offset of [0, 1, 2]) {
    await expect(tick(offset), `occurrence on ${day(offset)}`).toBeChecked({ checked: offset === 1 })
  }
})

const DOOMED = note('Doomed note', 'Keep me intact.')

/** Deletes the seeded note from its editor, leaving the undo toast up. */
async function deleteDoomedNote(page: Page): Promise<void> {
  await addLocalVault(page, { 'doomed-note.md': DOOMED, 'bystander.md': note('Bystander', 'Stays.') })
  await page.goto('/notes')
  await card(page, 'Doomed note').click()
  await card(page, 'Delete').click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(card(page, 'Bystander')).toBeVisible()
  await expect(card(page, 'Doomed note')).toHaveCount(0)
}

test('delete: Undo brings back the entry and its file', async ({ page }) => {
  await deleteDoomedNote(page)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(card(page, 'Doomed note')).toBeVisible()

  await page.reload()
  await card(page, 'Doomed note').click()
  await expect(body(page)).toHaveText('Keep me intact.')
  await expect.poll(() => readVaultFile(page, 'doomed-note.md')).toBe(DOOMED)
})

test('delete: without Undo the entry and its file stay gone', async ({ page }) => {
  await deleteDoomedNote(page)
  // A hovered toast never times out.
  await page.mouse.move(0, 0)
  // The file goes when the toast closes, 10s after the delete.
  await expect.poll(() => readVaultFile(page, 'doomed-note.md'), { timeout: 20_000 }).toBeNull()

  await page.reload()
  await expect(card(page, 'Bystander')).toBeVisible()
  await expect(card(page, 'Doomed note')).toHaveCount(0)
  expect(await readVaultFile(page, 'doomed-note.md')).toBeNull()
})
