import { expect, test } from '@playwright/test'
import { addLocalVault, readVaultFile, VAULT_ID } from './localVault'

/**
 * The phone time wheels turn scroll positions into values in px, so their rows
 * must not grow with the browser's default text size. Only a real browser has
 * the layout to tell.
 */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

test('time wheels save the shown time at a 28px default font size', async ({ page }) => {
  await addLocalVault(page, {
    'standup.md': "---\ntitle: Standup\ndate: 2027-01-04\ntime: '09:00'\n---\n",
  })
  await page.goto(`/entry/${VAULT_ID}/standup`)
  await page.addStyleTag({ content: 'html { font-size: 28px !important }' })
  const dialog = page.getByRole('dialog')
  const time = page.getByRole('button', { name: /^Time/ })

  for (const [pick, shown, saved] of [[null, '9:00 AM', '09:00'], ['10', '10:00 AM', '10:00']] as const) {
    await time.click()
    await expect(dialog).toBeVisible()
    if (pick) await dialog.getByRole('listbox', { name: 'Hour' }).getByRole('option', { name: pick, exact: true }).click()
    // Each wheel's selected value comes to rest on its middle row.
    await expect.poll(() => dialog.getByRole('listbox').evaluateAll(wheels => Math.max(...wheels.map(wheel => {
      const mid = (el: Element) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2
      return Math.abs(mid(wheel.querySelector('[aria-selected="true"]')!) - mid(wheel))
    })))).toBeLessThan(1)
    // Set can be off screen at this text size, so press it from the keyboard.
    await dialog.getByRole('button', { name: 'Set', exact: true }).press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(time).toContainText(shown)
    await expect.poll(() => readVaultFile(page, 'standup.md')).toContain(saved)
  }
})
