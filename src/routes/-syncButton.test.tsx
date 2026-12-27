// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { useStore, emptySyncStatus } from '@/store'
import { setupStore } from '@/test-utils'
import { DEVICE_REF } from '@/vaultRef'
import { entryKey } from '@/fileIO'
import type { VaultRef } from '@/vaultRef'
import SyncButton from './-syncButton'

const { reconnectVault, startGitHubSignIn } = vi.hoisted(() => ({
  reconnectVault: vi.fn(),
  startGitHubSignIn: vi.fn(),
}))

vi.mock('@/storage', () => ({
  syncToBackend: vi.fn(),
  reconnectVault,
  startGitHubSignIn,
  GITHUB_APP_INSTALL_URL: 'https://github.com/apps/test-app/installations/new',
}))

// These tests render components bare, with no router mounted, so `Link` is
// stubbed as the anchor it ultimately renders — with `to`/`params` resolved
// into an href, which is exactly what the assertions care about.
vi.mock('@tanstack/react-router', async () => {
  const { linkStub } = await import('@/test-utils/router')
  return { Link: linkStub }
})

vi.mock('@/editor', () => ({
  FileSourceDialog: ({ fileKey }: { fileKey: string }) => <div role="dialog">{fileKey}</div>,
}))

setupStore()

const LOCAL_VAULT: VaultRef = { id: 'local-vault', name: 'Family', kind: 'local' }
const GITHUB_VAULT: VaultRef = {
  id: 'gh-vault', name: 'Work', kind: 'github',
  github: { owner: 'acme', repo: 'notes', branch: 'main' },
}

function openPopover() {
  fireEvent.click(screen.getByRole('button', { name: /^Sync status/ }))
}

describe('SyncButton — attention rows', () => {
  it('renders the fs-permission row and reconnects on click', () => {
    useStore.setState({
      vaults: [LOCAL_VAULT],
      syncByVault: new Map([[LOCAL_VAULT.id, {
        ...emptySyncStatus(),
        needsAttention: { kind: 'fs-permission', message: 'x' },
      }]]),
    })
    render(<SyncButton />)
    openPopover()

    fireEvent.click(screen.getByRole('button', { name: /Permission needed/ }))
    expect(reconnectVault).toHaveBeenCalledWith(LOCAL_VAULT.id)
  })

  it('renders the reauth row and starts a reconnect sign-in on click', () => {
    useStore.setState({
      vaults: [GITHUB_VAULT],
      syncByVault: new Map([[GITHUB_VAULT.id, {
        ...emptySyncStatus(),
        needsAttention: { kind: 'reauth', message: 'x' },
      }]]),
    })
    render(<SyncButton />)
    openPopover()

    fireEvent.click(screen.getByText('Signed out of GitHub — sign in again'))
    expect(startGitHubSignIn).toHaveBeenCalledWith({ reconnectVaultId: GITHUB_VAULT.id })
  })

  it('renders the access row as a link to the App install page', () => {
    useStore.setState({
      vaults: [GITHUB_VAULT],
      syncByVault: new Map([[GITHUB_VAULT.id, {
        ...emptySyncStatus(),
        needsAttention: { kind: 'access', message: 'x' },
      }]]),
    })
    render(<SyncButton />)
    openPopover()

    const link = screen.getByRole('link', { name: /Meridian no longer has access to acme\/notes/ })
    expect(link).toHaveAttribute('href', 'https://github.com/apps/test-app/installations/new')
  })

  it('renders the config row as a link to that vault\u2019s settings screen', () => {
    useStore.setState({
      vaults: [GITHUB_VAULT],
      syncByVault: new Map([[GITHUB_VAULT.id, {
        ...emptySyncStatus(),
        needsAttention: { kind: 'config', message: 'x' },
      }]]),
    })
    render(<SyncButton />)
    openPopover()

    const link = screen.getByRole('link', { name: /acme\/notes \(main\) isn.t reachable/ })
    expect(link).toHaveAttribute('href', `/settings/vault/${GITHUB_VAULT.id}`)
  })
})

describe('SyncButton — where the files are', () => {
  it('names the repo and the file count for a GitHub vault', () => {
    useStore.setState({
      vaults: [GITHUB_VAULT],
      syncByVault: new Map([[GITHUB_VAULT.id, { ...emptySyncStatus(), lastSyncedAt: Date.now() - 120_000 }]]),
    })
    render(<SyncButton />)
    openPopover()
    expect(screen.getByText('0 files in acme/notes · synced 2 minutes ago')).toBeInTheDocument()
  })

  it('says a local vault is a folder on this device', () => {
    useStore.setState({ vaults: [LOCAL_VAULT], syncByVault: new Map() })
    render(<SyncButton />)
    openPopover()
    expect(screen.getByText('0 files in a folder on this device · not synced yet')).toBeInTheDocument()
  })
})

describe('SyncButton — device vault', () => {
  it('says where the entries are and offers no sync', () => {
    useStore.setState({ vaults: [DEVICE_REF], syncByVault: new Map([[DEVICE_REF.id, emptySyncStatus()]]) })
    render(<SyncButton />)
    openPopover()
    expect(screen.getByText('Only on this device')).toBeInTheDocument()
    expect(screen.queryByText(/not synced yet/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument()
  })
})

describe('SyncButton — unreadable files', () => {
  it('says why each file is not shown, and opens it', async () => {
    useStore.setState({
      vaults: [LOCAL_VAULT],
      unreadableFiles: new Map([[entryKey(LOCAL_VAULT.id, 'broken'), {
        path: 'broken.md', problem: "there's a formatting problem on line 2", hint: 'Missing closing "quote',
      }]]),
    })
    render(<SyncButton />)
    openPopover()

    expect(screen.getByText('There\'s a formatting problem on line 2: Missing closing "quote')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'View file broken.md' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent('local-vault::broken')
  })
})

describe('SyncButton — name and badge', () => {
  const withStatus = (s: Partial<ReturnType<typeof emptySyncStatus>>) => useStore.setState({
    vaults: [LOCAL_VAULT],
    syncByVault: new Map([[LOCAL_VAULT.id, { ...emptySyncStatus(), ...s }]]),
  })
  const badge = (kind: 'error' | 'pending') => screen.queryByTestId(`sync-badge-${kind}`)

  it('is plain when all is well', () => {
    withStatus({})
    render(<SyncButton />)
    expect(screen.getByRole('button', { name: 'Sync status' })).toBeInTheDocument()
    expect(badge('error')).toBeNull()
    expect(badge('pending')).toBeNull()
  })

  it('shows a dot and the count while changes wait', () => {
    withStatus({ dirtyCount: 2 })
    render(<SyncButton />)
    expect(screen.getByRole('button', { name: 'Sync status: 2 changes waiting' })).toBeInTheDocument()
    expect(badge('pending')).not.toBeNull()
    expect(badge('error')).toBeNull()
  })

  it('shows a dot and says offline when nothing waits', () => {
    withStatus({ offline: true })
    render(<SyncButton />)
    expect(screen.getByRole('button', { name: 'Sync status: offline' })).toBeInTheDocument()
    expect(badge('pending')).not.toBeNull()
  })

  it('shows a "!" when a sync failed, and names it over waiting changes', () => {
    withStatus({ error: 'boom', dirtyCount: 3 })
    render(<SyncButton />)
    expect(screen.getByRole('button', { name: 'Sync status: 1 vault needs attention' })).toBeInTheDocument()
    expect(badge('error')).toHaveTextContent('!')
    expect(badge('pending')).toBeNull()
  })

  it('shows a "!" for an unreadable file', () => {
    useStore.setState({
      vaults: [LOCAL_VAULT],
      unreadableFiles: new Map([[entryKey(LOCAL_VAULT.id, 'broken'), { path: 'broken.md', problem: 'bad', hint: '' }]]),
    })
    render(<SyncButton />)
    expect(screen.getByRole('button', { name: "Sync status: 1 file couldn't be read" })).toBeInTheDocument()
    expect(badge('error')).not.toBeNull()
  })

  it('stays calm for a read-only vault', () => {
    withStatus({ readOnly: true })
    render(<SyncButton />)
    expect(screen.getByRole('button', { name: 'Sync status' })).toBeInTheDocument()
    expect(badge('error')).toBeNull()
    expect(badge('pending')).toBeNull()
  })
})
