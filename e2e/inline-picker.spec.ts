import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '@playwright/test'
import { addLocalVault } from './localVault'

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
