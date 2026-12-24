import { test, expect, type Page } from '@playwright/test'
import { connectGitHubVault, MockRepo, mockGitHub } from './githubMock'
import { addLocalVault, readVaultFile, VAULT_ID } from './localVault'

/**
 * The question asked after connecting a folder while entries are still on this
 * device. What moves where is unit-tested in `group-move.test.ts` and
 * `deviceMove.test.ts`; this covers the connect paths, and a real reload.
 */

// The PWA service worker would answer requests before `context.route` sees them.
test.use({ serviceWorkers: 'block' })

const title = (page: Page) => page.getByPlaceholder('Title')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const question = (page: Page) => page.getByRole('alertdialog', { name: /^Move your / })

async function create(page: Page, name: string): Promise<void> {
  // Via another page: going to the URL already open is a reload, which resumes the draft.
  await page.goto('/')
  await page.goto('/entry/new')
  await title(page).fill(name)
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
}

/** A list "Errands", and two tasks of which "Buy stamps" is on it. */
async function createEntries(page: Page): Promise<void> {
  await page.addInitScript(() => { localStorage.setItem('meridian.tourDone', '1') })
  await create(page, 'Errands')
  await create(page, 'Call the plumber')
  await create(page, 'Buy stamps')
  await button(page, 'add to list').click()
  await page.getByPlaceholder('Find or create a list…').fill('Errands')
  await page.getByRole('option', { name: /Errands/ }).first().click()
  await page.goto('/')
}

/** Which vaults hold a file for each entry, straight from the cache. */
function storedIn(page: Page): Promise<string[]> {
  return page.evaluate(() => new Promise<string[]>((resolve, reject) => {
    const open = indexedDB.open('meridian_v3')
    open.onerror = () => { reject(open.error!) }
    open.onsuccess = () => {
      const all = open.result.transaction('files').objectStore('files').getAll()
      all.onsuccess = () => { open.result.close(); resolve((all.result as { vaultPath: string }[]).map(r => r.vaultPath).sort()) }
    }
  }))
}

const FILES = ['buy-stamps.md', 'call-the-plumber.md', 'errands.md']
const FEED = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:Feed', 'BEGIN:VEVENT', 'UID:1',
  'DTSTART:20260501T090000Z', 'SUMMARY:Match', 'END:VEVENT', 'END:VCALENDAR', '',
].join('\r\n')
const inVault = (id: string) => FILES.map(f => `${id}::${f}`)

test('accepting moves everything into the folder, links intact', async ({ page }) => {
  await createEntries(page)
  await addLocalVault(page, { 'errands.md': '---\ntitle: Work errands\n---\n' })
  await expect(question(page)).toHaveAccessibleName('Move your 3 entries to vault?')
  await button(page, 'Move').click()
  await expect(question(page)).toHaveCount(0)

  await expect.poll(() => readVaultFile(page, 'errands-2.md')).toContain('title: Errands')
  await expect.poll(() => readVaultFile(page, 'call-the-plumber.md')).toContain('title: Call the plumber')
  await expect.poll(() => readVaultFile(page, 'buy-stamps.md')).toContain('title: Buy stamps')
  // The list was renamed on the clash, and its link followed.
  expect(await readVaultFile(page, 'errands-2.md') + (await readVaultFile(page, 'buy-stamps.md'))!).toMatch(/\[\[(buy-stamps|errands-2)\]\]/)
  expect(await readVaultFile(page, 'errands.md')).toContain('title: Work errands')
  await page.goto(`/entry/${VAULT_ID}/errands-2`)
  await expect(page.getByText('Buy stamps')).toBeVisible()
  await page.goto('/settings')
  await expect(page.getByText('vault', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('On this device', { exact: true })).toHaveCount(0)
})

test('declining keeps them on the device, to be moved from Settings', async ({ page }) => {
  await createEntries(page)
  await addLocalVault(page)
  await button(page, 'Keep on this device').click()
  await expect(button(page, 'Call the plumber')).toBeVisible()
  await page.reload()
  await expect(button(page, 'Call the plumber')).toBeVisible()
  await expect(question(page)).toHaveCount(0)
  expect(await storedIn(page)).toEqual(inVault('_device'))

  await page.goto('/settings/vault/_device')
  await button(page, 'Move').click()
  await question(page).getByRole('button', { name: 'Move', exact: true }).click()
  await expect(page).toHaveURL(/\/settings$/)
  expect(await storedIn(page)).toEqual(inVault(VAULT_ID))
})

test('one entry moves from its own page, and the rest stay', async ({ page }) => {
  await createEntries(page)
  await addLocalVault(page)
  await button(page, 'Keep on this device').click()
  await button(page, 'Call the plumber').click()
  await page.getByRole('combobox', { name: /^Folder: On this device/ }).click()
  await page.getByRole('option', { name: 'vault' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Move', exact: true }).click()
  await expect(page).toHaveURL(/\/entry\/vault\/call-the-plumber/)
  await expect(title(page)).toHaveValue('Call the plumber')
  expect(await storedIn(page)).toEqual(['_device::buy-stamps.md', '_device::errands.md', 'vault::call-the-plumber.md'])
})

for (const delay of [0, 5, 20, 60]) {
  test(`a reload ${delay} ms into the move leaves every entry in exactly one place`, async ({ page }) => {
    await createEntries(page)
    await addLocalVault(page)
    await expect(question(page)).toBeVisible()
    await page.evaluate(ms => {
      [...document.querySelectorAll('button')].find(b => b.textContent === 'Move')!.click()
      setTimeout(() => { location.reload() }, ms)
    }, delay)
    await page.waitForEvent('load')
    for (const name of ['Call the plumber', 'Buy stamps', 'Errands']) await expect(button(page, name)).toHaveCount(1)
    expect([inVault('_device'), inVault(VAULT_ID)]).toContainEqual(await storedIn(page))
  })
}

test('a subscription asks nothing', async ({ page }) => {
  await createEntries(page)
  await page.context().route(/\/ical\?url=/, route => route.fulfill({ contentType: 'text/calendar', body: FEED }))
  await page.goto('/settings/vault/new')
  await page.getByRole('button', { name: /Calendar subscription/ }).click()
  await button(page, 'Next').click()
  await page.getByLabel('Calendar address').fill('https://calendar.test/feed.ics')
  await button(page, 'Check calendar').click()
  await button(page, 'Add calendar').click()
  await expect(page.getByText(/connected\./)).toBeVisible()
  await expect(question(page)).toHaveCount(0)
  await expect(button(page, 'Call the plumber')).toBeVisible()
})

test.describe('GitHub', () => {
  test('the question comes first, then the invite toast', async ({ page, context }) => {
    const repo = new MockRepo()
    await mockGitHub(context, repo)
    await createEntries(page)
    await connectGitHubVault(page)
    await expect(question(page)).toContainText('Everyone with access to octo/notes will see them.')
    await expect(page.getByText(/Invite someone/)).toHaveCount(0)
    await button(page, 'Move').click()
    await expect.poll(() => repo.paths()).toEqual(FILES)
    await button(page, 'Invite').click()
    await expect(page).toHaveURL(/\/settings\/vault\/octo-notes/)
  })

  test('joining a shared calendar asks before anything moves', async ({ page, context }) => {
    const repo = new MockRepo()
    await mockGitHub(context, repo)
    await context.route('https://github.com/login/oauth/authorize**', route => {
      const sent = new URL(route.request().url()).searchParams
      return route.fulfill({ status: 302, headers: { location: `${sent.get('redirect_uri')}?code=c&state=${sent.get('state')}` } })
    })
    await createEntries(page)
    await page.goto('/join/octo/notes')
    await button(page, 'Sign in with GitHub').click()
    await expect(question(page)).toBeVisible()
    expect(repo.paths()).toEqual([])
    expect(await storedIn(page)).toEqual(inVault('_device'))
    await button(page, 'Keep on this device').click()
    await expect(page.getByText(/octo\/notes connected/)).toBeVisible()
    expect(repo.paths()).toEqual([])
  })
})
