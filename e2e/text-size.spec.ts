import { expect, test } from '@playwright/test'
import { addLocalVault, VAULT_ID } from './localVault'

/**
 * WCAG 1.4.4: at 150–200% text size on a phone, an event with five
 * participants still shows the start of its title and its time, and the topbar
 * still shows the start of the month. Simulated the way a browser's text-size
 * setting works, by scaling the root font size.
 */
const today = new Date().toISOString().slice(0, 10)

for (const [width, percent] of [[390, 200], [320, 150]] as const) {
  test(`card and topbar stay readable at ${percent}% on ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await addLocalVault(page, {
      'design.md': `---\ntitle: Design review\ndate: ${today}\ntime: '10:00'\nparticipants: [Alice Ann, Bob Bee, Cy Cee, Dee Dum, Eve Eff]\n---\n`,
    })
    await page.goto('/')
    await page.addStyleTag({ content: `html { font-size: ${percent}% !important }` })
    const card = page.getByTestId('entry-card').first()
    await expect(card).toBeVisible()

    const title = card.getByText('Design review')
    expect((await title.boundingBox())?.width).toBeGreaterThan(60)
    await expect(card.getByText(/^10:00/)).toBeVisible()

    const month = page.locator('[data-topbar] button[aria-expanded] > span').first()
    expect((await month.boundingBox())?.width).toBeGreaterThan(50)
  })
}

/**
 * WCAG 1.4.4 at 200%: the Time, Duration and Repeat dialogs keep Remove, Cancel
 * and Set on screen, so a touch user can still save. The footer wraps rather
 * than running off the dialog's right edge.
 */
test('Time, Duration and Repeat keep Set on screen and saving works at 200% on 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await addLocalVault(page, {
    'standup.md': `---\ntitle: Standup\ndate: ${today}\ntime: '09:00'\nduration: 1h\nrepeat:\n  type: schedule\n  freq: daily\n---\n`,
  })
  await page.goto(`/entry/${VAULT_ID}/standup`)
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' })
  const dialog = page.getByRole('dialog')
  for (const label of ['Time', 'Duration', 'Repeat']) {
    await page.getByRole('button', { name: new RegExp(`^${label}`) }).click()
    await expect(dialog).toBeVisible()
    const inside = async (name: string) => {
      const box = await dialog.getByRole('button', { name, exact: true }).boundingBox()
      const shell = await dialog.boundingBox()
      expect(box, `${label}: ${name}`).not.toBeNull()
      expect(box!.x, `${label}: ${name} left`).toBeGreaterThanOrEqual(shell!.x)
      expect(box!.x + box!.width, `${label}: ${name} right`).toBeLessThanOrEqual(shell!.x + shell!.width)
    }
    await inside('Remove')
    await inside('Cancel')
    await inside('Set')
    await dialog.getByRole('button', { name: 'Set', exact: true }).click()
    await expect(dialog, `${label} closes on Set`).toHaveCount(0)
  }
})
