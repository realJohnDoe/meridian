import { test, expect, type Page } from '@playwright/test'

/** The add wizard's history: its second step is an entry of its own. jsdom has no real Back. */

// The PWA service worker would answer requests before `context.route` sees them.
test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })

const FEED_URL = 'https://calendar.test/private-secret.ics'
const FEED = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:1',
  'DTSTART:20260501T090000Z', 'SUMMARY:Match', 'END:VEVENT', 'END:VCALENDAR', '',
].join('\r\n')

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const address = (page: Page) => page.getByLabel('Calendar address')
const source = (page: Page) => page.getByRole('button', { name: /Calendar subscription/ })

async function openIcalStep(page: Page): Promise<void> {
  await page.addInitScript(() => { localStorage.setItem('meridian.tourDone', '1') })
  await page.context().route(/\/ical\?url=/, route => route.fulfill({ contentType: 'text/calendar', body: FEED }))
  await page.goto('/settings')
  await page.getByRole('link', { name: /Add folder or calendar/ }).click()
  await source(page).click()
  await button(page, 'Next').click()
  await expect(page).toHaveURL(/\/settings\/vault\/new\?step=ical$/)
}

test('Back returns to the first step, and forward keeps the address', async ({ page }) => {
  await openIcalStep(page)
  await address(page).fill(FEED_URL)
  expect(page.url()).not.toContain('secret')
  await page.goBack()
  await expect(source(page)).toBeVisible()
  await page.goForward()
  await expect(address(page)).toHaveValue(FEED_URL)
  expect(page.url()).not.toContain('secret')
  await page.goBack()
  await expect(source(page)).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/settings$/)
})

for (const back of ['step', 'topbar'] as const) {
  test(`the ${back} Back button returns to the first step`, async ({ page }) => {
    await openIcalStep(page)
    await page.getByRole('button', { name: 'Back', exact: true })[back === 'step' ? 'last' : 'first']().click()
    await expect(source(page)).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/\/settings$/)
  })
}

test('Enter checks the address, and Back after adding skips the wizard', async ({ page }) => {
  await openIcalStep(page)
  await address(page).fill(FEED_URL)
  await address(page).press('Enter')
  await expect(page.getByText('1 event found')).toBeVisible()
  expect(page.url()).not.toContain('secret')
  await button(page, 'Add calendar').click()
  await expect(page).toHaveURL(/\/$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/settings$/)
})

test('an unknown step shows the first one', async ({ page }) => {
  await page.goto('/settings/vault/new?step=nope')
  await expect(source(page)).toBeVisible()
})
