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
