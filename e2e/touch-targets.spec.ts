import { test, expect, type Locator, type Page } from '@playwright/test'
import { waitForStableLayout } from './settle'

/**
 * Phone control heights. jsdom has no layout, so heights and hit areas are
 * only checkable here: fields and dropdowns share one height, and a button's
 * touch area is 44px tall whatever its own height.
 */
test.use({ viewport: { width: 390, height: 844 } })

async function visit(page: Page, path: string) {
  await page.addInitScript(() => localStorage.setItem('meridian.tourDone', '1'))
  await page.goto(path)
  await page.locator('[data-flow-screen]').first().waitFor()
  await waitForStableLayout(page)
}

/** Whether a tap 21px above and below the element's centre still lands on it. */
async function touchHeightIs44(target: Locator) {
  await target.scrollIntoViewIfNeeded()
  const box = (await target.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  return target.evaluate((el, [cx, cy]) => [-21, 21].every(d => el.contains(document.elementFromPoint(cx, cy + d))), [x, y] as const)
}

test('a field and a dropdown in one row have equal height', async ({ page }) => {
  await visit(page, '/entry/new?itemType=task&date=2026-09-04&time=10:00')
  await page.getByRole('button', { name: 'Duration' }).click()
  const dialog = page.getByRole('dialog')
  const input = dialog.locator('input:visible').first()
  const select = dialog.locator('[data-slot="select-trigger"]:visible').first()
  const [i, s] = await Promise.all([input.boundingBox(), select.boundingBox()])
  expect(i!.height).toBeCloseTo(44, 1)
  expect(s!.height).toBeCloseTo(i!.height, 1)
})

test('buttons have a 44px touch height', async ({ page }) => {
  await visit(page, '/settings/vault/example')
  for (const name of [/export \.ics/i, /^remove/i]) {
    expect(await touchHeightIs44(page.getByRole('button', { name }).first()), String(name)).toBe(true)
  }
  await visit(page, '/settings/vault/new')
  expect(await touchHeightIs44(page.getByRole('button', { name: /^next$/i }).first()), 'Next').toBe(true)
})

test('the reorder handle has a 44px touch height', async ({ page }) => {
  await visit(page, '/entry/example/01-start-here')
  const handle = page.getByLabel('Reorder').first()
  test.skip(!(await handle.count()), 'no reorderable list in this entry')
  const hit = await touchHeightIs44(handle)
  expect(hit).toBe(true)
})
