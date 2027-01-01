import { test as base, expect, type Page } from '@playwright/test'
import { connectGitHubVault, MockRepo, mockGitHub } from './githubMock'

/**
 * A GitHub vault wired together in a real browser: the sign-in callback, the
 * first load, a push, and picking up a remote change. `src/storage/__tests__/`
 * covers the sync logic; this covers the app around it. The GitHub API is the
 * in-memory mock in `githubMock.ts`, which enforces the `sha` precondition on
 * writes, so the conflict flow tests the real compare-and-swap path.
 */

const test = base.extend<{ repo: MockRepo; page: Page }>({
  repo: async ({}, use) => { await use(new MockRepo()) },
  page: async ({ browser, repo }, use) => {
    // The PWA service worker would answer requests before `context.route` sees them.
    const context = await browser.newContext({ serviceWorkers: 'block' })
    await mockGitHub(context, repo)
    const page = await context.newPage()
    const errors: Error[] = []
    page.on('pageerror', e => errors.push(e))
    await use(page)
    expect(errors, 'no uncaught page errors').toEqual([])
    expect(repo.unmocked, 'every api.github.com request is mocked').toEqual([])
    await context.close()
  },
})

const title = (page: Page) => page.getByPlaceholder('Title')
const body = (page: Page) => page.locator('.cm-content')
const card = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const note = (name: string, text: string) => `---\ntitle: ${name}\n---\n\n${text}\n`

async function syncNow(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sync status' }).click()
  await page.getByRole('button', { name: 'Sync now' }).click()
  await page.keyboard.press('Escape')
}

/**
 * Syncs from /notes and waits for a file added just before to arrive. A cycle
 * pushes before it pulls, so by then anything saved earlier is in the repo.
 */
async function syncRoundTrip(page: Page, repo: MockRepo): Promise<void> {
  repo.write('marker.md', note('Marker', 'Added remotely.'))
  await syncNow(page)
  await expect(card(page, 'Marker')).toBeVisible()
}

test('connect: signing in and picking the repo loads its files', async ({ page, repo }) => {
  repo.write('hello.md', note('Hello from GitHub', 'Stored on the remote.'))
  await connectGitHubVault(page)
  await page.goto('/notes')
  await card(page, 'Hello from GitHub').click()
  await expect(body(page)).toHaveText('Stored on the remote.')
})

test('push: a new entry reaches the repo and survives a reload', async ({ page, repo }) => {
  await connectGitHubVault(page)
  await page.goto('/entry/new')
  await title(page).fill('Pushed entry')
  await body(page).fill('Written in the browser.')

  await expect.poll(() => repo.read('pushed-entry.md')).toContain('Written in the browser.')
  expect(repo.read('pushed-entry.md')).toContain('title: Pushed entry')

  // A new entry is dated today, so it is on the agenda rather than in Notes.
  await page.goto('/')
  await card(page, 'Pushed entry').click()
  await expect(body(page)).toHaveText('Written in the browser.')
})

test('pull: a change made on the remote shows up after a sync', async ({ page, repo }) => {
  repo.write('shared.md', note('Shared', 'Version one.'))
  await connectGitHubVault(page)
  await page.goto('/notes')
  await card(page, 'Shared').click()
  await expect(body(page)).toHaveText('Version one.')

  repo.write('shared.md', note('Shared', 'Version two.'))
  repo.write('added.md', note('Added remotely', 'New file.'))
  await card(page, 'Back').click()
  await syncNow(page)
  await expect(card(page, 'Added remotely')).toBeVisible()
  await card(page, 'Shared').click()
  await expect(body(page)).toHaveText('Version two.')
})

test('conflict: editing a file both sides changed keeps both versions', async ({ page, repo }) => {
  repo.write('plan.md', note('Plan', 'Base.'))
  await connectGitHubVault(page)
  await page.goto('/notes')
  await card(page, 'Plan').click()
  await expect(body(page)).toHaveText('Base.')

  // The remote moves on; the app does not know yet, so its push carries a stale sha.
  repo.write('plan.md', note('Plan', 'Remote edit.'))
  await body(page).fill('Local edit.')

  const copy = () => repo.paths().find(p => /^plan_\d{8}-\d{6}\.md$/.test(p))
  await expect.poll(copy).toBeDefined()
  expect(repo.read('plan.md')).toContain('Remote edit.')
  expect(repo.read(copy()!)).toContain('Local edit.')
})

/** Has github.com approve every sign-in at once, returning to the callback with the state it was sent. */
async function approveSignIn(page: Page): Promise<void> {
  await page.context().route('https://github.com/login/oauth/authorize**', route => {
    const sent = new URL(route.request().url()).searchParams
    return route.fulfill({
      status: 302,
      headers: { location: `${sent.get('redirect_uri')}?code=c&state=${sent.get('state')}` },
    })
  })
}

test('join: an invite link leads through sign-in to the shared calendar, with no tour and no picker', async ({ page, repo }) => {
  repo.write('hello.md', note('Hello from GitHub', 'Stored on the remote.'))
  await approveSignIn(page)
  await page.goto('/join/octo/notes')
  await expect(page.getByRole('heading', { name: 'octo shared a calendar with you' })).toBeVisible()
  const signIn = page.getByRole('button', { name: 'Sign in with GitHub' })
  await expect(signIn).toBeEnabled() // restore is over, which is when the tour would start
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await signIn.click()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goto('/notes')
  await expect(card(page, 'Hello from GitHub')).toBeVisible()

  await page.goto('/join/octo/notes')
  await page.getByRole('button', { name: 'Open calendar' }).click()
  await expect(page).toHaveURL('/')
})

test('join: new entries stay on this device, also after a reload', async ({ page, repo }) => {
  await approveSignIn(page)
  await page.goto('/join/octo/notes')
  await page.getByRole('button', { name: 'Sign in with GitHub' }).click()
  await expect(page).toHaveURL('/')
  await expect(page.getByText('New entries stay on this device.')).toBeVisible()

  for (const name of ['Therapist appointment', 'Second private entry']) {
    await page.goto('/entry/new')
    await title(page).fill(name)
    await body(page).fill('Private.')
    await page.goto('/') // the reload; the entry is on the agenda
    await expect(card(page, name)).toBeVisible()
  }
  await page.goto('/notes')
  await syncRoundTrip(page, repo)
  expect(repo.paths()).toEqual(['marker.md'])
})

test('join: a repo the account cannot reach is explained', async ({ page }) => {
  await approveSignIn(page)
  await page.goto('/join/octo/other.notes')
  await page.getByRole('button', { name: 'Sign in with GitHub' }).click()
  await expect(page.getByRole('heading', { name: "Can't open octo/other.notes yet" })).toBeVisible()
})

test('file view: shows the stored text and links to the file once it has synced', async ({ page, repo }) => {
  // Unusual frontmatter order, which a re-serialisation would normalise.
  const text = '---\ntitle: Odd order\nid: 7\n---\n\nUntouched.\n'
  repo.write('lists/odd order.md', text)
  await connectGitHubVault(page)
  await page.goto('/notes')
  await card(page, 'Odd order').click()
  await page.getByRole('button', { name: 'Show file lists/odd order.md' }).click()
  await expect(page.getByLabel('File contents')).toHaveValue(text)
  await expect(page.getByRole('link', { name: 'Open on GitHub' }))
    .toHaveAttribute('href', 'https://github.com/octo/notes/blob/main/lists/odd%20order.md')
})

test('a link to /entry/new?title=… only prefills the draft; typing saves it', async ({ page, repo }) => {
  repo.write('groceries.md', note('Groceries', 'Milk.'))
  await connectGitHubVault(page)
  await page.goto('/notes')

  // What any other site can send: it must not write to the vault by itself.
  await page.goto('/entry/new?title=x&date=2026-12-31&lists=["octo-notes::groceries"]')
  await expect(title(page)).toHaveValue('x')
  await page.goBack()
  await syncRoundTrip(page, repo)
  expect(repo.paths()).toEqual(['groceries.md', 'marker.md'])

  await page.goForward()
  await title(page).fill('xy')
  await expect.poll(() => repo.paths()).toContain('xy.md')
})
