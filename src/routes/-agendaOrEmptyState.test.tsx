// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import type * as ReactRouter from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { render, screen, act } from '@testing-library/react'
import { setupStore, seedStore, makeOcc, makeRoots, TEST_VAULT } from '@/test-utils'
import { useStore, emptySyncStatus } from '@/store'
import AgendaOrEmptyState from './-agendaOrEmptyState'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...await importOriginal<typeof ReactRouter>(),
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}))
vi.mock('@/calendar/AgendaView', () => ({ default: () => <div>agenda rows</div> }))

setupStore()

/** A connected, empty vault that has finished its first sync, unless patched. */
function renderPage(state: Partial<ReturnType<typeof useStore.getState>> = {}) {
  useStore.setState({
    vaults: [{ id: TEST_VAULT, name: 'Vault', kind: 'local' }],
    syncByVault: new Map([[TEST_VAULT, { ...emptySyncStatus(), lastSyncedAt: 1 }]]),
    vaultLoading: false,
    ...state,
  })
  render(<AgendaOrEmptyState onOpen={() => {}} />)
}

describe('agenda empty state', () => {
  it('offers to add or import when a writable vault holds no entries', () => {
    renderPage()
    expect(screen.getByText('Your calendar is empty')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add your first task' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Import .ics' })).toBeInTheDocument()
  })

  it('offers neither action when there is no writable vault', () => {
    renderPage({ defaultVaultId: null })
    expect(screen.getByText('Your calendar is empty')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('offers to connect a folder when no vault is left', () => {
    renderPage({ vaults: [], defaultVaultId: null })
    expect(screen.getByText('Connect a folder to start')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Connect a folder' })).toHaveAttribute('href', '/settings/vault/new')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('keeps the agenda until a newly connected vault has synced', () => {
    renderPage({ syncByVault: new Map() })
    expect(screen.getByText('agenda rows')).toBeInTheDocument()

    act(() => { useStore.getState().setVaultSync(TEST_VAULT, { lastSyncedAt: 1 }) })
    expect(screen.getByText('Your calendar is empty')).toBeInTheDocument()
  })

  it('keeps the agenda for a vault whose entries are all filtered out', () => {
    seedStore([makeOcc()], makeRoots('note.md'))
    renderPage({ hiddenVaultIds: [TEST_VAULT] })
    expect(screen.getByText('agenda rows')).toBeInTheDocument()
  })
})
