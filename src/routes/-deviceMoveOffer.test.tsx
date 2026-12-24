// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { offerDeviceMove } from '@/deviceMoveOfferPort'
import { entryKey } from '@/fileIO'
import type { EntryKey } from '@/fileIO'
import type * as Actions from '@/occurrenceActions'
import { useStore } from '@/store'
import { makeOcc, seedStore, setupStore } from '@/test-utils'
import { DEVICE_REF } from '@/vaultRef'
import type { VaultRef } from '@/vaultRef'
import { DeviceMoveOffer } from './-deviceMoveOffer'
// The dialog's chunk, loaded up front as the app has by the time it asks: loading
// it inside a test can outlast findByRole's timeout on a busy machine.
import '@/settings'

const moveDeviceEntries = vi.hoisted(() => vi.fn<(to: string) => Promise<Map<string, string> | null>>())
vi.mock('@/occurrenceActions', async importOriginal => ({ ...(await importOriginal<typeof Actions>()), moveDeviceEntries }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn() }) }))

const FOLDER: VaultRef = { id: 'family', name: 'Family', kind: 'local' }
const REPO: VaultRef = { id: 'repo', name: 'Shared', kind: 'github', github: { owner: 'octo', repo: 'notes', branch: 'main' } }
const FEED: VaultRef = { id: 'feed', name: 'Feed', kind: 'ical', ical: { url: 'https://x.test' } }

setupStore()

function onDevice(...slugs: string[]) {
  const keys = slugs.map(s => entryKey(DEVICE_REF.id, s))
  seedStore(
    keys.map((key, i) => makeOcc({ id: `o${i}`, entryKey: key })),
    new Map(keys.map((key, i): [EntryKey, never] => [key, { title: slugs[i], tags: [], items: [], vaultId: DEVICE_REF.id, fileSlug: slugs[i] } as never])),
  )
  useStore.setState({ vaults: [DEVICE_REF, FOLDER, REPO, FEED] })
}

/** Offer a move and record when it is answered. */
function offer(vaultId: string) {
  render(<DeviceMoveOffer />)
  const answered = vi.fn()
  void offerDeviceMove(vaultId).then(answered)
  return answered
}

beforeEach(() => { vi.clearAllMocks() })

describe('the offer to move device entries', () => {
  it('moves them, and is answered only once that is done', async () => {
    onDevice('a', 'b')
    let finish = (_: Map<string, string>) => {}
    moveDeviceEntries.mockReturnValue(new Promise(r => { finish = r }))
    const answered = offer(FOLDER.id)
    expect(await screen.findByRole('heading', { name: 'Move your 2 entries to Family?' })).toBeInTheDocument()
    expect(screen.queryByText(/Everyone with access/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    expect(moveDeviceEntries).toHaveBeenCalledWith(FOLDER.id)
    expect(screen.getByRole('button', { name: 'Keep on this device' })).toBeDisabled()
    expect(answered).not.toHaveBeenCalled()

    finish(new Map([['a', 'x'], ['b', 'y']]))
    await waitFor(() => { expect(answered).toHaveBeenCalled() })
    expect(toast.success).toHaveBeenCalledWith('Moved 2 entries to Family.')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('names who will see a single entry in a repository, and keeps it on request', async () => {
    onDevice('a')
    const answered = offer(REPO.id)
    expect(await screen.findByRole('heading', { name: 'Move your entry to Shared?' })).toBeInTheDocument()
    expect(screen.getByText(/Everyone with access to octo\/notes will see it\./)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Keep on this device' }))
    await waitFor(() => { expect(answered).toHaveBeenCalled() })
    expect(moveDeviceEntries).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('asks nothing for a subscription, or with nothing on the device', async () => {
    onDevice('a')
    const feed = offer(FEED.id)
    await waitFor(() => { expect(feed).toHaveBeenCalled() })
    onDevice()
    const empty = vi.fn()
    void offerDeviceMove(FOLDER.id).then(empty)
    await waitFor(() => { expect(empty).toHaveBeenCalled() })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})
