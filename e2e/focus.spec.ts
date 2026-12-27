import { test, expect, type Locator, type Page } from '@playwright/test'
import { addLocalVault, VAULT_ID } from './localVault'

/**
 * Where keyboard focus lands on opening and leaving an entry or a dialog, and what
 * the page is called on each screen. The focus half needs a real browser: which cards
 * exist depends on the virtualized lists' layout.
 */

const card = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** Which card has focus, and where it is on screen. */
const focusedCard = (page: Page) => page.evaluate(() => {
  const el = document.activeElement!
  return {
    name: el.getAttribute('aria-label') ?? el.textContent,
    id: el.closest('[data-occ-key]')?.getAttribute('data-occ-key'),
    top: Math.round(el.getBoundingClientRect().top),
  }
})

/** Opens the focused card with Enter, leaves with Enter on Back, and expects to be back on that card, in place. */
async function openAndLeave(page: Page, name: string) {
  // Focusing may scroll the list to its top, where "Load earlier" then appears and pushes the cards down.
  let before: Awaited<ReturnType<typeof focusedCard>> | undefined
  await expect.poll(async () => {
    const last = before
    before = await focusedCard(page)
    return last?.top === before.top
  }, { intervals: [100] }).toBe(true)
  expect(before?.name).toBe(name)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name, level: 1 })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(card(page, 'Back')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => focusedCard(page)).toEqual(before)
}

const isoDay = (offset: number) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test.describe(`${viewport.width}px`, () => {
    test.use({ viewport })

    test('agenda: focus returns to the same one of a repeating entry\'s cards', async ({ page }) => {
      await addLocalVault(page, {
        'standup.md': `---\ntitle: Standup\ndate: ${isoDay(0)}\nrepeat:\n  type: schedule\n  freq: daily\n---\n`,
      })
      await page.goto('/')
      await card(page, 'Standup').nth(3).focus()
      await openAndLeave(page, 'Standup')
    })

    test('agenda: an overdue task\'s two cards are told apart', async ({ page }) => {
      await addLocalVault(page, { 'late.md': `---\ntitle: Late\ndate: ${isoDay(-1)}\ndone: false\n---\n` })
      await page.goto('/')
      await expect(card(page, 'Late')).toHaveCount(2)
      for (const i of [0, 1]) {
        await card(page, 'Late').nth(i).focus()
        await openAndLeave(page, 'Late')
      }
    })

    test('Notes: focus returns to a card far down the list', async ({ page }) => {
      await addLocalVault(page, Object.fromEntries(Array.from({ length: 60 }, (_, i) => {
        const n = String(i).padStart(2, '0')
        return [`note-${n}.md`, `---\ntitle: Note ${n}\n---\n`]
      })))
      await page.goto('/notes')
      await card(page, 'Note 00').focus()
      while ((await focusedCard(page)).name !== 'Note 40') await page.keyboard.press('Tab')
      await openAndLeave(page, 'Note 40')
    })
  })
}

test('Day: focus returns to the block', async ({ page }) => {
  await addLocalVault(page, { 'lunch.md': `---\ntitle: Lunch\ndate: ${isoDay(0)}\ntime: "09:00"\nduration: 1h\n---\n` })
  await page.goto(`/day/${isoDay(0)}`)
  const block = page.getByRole('button', { name: /^Lunch,/ })
  await block.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Lunch' })).toBeFocused()
  await page.goBack()
  await expect(block).toBeFocused()
})

test('search: focus returns to the entry\'s card in the view behind it', async ({ page }) => {
  await addLocalVault(page, { 'one.md': '---\ntitle: One\n---\n', 'two.md': '---\ntitle: Two\n---\n' })
  await page.goto('/notes')
  await expect(card(page, 'Two')).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.keyboard.type('Two')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Two' })).toBeFocused()
  await page.goBack()
  await expect(card(page, 'Two')).toBeFocused()
})

test.describe('leaving search', () => {
  const field = (page: Page) => page.locator('#filterInput')

  async function search(page: Page) {
    await addLocalVault(page, { 'one.md': '---\ntitle: One\n---\n' })
    await page.goto('/notes')
    await expect(card(page, 'One')).toBeVisible()
    await field(page).click()
    await field(page).fill('One')
  }

  test.describe('desktop', () => {
    test.use({ viewport: { width: 1440, height: 900 } })

    test('clearing or closing it leaves focus in the field', async ({ page }) => {
      await search(page)
      const clear = card(page, 'Clear search')
      const backdrop = card(page, 'Close search')
      for (const close of [
        () => clear.press('Enter'),
        () => clear.click(),
        () => clear.press('Escape'),
        // The results panel covers the backdrop's middle.
        () => backdrop.press('Enter'),
      ]) {
        await field(page).fill('One')
        await close()
        await expect(backdrop).toHaveCount(0)
        await expect(field(page)).toBeFocused()
        await expect(field(page)).toHaveValue('')
      }
      await page.keyboard.type('Two')
      await expect(field(page)).toHaveValue('Two')
      await expect(backdrop).toBeVisible()
    })
  })

  test.describe('phone', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('closing it focuses no field', async ({ page }) => {
      await search(page)
      await card(page, 'Close search').click()
      await expect(page.getByRole('dialog', { name: 'Search' })).toHaveCount(0)
      await expect(field(page)).not.toBeFocused()
    })
  })
})

test('a card that is gone leaves focus on the view', async ({ page }) => {
  await addLocalVault(page, { 'one.md': '---\ntitle: One\n---\n', 'two.md': '---\ntitle: Two\n---\n' })
  await page.goto('/notes')
  await card(page, 'Two').click()
  await card(page, 'Delete').click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(card(page, 'Two')).toHaveCount(0)
  await expect(page.getByRole('main', { name: 'Notes' })).toBeFocused()
})

/** Opens the entry's dialog from `opener` by keyboard, closes it with `close`, and expects focus back on `opener`. */
async function openAndClose(page: Page, opener: Locator, close: 'Escape' | 'Cancel' | 'Set') {
  const dialog = page.locator('[role="dialog"], [role="alertdialog"]')
  await opener.focus()
  await page.keyboard.press('Enter')
  // Radix listens for Escape only once the modal is up.
  await expect(dialog).toBeVisible()
  if (close === 'Escape') await page.keyboard.press('Escape')
  else await dialog.getByRole('button', { name: close, exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
}

const TIMED = `---\ntitle: One\ndate: ${isoDay(0)}\ntime: "09:00"\nduration: 1h\n---\n`
const chip = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}`) })

test('closing a dialog returns focus to the control that opened it', async ({ page }) => {
  await addLocalVault(page, { 'one.md': TIMED })
  await page.goto(`/entry/${VAULT_ID}/one`)
  await openAndClose(page, chip(page, 'Date'), 'Escape')
  await openAndClose(page, chip(page, 'Date'), 'Cancel')
  for (const close of ['Escape', 'Cancel', 'Set'] as const) await openAndClose(page, chip(page, 'Duration'), close)
  await openAndClose(page, card(page, 'Delete'), 'Escape')
  await openAndClose(page, card(page, 'Delete'), 'Cancel')
})

test('touch: closing a drawer returns focus to the control that opened it', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await addLocalVault(page, { 'one.md': TIMED })
  await page.goto(`/entry/${VAULT_ID}/one`)
  for (const close of ['Escape', 'Cancel', 'Set'] as const) await openAndClose(page, chip(page, 'Duration'), close)
  await context.close()
})

/**
 * Radix sends Escape and outside presses to the top layer only if every dialog shares one
 * `@radix-ui/react-dismissable-layer`. Vaul (the drawer) brings its own dependency on it, so
 * when this fails after a dependency bump, look for two copies with `pnpm why @radix-ui/react-dismissable-layer` and merge them with `pnpm dedupe`.
 */
test('touch: closing a picker opened from a drawer leaves the drawer open', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await addLocalVault(page, { 'one.md': TIMED })
  await page.goto(`/entry/${VAULT_ID}/one`)
  // By slot, not role: the open picker hides the drawer from the accessibility tree.
  const drawer = page.locator('[data-slot="drawer-content"]')
  const picker = page.locator('[data-slot="dialog-content"]')
  for (const [name, tab, openers] of [
    ['Duration', 'End date & time', [/^\d+\/\d+/, /^\d+:\d\d/]],
    ['Repeat', 'On date', [/^On date.*Select date/]],
  ] as const) {
    await chip(page, name).tap()
    await drawer.getByText(tab).tap()
    for (const opener of openers) {
      for (const close of ['Cancel', 'Escape'] as const) {
        await drawer.getByRole('button', { name: opener }).tap()
        await expect(picker).toBeVisible()
        // For a few milliseconds after the picker mounts, Radix still sends Escape to the drawer. The tap
        // on Cancel waits for the opening animation by itself; a key press has to be told to.
        await picker.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
        if (close === 'Escape') await page.keyboard.press('Escape')
        else await picker.getByRole('button', { name: close, exact: true }).tap()
        await expect(picker, `${opener} picker after ${close}`).toHaveCount(0)
        await expect(drawer, `drawer after ${close} in ${opener} picker`).toHaveAttribute('data-state', 'open')
      }
    }
    await drawer.getByRole('button', { name: 'Cancel', exact: true }).tap()
    await expect(drawer).toHaveCount(0)
  }
  await context.close()
})

test('touch: opening an entry focuses no text field', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await addLocalVault(page, { 'one.md': '---\ntitle: One\n---\n\nText.\n' })
  await page.goto('/notes')
  await card(page, 'One').tap()
  await expect(page.locator('.cm-content')).toHaveText('Text.')
  await expect(page.getByRole('heading', { name: 'One' })).toBeFocused()
  await context.close()
})

test('the page title names the screen and follows an entry\'s title', async ({ page }) => {
  await addLocalVault(page, { 'one.md': '---\ntitle: One\n---\n' })
  for (const [path, name] of [
    ['/', 'Agenda'], ['/calendar/2026-09-01', 'Month'], ['/notes', 'Notes'],
    ['/settings', 'Settings'], ['/settings/appearance', 'Appearance'], ['/entry/new', 'New entry'],
  ] as const) {
    await page.goto(path)
    await expect(page).toHaveTitle(`${name} · Meridian`)
  }
  await page.goto('/notes')
  await card(page, 'One').click()
  await expect(page).toHaveTitle('One · Meridian')
  await page.getByPlaceholder('Title').fill('Renamed')
  await expect(page).toHaveTitle('Renamed · Meridian')
})
