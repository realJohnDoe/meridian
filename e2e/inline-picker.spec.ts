import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '@playwright/test'
import { addLocalVault, readVaultFile, VAULT_ID } from './localVault'

/** The inline pickers by real key presses, which `fireEvent.click` can't stand in for. */
test('inline pickers open by keyboard and give the focus back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await addLocalVault(page, {
    'plan.md': '---\ntitle: Plan\nparticipants: [Alice]\n---\n',
    'trip.md': '---\ntitle: Trip\n---\n',
  })
  await page.goto('/notes')
  await page.getByRole('button', { name: 'Plan', exact: true }).click()

  // color-contrast is left out: it flags the "Add item…" button behind the list.
  const expectNoViolations = async () => {
    const { violations } = await new AxeBuilder({ page }).disableRules('color-contrast').analyze()
    expect(violations.map(v => v.id)).toEqual([])
  }

  for (const [name, placeholder] of [
    ['add to list', 'Find or create a list…'],
    ['person', 'Name…'],
    ['Add item…', 'Add an item or link an entry…'],
  ] as const) {
    const button = page.getByRole('button', { name, exact: true })
    const input = page.getByPlaceholder(placeholder)
    for (const key of ['Enter', 'Space']) {
      await button.focus()
      await page.keyboard.press(key)
      await expect(input).toBeFocused()
      await expect(page.locator('[cmdk-list]')).toBeVisible()
      await expectNoViolations()
      // The empty state is a different tree.
      await page.keyboard.type('zzz')
      await expectNoViolations()
      await page.keyboard.press('Escape')
      await expect(button).toBeFocused()
    }
  }

  // Picking by Enter gives the focus back too.
  const add = page.getByRole('button', { name: 'add to list', exact: true })
  await add.press('Enter')
  await expect(page.getByPlaceholder('Find or create a list…')).toBeFocused()
  await page.keyboard.type('trip')
  await page.keyboard.press('Enter')
  await expect(add).toBeFocused()

  // Clicking another control keeps the focus there.
  await add.press('Enter')
  await expect(page.getByPlaceholder('Find or create a list…')).toBeFocused()
  await page.getByPlaceholder('Title').click()
  await expect(page.getByPlaceholder('Title')).toBeFocused()
})

test('on a phone the pickers open in a sheet that gives the focus back', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await addLocalVault(page, { 'plan.md': '---\ntitle: Plan\n---\n', 'other.md': '---\ntitle: Other\nparticipants: [Alice]\n---\n' })
  await page.goto(`/entry/${VAULT_ID}/plan`)

  const person = page.getByRole('button', { name: 'person', exact: true })
  const sheet = page.locator('[data-slot="drawer-content"]')
  const input = page.getByPlaceholder('Name…')

  await person.tap()
  await expect(input).toBeFocused()
  await sheet.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
  // The input stays put whatever the list holds.
  const before = await input.boundingBox()
  await input.fill('zzz')
  expect(await input.boundingBox()).toEqual(before)
  const { violations } = await new AxeBuilder({ page }).include('[data-slot="drawer-content"]').analyze()
  expect(violations.map(v => v.id)).toEqual([])

  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(person).toBeFocused()

  await person.tap()
  await page.getByRole('option', { name: 'Alice', exact: true }).tap()
  await expect(sheet).toHaveCount(0)
  await expect.poll(() => readVaultFile(page, 'plan.md')).toContain('Alice')
  await context.close()
})
