import AxeBuilder from '@axe-core/playwright'
import { test, expect, type Page } from '@playwright/test'
import { waitForStableLayout } from './settle'

/**
 * axe-core on one screen per shape: accessible names, ARIA structure, landmarks
 * and headings. Contrast is off — axe can't resolve this app's colours, see
 * contrast-sweep.spec.ts, which covers it.
 */
const SCREENS: { path: string; ready: string; query?: string }[] = [
  { path: '/', ready: '[data-testid="entry-card"]' },
  { path: '/', ready: '[data-testid="entry-card"]', query: 'e' },
  { path: '/unscheduled', ready: '[data-testid="entry-card"]' },
  { path: '/notes', ready: '[data-testid="entry-card"]' },
  { path: '/day/2026-09-04', ready: '[data-occ-key]' },
  { path: '/week/2026-09-04', ready: '[data-occ-key]' },
  { path: '/calendar/2026-09-01', ready: '[data-app-content] button' },
  { path: '/entry/example/01-start-here', ready: '[data-flow-screen] .cm-content' },
  { path: '/entry/new', ready: '[data-flow-screen] .cm-content' },
  { path: '/settings', ready: '[data-flow-screen]' },
  { path: '/join/acme/notes', ready: '[data-flow-screen]' },
]

/** One line per offending element, so a failure names what to fix. */
async function violations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze()
  return violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target.join(' ')}`))
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test.describe(`${viewport.width}px`, () => {
    test.use({ viewport })

    for (const { path, ready, query } of SCREENS) {
      test(query ? `${path} searching` : path, async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('meridian.tourDone', '1'))
        // The Tutorial vault's entries sit around today, and some paths above name a date.
        await page.clock.setFixedTime(new Date(2026, 8, 4, 12, 0, 0))
        await page.goto(path)
        await page.locator(ready).first().waitFor({ state: 'attached' })
        if (query) {
          await page.getByPlaceholder('Search or create…').click()
          await page.keyboard.type(query)
          await page.locator('[id^="search-option-"]').nth(1).waitFor()
        }
        await waitForStableLayout(page)
        expect(await violations(page)).toEqual([])
      })
    }
  })
}
