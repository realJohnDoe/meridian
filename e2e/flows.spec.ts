import { test as base, expect, type Page } from '@playwright/test'
import { addLocalVault, readVaultFile, VAULT_ID } from './localVault'
import { waitForStableLayout } from './settle'

/**
 * The core entry flows against a writable vault in a real browser, covering
 * editor → store → cache → disk. Each flow asserts on the file itself: what the
 * UI shows comes from the store and cache, and would look right with nothing
 * ever reaching the folder.
 */

/** Fails the test on any uncaught page error. */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const errors: Error[] = []
    page.on('pageerror', e => errors.push(e))
    await use(page)
    expect(errors, 'no uncaught page errors').toEqual([])
  },
})

const title = (page: Page) => page.getByPlaceholder('Title')
const body = (page: Page) => page.locator('.cm-content')
const card = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const note = (name: string, text: string) => `---\ntitle: ${name}\n---\n\n${text}\n`

test('create: a new entry is written to disk and survives a reload', async ({ page }) => {
  await addLocalVault(page)
  await page.goto(`/entry/new?vault=${VAULT_ID}`)
  await title(page).fill('Flow test')
  await body(page).fill('Written in a real browser.')

  await expect.poll(() => readVaultFile(page, 'flow-test.md')).toContain('Written in a real browser.')
  expect(await readVaultFile(page, 'flow-test.md')).toContain('title: Flow test')

  // A fresh load of the entry's own URL: reloading /entry/new shows a blank draft.
  await page.goto(`/entry/${VAULT_ID}/flow-test`)
  await expect(title(page)).toHaveValue('Flow test')
  await expect(body(page)).toHaveText('Written in a real browser.')
})

test('create: an entry shows on the list it was created from', async ({ page }) => {
  await addLocalVault(page)
  for (const [route, name] of [['/notes', 'New note'], ['/unscheduled', 'New task']] as const) {
    await page.goto(route)
    await card(page, 'New entry').click()
    // The "no date" seed has to survive the URL being parsed again.
    await page.reload()
    await title(page).fill(name)
    await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
    await card(page, 'Back').click()
    await expect(card(page, name)).toBeVisible()
  }
})

test('create: Enter opens the entry the text names instead of duplicating it', async ({ page }) => {
  await addLocalVault(page, { 'buy-milk.md': note('Buy milk', 'Oat.') })
  for (const query of ['Buy milk', 'buy milk ']) {
    await page.goto('/notes')
    await expect(card(page, 'Buy milk')).toBeVisible()
    const search = page.getByPlaceholder('Search or create…')
    await search.fill(query)
    await search.press('Enter')
    await expect(body(page)).toHaveText('Oat.')
  }
  expect(await readVaultFile(page, 'buy-milk-2.md')).toBeNull()
})

test('create: Enter in the search bar adds the entry and stays, and Undo takes it back', async ({ page }) => {
  const inbox = note('Inbox', 'Sort me.')
  await addLocalVault(page, { 'inbox.md': inbox })
  await page.evaluate(id => {
    localStorage.setItem(`meridian_default_lists_${id}`, JSON.stringify([`${id}::inbox`]))
  }, VAULT_ID)
  await page.goto('/notes')
  await expect(card(page, 'Inbox')).toBeVisible()
  const search = page.getByPlaceholder('Search or create…')
  await search.fill('Call mom')
  await search.press('Enter')
  await search.press('Enter')

  await expect(page.getByText('Saved “Call mom” to Notes')).toBeVisible()
  await expect(page).toHaveURL(/\/notes$/)
  await expect(card(page, 'Call mom')).toBeVisible()
  await expect.poll(() => readVaultFile(page, 'call-mom.md')).toContain('title: Call mom')
  await expect.poll(() => readVaultFile(page, 'inbox.md')).toContain('[[call-mom]]')

  await card(page, 'Undo').click()
  await expect(card(page, 'Call mom')).toHaveCount(0)
  await expect.poll(() => readVaultFile(page, 'call-mom.md')).toBeNull()
  await expect.poll(() => readVaultFile(page, 'inbox.md')).toBe(inbox)
})

const isoDay = (offset: number) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-')
}

test('create: a phone sets the date and list in the search screen, and Undo takes it all back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const trip = note('Trip', 'Packing.')
  await addLocalVault(page, { 'trip.md': trip })
  await page.goto('/')
  await page.getByPlaceholder('Search or create…').click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill('Call mom')

  await card(page, 'Date: today').click()
  await card(page, 'Tomorrow').click()
  await expect(search).toBeFocused()
  await card(page, 'add to list').click()
  // Trip holds nothing yet, so it is only offered once typed.
  await page.keyboard.type('Trip')
  await page.getByRole('option', { name: 'Trip', exact: true }).last().click()
  await expect(search).toBeFocused()
  await search.press('Enter')

  await expect.poll(() => readVaultFile(page, 'call-mom.md')).toContain(isoDay(1))
  await expect.poll(() => readVaultFile(page, 'trip.md')).toContain('[[call-mom]]')
  await card(page, 'Undo').click()
  await expect.poll(() => readVaultFile(page, 'call-mom.md')).toBeNull()
  await expect.poll(() => readVaultFile(page, 'trip.md')).toBe(trip)
})

for (const width of [390, 1440]) {
  test(`create: a typed date is applied on Enter, or kept as text, by keyboard alone at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await addLocalVault(page, { 'pack.md': `---\ntitle: Pack\ndate: ${isoDay(0)}\n---\n` })
    await page.goto('/')
    // Until the vault has loaded, Enter opens the form instead of adding the entry.
    await expect(page.getByText('Pack', { exact: true })).toBeVisible()
    const search = page.getByRole('combobox', { name: 'Search or create…' }).last()
    await page.keyboard.press('/')
    await expect(search).toBeFocused()
    await page.keyboard.type('Call plumber tomorrow 3pm')

    await expect(page.getByRole('option', { name: /^Create "Call plumber"\./ })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Date: .*3:00/ })).toBeVisible()
    await page.keyboard.press('Enter')
    await expect.poll(() => readVaultFile(page, 'call-plumber.md')).toMatch(new RegExp(`${isoDay(1)}[^]*15:00`))

    await search.fill('')
    await search.focus()
    await page.keyboard.type('Call plumber tomorrow 3pm')
    const keep = page.getByRole('button', { name: 'Keep as text' })
    await expect(keep).toBeVisible()
    for (let i = 0; i < 12 && !await keep.evaluate(e => e === document.activeElement); i++) await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('Call plumber tomorrow 3pm')
    await page.keyboard.press('Enter')
    await expect.poll(() => readVaultFile(page, 'call-plumber-tomorrow-3pm.md')).not.toBeNull()
  })
}

for (const width of [390, 1440]) {
  test(`create: the date and list are set by keyboard alone at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await addLocalVault(page, { 'trip.md': note('Trip', 'Packing.') })
    await page.goto('/')
    // The one inside the search layer on a phone, the topbar's own on desktop.
    const search = page.getByRole('combobox', { name: 'Search or create…' }).last()
    const tabTo = async (name: string) => {
      for (let i = 0; i < 12 && !await card(page, name).evaluate(e => e === document.activeElement); i++) await page.keyboard.press('Tab')
      await expect(card(page, name)).toBeFocused()
    }
    await expect(card(page, 'New entry')).toBeVisible()
    await page.keyboard.press('/')
    await expect(search).toBeFocused()
    await page.keyboard.type('Call mom')

    await tabTo('Date: today')
    // Escape closes only what is on top.
    await page.keyboard.press('Enter')
    await expect(card(page, 'Tomorrow')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(search).toBeFocused()
    await tabTo('Date: today')
    await page.keyboard.press('Enter')
    await tabTo('Tomorrow')
    await page.keyboard.press('Enter')
    await expect(search).toBeFocused()

    await tabTo('add to list')
    await page.keyboard.press('Enter')
    await expect(page.getByPlaceholder('Find or create a list…')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(search).toBeFocused()
    await tabTo('add to list')
    await page.keyboard.press('Enter')
    await expect(page.getByPlaceholder('Find or create a list…')).toBeFocused()
    await page.keyboard.type('trip')
    await page.keyboard.press('Enter')
    await expect(search).toBeFocused()
    await page.keyboard.press('Enter')

    await expect.poll(() => readVaultFile(page, 'call-mom.md')).toContain(isoDay(1))
    await expect.poll(() => readVaultFile(page, 'trip.md')).toContain('[[call-mom]]')
  })
}

test('create: leaving an entry the filter hides offers to show it', async ({ page }) => {
  await addLocalVault(page, {
    'plan.md': '---\ntitle: Plan\nparticipants: [Alice]\n---\n',
    // The filter only offers "No participants" when an entry has none.
    'other.md': note('Other', 'Nobody.'),
  })
  await page.goto('/notes')
  await card(page, 'Filter calendars and people').click()
  await page.getByLabel('No participants').click()
  await page.keyboard.press('Escape')
  await card(page, 'New entry').click()
  await title(page).fill('Buy stamps')
  await card(page, 'Back').click()

  await expect(page.getByText('Saved. Hidden by your filter')).toBeVisible()
  await expect(card(page, 'Buy stamps')).toHaveCount(0)
  await card(page, 'Show').click()
  await expect(card(page, 'Buy stamps')).toBeVisible()
})

test('filter: an event reads from the side of the person shown, and its file does not change', async ({ page }) => {
  const karate = `---
title: Karate
date: "${isoDay(0)}"
time: "16:00"
duration: 1h
participants: [Alex]
meanwhile:
  - participants: [Sam, Mia]
---
`
  await addLocalVault(page, { 'karate.md': karate })
  await page.goto('/')
  await expect(card(page, 'Karate')).toBeVisible()
  await card(page, 'Filter calendars and people').click()
  await page.getByRole('checkbox', { name: 'Alex' }).click()
  await page.getByRole('checkbox', { name: 'Mia' }).click()
  await page.keyboard.press('Escape')

  // Not inside an inert pane: a month grid also draws the day in the neighbouring month's pane.
  const withMia = page.locator('[data-occ-key]:not([inert] *)').filter({ hasText: /With Mia/ })
  for (const route of ['/day/', '/week/', '/calendar/']) {
    await page.goto(route + isoDay(0))
    await expect(withMia).toBeVisible()
  }
  await page.goto('/')
  await expect(withMia).toContainText('Meanwhile Karate: Alex')
  await card(page, 'With Mia').click()
  await expect(title(page)).toHaveValue('Karate')
  await card(page, 'Back').click()

  await withMia.locator('.swipe-row').evaluate(row => {
    const touch = (type: string, clientX: number) => row.dispatchEvent(new TouchEvent(type, {
      cancelable: true, touches: [new Touch({ identifier: 1, target: row, clientX, clientY: 0 })],
    }))
    touch('touchstart', 300)
    touch('touchmove', 100)
    touch('touchend', 100)
  })
  await expect(withMia).toHaveCount(0)
  await card(page, 'Undo').click()
  await expect(withMia).toBeVisible()
  expect(await readVaultFile(page, 'karate.md')).toBe(karate)
})

/**
 * The clock is paused before typing, so the editor's debounced autosave can
 * never fire: only a flush on the way out can get the edit to disk. (Reload,
 * URL navigation and tab close are covered by `leave-early.spec.ts`.)
 */
for (const way of ['Back', 'hiding the page'] as const) {
  test(`edit: ${way} before the autosave fires still writes the edit`, async ({ page }) => {
    await page.clock.install()
    await addLocalVault(page, { 'leave-early.md': note('Leave early', 'Before.') })
    await page.goto('/notes')
    await card(page, 'Leave early').click()
    await expect(body(page)).toHaveText('Before.')

    await page.clock.pauseAt(Date.now() + 60_000)
    await body(page).fill('After.')
    if (way === 'Back') {
      await card(page, 'Back').click()
      await expect(body(page)).toHaveCount(0)
    }

    // Hiding the page also pushes the cache to disk at once, without the push's
    // own debounce timer (frozen too). After Back no editor is mounted, so it
    // cannot flush anything Back itself did not.
    await expect.poll(async () => {
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      return readVaultFile(page, 'leave-early.md')
    }).toContain('After.')
  })
}

test('the description is tall only on a note, also when the type changes', async ({ page }) => {
  await addLocalVault(page)
  await page.goto(`/entry/new?vault=${VAULT_ID}&itemType=note`)
  const height = async () => (await body(page).boundingBox())!.height
  const type = (name: string) => page.getByRole('radio', { name }).click()
  await body(page).fill('Kept.')
  expect(await height()).toBeGreaterThanOrEqual(160)
  await type('Task')
  await expect.poll(height).toBeLessThan(60)
  await type('Note')
  await expect.poll(height).toBeGreaterThanOrEqual(160)
  await expect(body(page)).toHaveText('Kept.')
})

for (const itemType of ['task', 'event']) {
  test(`create: a new ${itemType} keeps what is set after its repeat`, async ({ page }) => {
    await addLocalVault(page)
    await page.goto(`/entry/new?vault=${VAULT_ID}&itemType=${itemType}&date=2026-12-28`)
    await title(page).fill('Standup')
    // The bug needs the file to exist before the repeat is set.
    await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
    const chip = (label: string) => page.getByRole('button', { name: new RegExp(`^${label}`) })
    const dialog = page.getByRole('dialog')
    const set = async (label: string, pick?: string) => {
      await chip(label).click()
      if (pick) await dialog.getByRole('button', { name: pick }).click()
      // Priority applies on the tap itself.
      if (label !== 'Priority') await dialog.getByRole('button', { name: 'Set', exact: true }).click()
      await expect(dialog).toHaveCount(0)
      await expect(chip(label), `${label} chip`).toHaveAttribute('aria-pressed', 'true')
    }
    const file = () => readVaultFile(page, 'standup.md')

    await set('Repeat')
    await set('Time')
    await set('Duration')
    if (itemType === 'task') await set('Priority', 'High')
    await chip('Date').click()
    await dialog.getByRole('button', { name: /December 29/ }).click()

    await expect.poll(file).toContain('date: 2026-12-29')
    for (const line of ['repeat:', 'time: 09:00', 'duration:', ...(itemType === 'task' ? ['priority: high'] : [])]) {
      expect(await file()).toContain(line)
    }

    await chip('Repeat').click()
    await dialog.getByRole('button', { name: 'Remove' }).click()
    await expect.poll(file).not.toContain('repeat:')
    await expect(chip('Repeat')).toHaveAttribute('aria-pressed', 'false')
    expect(await file()).toContain('time: 09:00')
  })
}

test('complete: ticking one occurrence of a recurring task leaves its neighbours open', async ({ page }) => {
  const day = (offset: number) => {
    const d = new Date()
    d.setDate(d.getDate() + offset)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  await addLocalVault(page, {
    'water-plants.md': `---\ntitle: Water plants\ndate: "${day(0)}"\nrepeat:\n  type: schedule\n  freq: daily\ndefaults:\n  done: false\n---\n`,
  })
  // The agenda lists the series from its first day: today, tomorrow, the day after.
  const tick = (offset: number) =>
    page.getByTestId('entry-card').filter({ hasText: 'Water plants' }).nth(offset).getByRole('checkbox')

  await page.goto('/')
  await tick(1).click()
  await expect.poll(() => readVaultFile(page, 'water-plants.md')).toContain('done: true')
  const file = (await readVaultFile(page, 'water-plants.md'))!
  expect(file.match(/done: true/g)).toHaveLength(1)
  expect(file).toContain(day(1))

  await page.reload()
  for (const offset of [0, 1, 2]) {
    await expect(tick(offset), `occurrence on ${day(offset)}`).toBeChecked({ checked: offset === 1 })
  }
})

const DOOMED = note('Doomed note', 'Keep me intact.')

/** Deletes the seeded note from its editor, leaving the undo toast up. */
async function deleteDoomedNote(page: Page): Promise<void> {
  await addLocalVault(page, { 'doomed-note.md': DOOMED, 'bystander.md': note('Bystander', 'Stays.') })
  await page.goto('/notes')
  await card(page, 'Doomed note').click()
  await card(page, 'Delete').click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(card(page, 'Bystander')).toBeVisible()
  await expect(card(page, 'Doomed note')).toHaveCount(0)
}

test('delete: Undo brings back the entry and its file', async ({ page }) => {
  await deleteDoomedNote(page)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(card(page, 'Doomed note')).toBeVisible()

  await page.reload()
  await card(page, 'Doomed note').click()
  await expect(body(page)).toHaveText('Keep me intact.')
  await expect.poll(() => readVaultFile(page, 'doomed-note.md')).toBe(DOOMED)
})

for (const [width, height] of [[390, 844], [1280, 800]] as const) {
  test(`at ${width}px, the undo toast sits above the search bar`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await deleteDoomedNote(page)
    const bar = (await page.locator('#filterInput').boundingBox())!
    const toast = page.locator('[data-sonner-toast]')
    // Polled: the toast slides in from below.
    await expect.poll(async () => {
      const box = (await toast.boundingBox())!
      return box.y > height / 2 && box.y + box.height <= bar.y
    }).toBe(true)
  })
}

test('delete: without Undo the entry and its file stay gone', async ({ page }) => {
  await deleteDoomedNote(page)
  // A hovered toast never times out.
  await page.mouse.move(0, 0)
  // The file goes when the toast closes, 10s after the delete.
  await expect.poll(() => readVaultFile(page, 'doomed-note.md'), { timeout: 20_000 }).toBeNull()

  await page.reload()
  await expect(card(page, 'Bystander')).toBeVisible()
  await expect(card(page, 'Doomed note')).toHaveCount(0)
  expect(await readVaultFile(page, 'doomed-note.md')).toBeNull()
})

test('settings: Back from an archived entry finds the list open and scrolled where it was', async ({ page }) => {
  const names = Array.from({ length: 40 }, (_, i) => `Old ${String(i + 1).padStart(2, '0')}`)
  await addLocalVault(page, Object.fromEntries(
    names.map(name => [`${name}.md`, `---\ntitle: ${name}\narchived: true\n---\n`]),
  ))
  await page.goto(`/settings/vault/${VAULT_ID}`)
  await card(page, 'Show 40 archived entries').click()
  await waitForStableLayout(page)
  const link = page.getByRole('link', { name: 'Old 30' })
  await link.scrollIntoViewIfNeeded()
  const scrollY = await page.evaluate(() => window.scrollY)
  expect(scrollY).toBeGreaterThan(0)

  await link.click()
  await expect(title(page)).toHaveValue('Old 30')
  await card(page, 'Back').click()

  await expect(link).toBeInViewport()
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollY)
})
