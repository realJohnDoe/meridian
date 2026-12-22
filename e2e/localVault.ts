import { expect, type Page } from '@playwright/test'

/**
 * A writable vault for the flow tests: a local-folder vault whose "folder" is a
 * directory in the origin-private file system (OPFS), so it survives reloads,
 * needs no permission prompt, and its files can be read back from the page.
 * Every Playwright test has its own context, so vaults never leak between tests.
 * The Tutorial vault can't serve here: its writes are no-ops.
 */

const DIR = 'vault'
/** The vault id the app derives from the folder name — the `<vaultId>` URL segment. */
export const VAULT_ID = DIR

/** Seeds `files` (name → content) and registers the folder through the add-vault wizard. */
export async function addLocalVault(page: Page, files: Record<string, string> = {}): Promise<void> {
  await page.addInitScript(dir => {
    localStorage.setItem('meridian.tourDone', '1')
    Object.assign(window, {
      showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(dir, { create: true }),
    })
  }, DIR)
  await page.goto('/settings/vault/new')
  await page.evaluate(async ({ dir, files }) => {
    const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle(dir, { create: true })
    for (const [name, content] of Object.entries(files)) {
      const writable = await (await handle.getFileHandle(name, { create: true })).createWritable()
      await writable.write(content)
      await writable.close()
    }
  }, { dir: DIR, files })
  await page.getByRole('button', { name: /Local folder/ }).click()
  await page.getByRole('button', { name: 'Choose folder' }).click()
  await expect(page).not.toHaveURL(/\/settings\/vault\/new/)
}

/** The content of a file in the vault folder, or null when there is no such file. */
export function readVaultFile(page: Page, name: string): Promise<string | null> {
  return page.evaluate(async ({ dir, name }) => {
    for (;;) {
      try {
        const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle(dir)
        return await (await (await handle.getFileHandle(name)).getFile()).text()
      } catch (e) {
        const { name: error } = e as DOMException
        if (error === 'NotFoundError') return null
        // The app replaced the file between getFile() and text(): read it again.
        if (error !== 'NotReadableError') throw e
      }
    }
  }, { dir: DIR, name })
}
