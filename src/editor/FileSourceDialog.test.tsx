// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { useStore } from '@/store'
import { setupStore } from '@/test-utils'
import { entryKey } from '@/fileIO'
import FileSourceDialog from './FileSourceDialog'

const { readEntryFile, flush } = vi.hoisted(() => ({ readEntryFile: vi.fn(), flush: vi.fn() }))
vi.mock('@/persistencePort', () => ({ readEntityFile: readEntryFile }))
vi.mock('@/autoSaveFlushPort', () => ({ flushActiveAutoSave: flush }))

setupStore()

const TEXT = '---\ntitle: Call mom\nid: 1\n---\n\nbody\n'

function open(vault: object, key = entryKey('gh', 'lists/call-mom')) {
  useStore.setState({ vaults: [vault as never] })
  render(<FileSourceDialog fileKey={key} vaultId="gh" open onOpenChange={() => undefined} />)
}

const writeText = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  writeText.mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
})

describe('FileSourceDialog', () => {
  const github = { id: 'gh', name: 'G', kind: 'github', github: { owner: 'you', repo: 'family', branch: 'main' } }

  it('flushes, shows the stored text verbatim, copies it, and links a synced GitHub file', async () => {
    readEntryFile.mockResolvedValue({ content: TEXT, synced: true })
    open(github)
    const pre = await screen.findByLabelText('File contents')
    await waitFor(() => { expect((pre as HTMLTextAreaElement).value).toBe(TEXT) })
    expect(flush).toHaveBeenCalled()
    expect(screen.getByRole('link', { name: /Open on GitHub/ }).getAttribute('href'))
      .toBe('https://github.com/you/family/blob/main/lists/call-mom.md')
    fireEvent.click(screen.getByRole('button', { name: /Copy/ }))
    await waitFor(() => { expect(writeText).toHaveBeenCalledWith(TEXT) })
  })

  it('offers no GitHub link before the first sync', async () => {
    readEntryFile.mockResolvedValue({ content: TEXT, synced: false })
    open(github)
    await waitFor(() => { expect(screen.getByLabelText<HTMLTextAreaElement>('File contents').value).toBe(TEXT) })
    expect(screen.queryByRole('link', { name: /Open on GitHub/ })).toBeNull()
  })

  it('offers no GitHub link outside a GitHub vault, and says so when copying fails', async () => {
    readEntryFile.mockResolvedValue({ content: TEXT, synced: true })
    writeText.mockRejectedValue(new Error('denied'))
    open({ id: 'gh', name: 'L', kind: 'local' })
    await waitFor(() => { expect(screen.getByLabelText<HTMLTextAreaElement>('File contents').value).toBe(TEXT) })
    expect(screen.queryByRole('link', { name: /Open on GitHub/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Copy/ }))
    expect(await screen.findByText(/Could not copy/)).toBeTruthy()
  })
})
