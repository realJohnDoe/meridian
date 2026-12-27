import { expect, test } from '@playwright/test'
import { addLocalVault } from './localVault'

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
