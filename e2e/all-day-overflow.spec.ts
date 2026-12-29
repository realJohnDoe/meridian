import { test } from '@playwright/test'
import { addLocalVault } from './localVault'

// The overflow rows must paint above the day cards behind them — paint order,
// which jsdom can't see. A phone width gives the 3-day page.
test.use({ viewport: { width: 390, height: 780 } })

for (const view of ['week', 'day']) test(`expanding the all-day strip in the ${view} view shows every item`, async ({ page }) => {
  const names = [1, 2, 3, 4, 5].map(i => `Item ${i}`)
  await addLocalVault(page, Object.fromEntries(
    names.map(name => [`${name}.md`, `---\ntitle: ${name}\ndate: "2030-01-07"\n---\n`]),
  ))
  await page.goto(`/${view}/2030-01-07`)
  await page.getByRole('button', { name: 'Show more events' }).click()

  // A trial click passes only when nothing covers the pill. The day cards take
  // no pointer events, so give them some or the click sees straight through.
  await page.addStyleTag({ content: '* { pointer-events: auto !important }' })
  for (const name of names) await page.getByRole('button', { name, exact: true }).click({ trial: true, timeout: 5000 })
})
