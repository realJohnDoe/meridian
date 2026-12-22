import type { Page } from '@playwright/test'

/**
 * Connects an OPFS folder holding `files` as a local-folder vault with the id
 * `vault`. The Tutorial vault can't stand in: its backend discards writes.
 */
export async function connectVault(page: Page, files: Record<string, string>): Promise<void> {
  await page.context().addInitScript(() => {
    localStorage.setItem('meridian.tourDone', '1')
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle('vault', { create: true }),
    })
  })
  await page.goto('/settings/vault/new')
  await page.evaluate(async files => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault', { create: true })
    for (const [name, content] of Object.entries(files)) {
      const out = await (await dir.getFileHandle(name, { create: true })).createWritable()
      await out.write(content)
      await out.close()
    }
  }, files)
  await page.getByRole('button', { name: 'Local folder' }).click()
  await page.getByRole('button', { name: 'Choose folder' }).click()
  await page.waitForURL('**/settings')
}

/** A vault file's content on disk, or null when it doesn't exist. */
export function readVaultFile(page: Page, name: string): Promise<string | null> {
  return page.evaluate(async name => {
    try {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault')
      return await (await (await dir.getFileHandle(name)).getFile()).text()
    } catch { return null }
  }, name)
}
