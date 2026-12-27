import AxeBuilder from '@axe-core/playwright'
import { test, expect, type Page } from '@playwright/test'
import { addLocalVault, readVaultFile, VAULT_ID } from './localVault'

const option = (page: Page, name: string) => page.getByRole('option', { name, exact: true })
const group = (page: Page) => page.getByRole('group', { name: 'Meanwhile group 1' })
const file = (page: Page) => readVaultFile(page, 'karate.md')

test('Meanwhile groups are entered on a phone, saved, renamed and removed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await addLocalVault(page, { 'family.md': '---\ntitle: Family\nparticipants: [Alex, Sam, Mia]\n---\n' })
  await page.goto('/day/2026-09-04')

  // Seven taps from the day view, plus the title.
  await page.getByRole('button', { name: /^Create event at/ }).nth(9).click()
  await page.getByPlaceholder('Title').fill('Karate')
  await page.getByRole('button', { name: 'person', exact: true }).click()
  await option(page, 'Alex').click()
  await page.getByRole('button', { name: 'meanwhile…' }).click()
  await option(page, 'Sam').click()
  await group(page).getByRole('button', { name: 'person', exact: true }).click()
  await option(page, 'Mia').click()
  await expect.poll(() => file(page)).toMatch(/meanwhile:\s+- participants:[\s\S]*Sam[\s\S]*Mia/)

  const open = async () => { await page.goto(`/entry/${VAULT_ID}/karate`) }
  const what = group(page).getByRole('textbox', { name: 'What this group does' })
  await open()
  await expect(group(page)).toContainText('Mia')
  await what.fill('Football')
  await expect.poll(() => file(page)).toContain('title: Football')
  await open()
  await expect(what).toHaveValue('Football')

  const { violations } = await new AxeBuilder({ page }).include('[role="group"]').analyze()
  expect(violations.map(v => v.id)).toEqual([])

  // By keyboard; the focus stays with the rows.
  await page.getByRole('button', { name: 'Remove Meanwhile group 1' }).press('Enter')
  await expect(page.getByRole('button', { name: 'person', exact: true })).toBeFocused()
  await expect.poll(() => file(page)).not.toContain('meanwhile')
  await open()
  await expect(page.getByRole('button', { name: 'meanwhile…' })).toBeVisible()
  await expect(group(page)).toHaveCount(0)
})

test('Meanwhile groups are offered on a task with a date only', async ({ page }) => {
  await addLocalVault(page, {
    'dated.md': '---\ntitle: Dated\ndate: 2026-09-04\ndone: false\n---\n',
    'undated.md': '---\ntitle: Undated\ndone: false\n---\n',
  })
  const add = page.getByRole('button', { name: 'meanwhile…' })
  await page.goto(`/entry/${VAULT_ID}/dated`)
  await expect(add).toBeVisible()
  await page.goto(`/entry/${VAULT_ID}/undated`)
  await expect(page.getByPlaceholder('Title')).toHaveValue('Undated')
  await expect(add).toHaveCount(0)
})
