// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import type * as ReactRouter from '@tanstack/react-router'
import { useStore, emptySyncStatus } from '@/store'
import { setupStore, installFakePersistence, seedStore, makeOcc, makeRoots, testKey, TEST_VAULT } from '@/test-utils'
import { entryKey } from '@/fileIO'
import type { Roots } from '@/types'
import { DEVICE_REF } from '@/vaultRef'
import type { VaultRef } from '@/vaultRef'
import { setVaultColor, setVaultRetentionDays, setVaultDeleteAfterDays, removeVault } from '@/storage'
import type * as Storage from '@/storage'
import { fmtShort } from '@/format'
import { VaultSettings } from './VaultSettings'

// Only the vault setters are faked — everything else
// (exportVaultIcs et al.) stays real, since the export test below exercises
// it for real. Faking just these sidesteps a real Dexie/IndexedDB write,
// which jsdom has no backing store for.
vi.mock('@/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof Storage>()),
  setVaultColor: vi.fn(),
  setVaultRetentionDays: vi.fn(),
  setVaultDeleteAfterDays: vi.fn(),
  // Faked for the move-in tests below, which assert the subscription is
  // removed — the real one reaches Dexie and the vault registry.
  removeVault: vi.fn(),
}))

// The archived list's rows are real `Link`s (see keyRoute), which need a
// live router context `Link` itself can't get from a plain RTL render —
// jsdom throws deep inside useLinkProps without one. Stubbed to a plain
// anchor that resolves `to`/`params` the same way the real `Link` would, so
// the archived tests below can assert on where the link really points, not
// just that something renders.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const [actual, { linkStub }] = await Promise.all([importOriginal<typeof ReactRouter>(), import('@/test-utils/router')])
  const { useState, useSyncExternalStore } = await import('react')
  // The disclosure's state is a search param: a one-value stand-in for the URL.
  let search: { showArchived?: boolean } = {}
  const listeners = new Set<() => void>()
  const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
  return {
    ...actual,
    Link: linkStub,
    useSearch: () => {
      // Each mounted screen starts from a clean URL.
      useState(() => { search = {} })
      return useSyncExternalStore(subscribe, () => search)
    },
    useNavigate: () => (to: { search: typeof search }) => {
      search = to.search
      listeners.forEach(l => { l() })
    },
  }
})

setupStore()

const GITHUB_VAULT: VaultRef = {
  id: 'gh-vault', name: 'Work', kind: 'github',
  github: { owner: 'acme', repo: 'notes', branch: 'main' },
}

describe('VaultSettings — export', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('downloads the vault as a sanitized-filename .ics via an object URL', async () => {
    // jsdom has no real Blob-URL machinery; stub just enough to observe the download.
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:mock')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    render(<VaultSettings vault={{ ...GITHUB_VAULT, name: 'Work/Life: 2026' }} />)
    fireEvent.click(screen.getByRole('button', { name: /Export \.ics/ }))

    expect(createObjectURL).toHaveBeenCalledTimes(1)
    const [blob] = createObjectURL.mock.calls[0]!
    expect(blob.type).toBe('text/calendar;charset=utf-8')
    expect(await blob.text()).toContain('BEGIN:VCALENDAR')
    expect(click).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock')

    const [a] = click.mock.instances as [HTMLAnchorElement]
    expect(a.download).toBe('Work-Life- 2026.ics')
  })
})

describe('VaultSettings — device vault', () => {
  it('offers import and export, and nothing that needs a folder', () => {
    render(<VaultSettings vault={DEVICE_REF} />)
    expect(screen.getByRole('button', { name: 'Import .ics' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export .ics' })).toBeInTheDocument()
    expect(screen.getByText(/Clearing this browser's data deletes these entries/)).toBeInTheDocument()
    for (const label of ['Name', 'Color', 'Last synced', 'Auto-archive', /^Remove/, /New entries|New entry/]) {
      expect(screen.queryByText(label)).not.toBeInTheDocument()
    }
  })
})

describe('VaultSettings — moving device entries to a folder', () => {
  const FOLDERS: VaultRef[] = [{ id: 'work', name: 'Work', kind: 'local' }, { id: 'home', name: 'Home', kind: 'local' }]
  const key = entryKey(DEVICE_REF.id, 'a')
  const seed = (vaults: VaultRef[]) => {
    seedStore([makeOcc({ entryKey: key })], new Map([[key, { title: 'A', tags: [], items: [], vaultId: DEVICE_REF.id, fileSlug: 'a' }]]))
    useStore.setState({ vaults: [DEVICE_REF, ...vaults], defaultVaultId: vaults[1]?.id ?? DEVICE_REF.id })
  }

  it('offers the default folder first, and another through the chip', () => {
    seed(FOLDERS)
    render(<VaultSettings vault={DEVICE_REF} />)
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    expect(screen.getByRole('heading', { name: 'Move your entry to Home?' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: /^Folder: Home/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Keep on this device' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('is not there without a folder, or without entries', () => {
    seed([])
    const { unmount } = render(<VaultSettings vault={DEVICE_REF} />)
    expect(screen.queryByText('Move to a folder')).not.toBeInTheDocument()
    unmount()
    seed(FOLDERS)
    useStore.getState().setData(new Map())
    render(<VaultSettings vault={DEVICE_REF} />)
    expect(screen.queryByText('Move to a folder')).not.toBeInTheDocument()
  })
})

describe('VaultSettings — color', () => {
  afterEach(() => { vi.mocked(setVaultColor).mockClear() })

  it('marks "No color" pressed when the vault has none set', () => {
    render(<VaultSettings vault={GITHUB_VAULT} />)
    expect(screen.getByRole('button', { name: 'No color' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('marks the matching swatch pressed when the vault has a color set', () => {
    render(<VaultSettings vault={{ ...GITHUB_VAULT, color: 'blue' }} />)
    expect(screen.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'No color' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('sets the color when a swatch is clicked', () => {
    render(<VaultSettings vault={GITHUB_VAULT} />)
    fireEvent.click(screen.getByRole('button', { name: 'Red' }))
    expect(setVaultColor).toHaveBeenCalledWith(GITHUB_VAULT.id, 'red')
  })

  it('clears the color when "No color" is clicked', () => {
    render(<VaultSettings vault={{ ...GITHUB_VAULT, color: 'red' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'No color' }))
    expect(setVaultColor).toHaveBeenCalledWith(GITHUB_VAULT.id, null)
  })

  it('hides the color picker for the Tutorial vault', () => {
    render(<VaultSettings vault={{ id: 'example', name: 'Tutorial', kind: 'example' }} />)
    expect(screen.queryByRole('button', { name: 'No color' })).not.toBeInTheDocument()
  })
})

describe('VaultSettings — auto-archive', () => {
  afterEach(() => { vi.mocked(setVaultRetentionDays).mockClear() })

  it('shows the current retentionDays value', () => {
    render(<VaultSettings vault={{ ...GITHUB_VAULT, retentionDays: 30 }} />)
    expect(screen.getByLabelText('Auto-archive')).toHaveValue(30)
  })

  it('is blank when retentionDays is unset', () => {
    render(<VaultSettings vault={GITHUB_VAULT} />)
    expect(screen.getByLabelText('Auto-archive')).toHaveValue(null)
  })

  it('sets retentionDays on blur after a valid value is typed', () => {
    render(<VaultSettings vault={GITHUB_VAULT} />)
    const input = screen.getByLabelText('Auto-archive')
    fireEvent.change(input, { target: { value: '14' } })
    fireEvent.blur(input)
    expect(setVaultRetentionDays).toHaveBeenCalledWith(GITHUB_VAULT.id, 14)
  })

  it('clears retentionDays on blur when the field is emptied', () => {
    render(<VaultSettings vault={{ ...GITHUB_VAULT, retentionDays: 30 }} />)
    const input = screen.getByLabelText('Auto-archive')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)
    expect(setVaultRetentionDays).toHaveBeenCalledWith(GITHUB_VAULT.id, null)
  })

  it('treats a non-positive value as clearing it, not as zero', () => {
    render(<VaultSettings vault={{ ...GITHUB_VAULT, retentionDays: 30 }} />)
    const input = screen.getByLabelText('Auto-archive')
    fireEvent.change(input, { target: { value: '0' } })
    fireEvent.blur(input)
    expect(setVaultRetentionDays).toHaveBeenCalledWith(GITHUB_VAULT.id, null)
  })

  it('does not call the action when the value is unchanged', () => {
    render(<VaultSettings vault={{ ...GITHUB_VAULT, retentionDays: 30 }} />)
    const input = screen.getByLabelText('Auto-archive')
    fireEvent.blur(input)
    expect(setVaultRetentionDays).not.toHaveBeenCalled()
  })

  it('sets and clears the auto-delete days separately', () => {
    render(<VaultSettings vault={{ ...GITHUB_VAULT, retentionDays: 30 }} />)
    const input = screen.getByLabelText('Delete archived entries after')
    expect(input).toHaveValue(null)
    fireEvent.change(input, { target: { value: '14' } })
    fireEvent.blur(input)
    expect(setVaultDeleteAfterDays).toHaveBeenCalledWith(GITHUB_VAULT.id, 14)
    expect(setVaultRetentionDays).not.toHaveBeenCalled()
  })

  it('caps the days, so the date they give still exists', () => {
    render(<VaultSettings vault={GITHUB_VAULT} />)
    const input = screen.getByLabelText('Delete archived entries after')
    fireEvent.change(input, { target: { value: '999999999' } })
    fireEvent.blur(input)
    expect(input).toHaveValue(36_500)
  })

  it('says deletion is permanent in a local folder', () => {
    render(<VaultSettings vault={{ id: 'l', name: 'Notes', kind: 'local' }} />)
    expect(screen.getByText(/this is permanent/)).toBeInTheDocument()
  })

  it('hides the row for the Tutorial vault (not writable)', () => {
    render(<VaultSettings vault={{ id: 'example', name: 'Tutorial', kind: 'example' }} />)
    expect(screen.queryByLabelText('Auto-archive')).not.toBeInTheDocument()
  })

  it('hides the row for an iCal subscription (not writable)', () => {
    render(<VaultSettings vault={{ id: 'cal', name: 'Calendar', kind: 'ical', ical: { url: 'https://example.com/feed.ics' } }} />)
    expect(screen.queryByLabelText('Auto-archive')).not.toBeInTheDocument()
  })
})

describe('VaultSettings — invite', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  it('links to the GitHub collaborator-access page for the vault\'s repo', () => {
    render(<VaultSettings vault={GITHUB_VAULT} />)

    const link = screen.getByRole('link', { name: /Add collaborator on GitHub/ })
    expect(link).toHaveAttribute('href', 'https://github.com/acme/notes/settings/access')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noreferrer')
  })

  it('copies an invite message naming the repo, with no install step, and confirms it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const writeText = vi.fn((_text: string) => Promise.resolve())
    vi.stubGlobal('navigator', { clipboard: { writeText } })

    render(<VaultSettings vault={GITHUB_VAULT} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Copy invite message/ })); await Promise.resolve() })

    expect(writeText).toHaveBeenCalledTimes(1)
    const [message] = writeText.mock.calls[0]!
    expect(message).toContain('acme/notes')
    expect(message).toContain(`${window.location.origin}${import.meta.env.BASE_URL}join/acme/notes`)
    // No GitHub App install step — a collaborator's sign-in is their whole setup.
    expect(message).not.toMatch(/install/i)
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()

    act(() => { vi.advanceTimersByTime(2000) })
    expect(screen.getByRole('button', { name: /Copy invite message/ })).toBeInTheDocument()
  })

  it('hides the row for a non-GitHub vault', () => {
    render(<VaultSettings vault={{ id: 'local', name: 'Notes', kind: 'local' }} />)
    expect(screen.queryByRole('button', { name: /Copy invite message/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Add collaborator on GitHub/ })).not.toBeInTheDocument()
  })
})

describe('VaultSettings — GitHub attention rows', () => {
  it('renders a reauth row that offers to sign in again', () => {
    useStore.setState({
      syncByVault: new Map([[GITHUB_VAULT.id, {
        ...emptySyncStatus(),
        needsAttention: { kind: 'reauth', message: 'x' },
      }]]),
    })
    render(<VaultSettings vault={GITHUB_VAULT} />)

    expect(screen.getByRole('button', { name: /Signed out of GitHub — sign in again/ })).toBeInTheDocument()
  })

  it('mirrors the access row as a link to the App install page', () => {
    useStore.setState({
      syncByVault: new Map([[GITHUB_VAULT.id, {
        ...emptySyncStatus(),
        needsAttention: { kind: 'access', message: 'x' },
      }]]),
    })
    render(<VaultSettings vault={GITHUB_VAULT} />)

    const link = screen.getByRole('link', { name: /Meridian no longer has access to acme\/notes/ })
    expect(link).toHaveAttribute('href', expect.stringContaining('github.com/apps/'))
  })

  it('mirrors the config row as plain informational text', () => {
    useStore.setState({
      syncByVault: new Map([[GITHUB_VAULT.id, {
        ...emptySyncStatus(),
        needsAttention: { kind: 'config', message: 'x' },
      }]]),
    })
    render(<VaultSettings vault={GITHUB_VAULT} />)

    expect(screen.getByText(/acme\/notes \(main\) isn.t reachable/)).toBeInTheDocument()
  })

  it('shows neither row once needsAttention clears', () => {
    useStore.setState({
      syncByVault: new Map([[GITHUB_VAULT.id, emptySyncStatus()]]),
    })
    render(<VaultSettings vault={GITHUB_VAULT} />)

    expect(screen.queryByText(/no longer has access/)).not.toBeInTheDocument()
    expect(screen.queryByText(/isn.t reachable/)).not.toBeInTheDocument()
  })
})

describe('VaultSettings — confirming auto-delete', () => {
  const LOCAL_VAULT: VaultRef = { id: TEST_VAULT, name: 'Notes', kind: 'local' }
  afterEach(() => { vi.mocked(setVaultDeleteAfterDays).mockClear() })

  /** `due` entries archived long ago, plus a kept one that never counts. */
  function seed(due: number) {
    const slugs = [...Array.from({ length: due }, (_, i) => `old-${i + 1}`), 'kept']
    const occs = slugs.map(slug => makeOcc({ entryKey: testKey(slug), metadata: { vaultId: TEST_VAULT, fileSlug: slug } }))
    seedStore(occs, new Map(slugs.map(slug => [testKey(slug), {
      title: slug, tags: [], items: [], vaultId: TEST_VAULT, fileSlug: slug, archived: true, archivedAt: '2000-01-01',
      ...(slug === 'kept' && { retention: 'keep' as const }),
    }])))
  }

  function enter(value: string, vault: VaultRef = LOCAL_VAULT) {
    render(<VaultSettings vault={vault} />)
    const input = screen.getByLabelText('Delete archived entries after')
    fireEvent.change(input, { target: { value } })
    fireEvent.blur(input)
    return input
  }

  it('asks before saving a value that makes entries due, and saves on confirm', () => {
    seed(2)
    enter('3')
    const dialog = screen.getByRole('alertdialog', { name: 'Delete 2 archived entries?' })
    expect(dialog).toHaveAccessibleDescription(/old-1.*old-2.*This can’t be undone/)
    expect(dialog).not.toHaveTextContent('kept')
    expect(setVaultDeleteAfterDays).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Delete after 3 days' }))
    expect(setVaultDeleteAfterDays).toHaveBeenCalledExactlyOnceWith(TEST_VAULT, 3)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Delete archived entries after')).toHaveValue(3)
  })

  it.each([
    ['Cancel', () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })) }],
    ['Escape', () => { fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' }) }],
  ])('saves nothing and restores the field on %s', (_, dismiss) => {
    seed(1)
    const input = enter('3', { ...LOCAL_VAULT, deleteAfterDays: 36_500 })
    dismiss()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(input).toHaveValue(36_500)
    expect(setVaultDeleteAfterDays).not.toHaveBeenCalled()
  })

  it('names five entries and counts the rest', () => {
    seed(8)
    enter('3', { ...GITHUB_VAULT, id: TEST_VAULT })
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/and 3 more.*history still has them/)
  })

  it('saves without asking when only a kept entry is old enough', () => {
    seed(0)
    enter('3')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(setVaultDeleteAfterDays).toHaveBeenCalledExactlyOnceWith(TEST_VAULT, 3)
  })
})

// plans/archived-entries.md PR 3 — the vault's own escape hatch for an
// archived entry nothing links to.
describe('VaultSettings — archived', () => {
  installFakePersistence()

  // TEST_VAULT, not GITHUB_VAULT above: makeOcc/testKey/makeRoots default to
  // it, and the row only lists entries whose root.vaultId matches vault.id.
  const LOCAL_VAULT: VaultRef = { id: TEST_VAULT, name: 'Notes', kind: 'local' }

  function seedArchived(slug: string, title: string) {
    const occ = makeOcc({ entryKey: testKey(slug), metadata: { vaultId: TEST_VAULT, fileSlug: slug, title } })
    seedStore([occ], makeRoots(slug, { title, archived: true }))
  }

  // seedStore replaces the whole store on each call, so seeding several
  // entries at once (for the collapse-threshold tests below) needs its own
  // helper rather than calling seedArchived in a loop.
  function seedArchivedMany(entries: Array<{ slug: string; title: string }>) {
    const occs = entries.map(({ slug, title }) =>
      makeOcc({ entryKey: testKey(slug), metadata: { vaultId: TEST_VAULT, fileSlug: slug, title } }))
    const roots: Roots = new Map(entries.map(({ slug, title }) =>
      [testKey(slug), { title, tags: [], items: [], vaultId: TEST_VAULT, fileSlug: slug, archived: true }]))
    seedStore(occs, roots)
  }

  it('shows a friendly empty state when nothing is archived', () => {
    render(<VaultSettings vault={LOCAL_VAULT} />)
    expect(screen.getByText(/show up here/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /unarchive/i })).not.toBeInTheDocument()
  })

  it('lists archived entries as links to the entry, with a count', () => {
    seedArchived('old-task', 'Old Task')

    render(<VaultSettings vault={LOCAL_VAULT} />)

    expect(screen.getByRole('link', { name: 'Old Task' })).toHaveAttribute('href', `/entry/${TEST_VAULT}/old-task`)
    expect(screen.getByText(/1 entry is hidden/i)).toBeInTheDocument()
  })

  it('shows each row\'s deletion date, or Kept', () => {
    const root = { title: 'A', tags: [], items: [], vaultId: TEST_VAULT, archived: true, archivedAt: '2099-01-27' }
    seedStore(['a', 'b'].map(slug => makeOcc({ entryKey: testKey(slug), metadata: { vaultId: TEST_VAULT, fileSlug: slug } })), new Map([
      [testKey('a'), { ...root, fileSlug: 'a' }],
      [testKey('b'), { ...root, fileSlug: 'b', retention: 'keep' }],
    ]))
    render(<VaultSettings vault={{ ...LOCAL_VAULT, deleteAfterDays: 30 }} />)
    expect(screen.getByText(`Deletes on ${fmtShort(new Date(2099, 1, 26))}`)).toBeInTheDocument()
    expect(screen.getByText('Kept')).toBeInTheDocument()
  })

  it('unarchiving clears the flag in the store', () => {
    seedArchived('old-task', 'Old Task')

    render(<VaultSettings vault={LOCAL_VAULT} />)
    fireEvent.click(screen.getByRole('button', { name: /unarchive/i }))

    expect(useStore.getState().roots.get(testKey('old-task'))?.archived).toBeUndefined()
  })

  it('deletes an archived entry from its row', () => {
    seedArchived('old-task', 'Old Task')
    render(<VaultSettings vault={LOCAL_VAULT} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete Old Task' }))
    expect(useStore.getState().roots.has(testKey('old-task'))).toBe(false)
  })

  // A vault only ever sees its own archived entries — plans/archived-entries.md
  // PR 3 is explicit that the list is per vault, not global.
  it('never lists another vault\'s archived entry', () => {
    const otherKey = entryKey('other-vault', 'stray')
    const otherOcc = makeOcc({ entryKey: otherKey, metadata: { vaultId: 'other-vault', fileSlug: 'stray', title: 'Stray' } })
    seedStore([otherOcc], new Map([[otherKey, { title: 'Stray', tags: [], items: [], vaultId: 'other-vault', fileSlug: 'stray', archived: true }]]))

    render(<VaultSettings vault={LOCAL_VAULT} />)

    expect(screen.queryByText('Stray')).not.toBeInTheDocument()
  })

  it('shows the list directly, with no disclosure, at the collapse threshold', () => {
    seedArchivedMany([1, 2, 3, 4, 5].map(n => ({ slug: `task-${n}`, title: `Task ${n}` })))

    render(<VaultSettings vault={LOCAL_VAULT} />)

    expect(screen.queryByRole('button', { name: /show.*archived/i })).not.toBeInTheDocument()
    expect(screen.getAllByRole('link')).toHaveLength(5)
  })

  it('hides the list behind a disclosure once it passes the threshold, and reveals it on click', () => {
    seedArchivedMany([1, 2, 3, 4, 5, 6].map(n => ({ slug: `task-${n}`, title: `Task ${n}` })))

    render(<VaultSettings vault={LOCAL_VAULT} />)

    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    const trigger = screen.getByRole('button', { name: 'Show 6 archived entries' })

    fireEvent.click(trigger)

    expect(screen.getAllByRole('link')).toHaveLength(6)
    expect(screen.getByRole('button', { name: 'Hide archived entries' })).toBeInTheDocument()
  })
})

// #1097 — bringing an existing calendar in as editable entries. The dialog is
// not a nag: an `.ics` says nothing about its size from the outside, and a
// re-import overwrites entries an earlier one made.
describe('VaultSettings — import', () => {
  const persistence = installFakePersistence()

  const LOCAL_VAULT: VaultRef = { id: TEST_VAULT, name: 'Notes', kind: 'local' }

  const ICS = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:lunch@example', 'DTSTART:20260817T090000', 'SUMMARY:Lunch with Sam', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:standup@example', 'DTSTART:20260818T090000', 'SUMMARY:Team Standup', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')

  /** Pick a file in the hidden input the Import button clicks. */
  async function pick(container: HTMLElement, text: string) {
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File([text], 'calendar.ics', { type: 'text/calendar' })] } })
      // `File.text()` is a promise, so the handler's state updates land a
      // microtask later — inside this act(), not after it.
      await Promise.resolve()
    })
  }

  it('is offered on a writable vault and withheld from a subscription', () => {
    const { rerender } = render(<VaultSettings vault={LOCAL_VAULT} />)
    expect(screen.getByRole('button', { name: /Import \.ics/ })).toBeInTheDocument()

    rerender(<VaultSettings vault={{ id: 'feed', name: 'Holidays', kind: 'ical', ical: { url: 'https://x/y.ics' } }} />)
    expect(screen.queryByRole('button', { name: /Import \.ics/ })).not.toBeInTheDocument()
  })

  it('counts the events before writing anything, and writes them on confirm', async () => {
    const { container } = render(<VaultSettings vault={LOCAL_VAULT} />)

    await pick(container, ICS)

    expect(screen.getByText('Import 2 events into “Notes”?')).toBeInTheDocument()
    // Nothing is durable until the user agrees — the dialog is a decision point,
    // not a receipt.
    expect(persistence.writes).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Import' }))

    expect(persistence.writes).toEqual([testKey('lunch-with-sam'), testKey('team-standup')])
    expect(persistence.contentByKey.get(testKey('lunch-with-sam'))).toContain('title: Lunch with Sam')
  })

  it('leaves the vault alone on cancel', async () => {
    const { container } = render(<VaultSettings vault={LOCAL_VAULT} />)

    await pick(container, ICS)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(persistence.writes).toEqual([])
    expect(useStore.getState().entries.size).toBe(0)
  })

  it('says a re-import replaces what the first one created, rather than silently doing it', async () => {
    const { container } = render(<VaultSettings vault={LOCAL_VAULT} />)
    await pick(container, ICS)
    fireEvent.click(screen.getByRole('button', { name: 'Import' }))

    await pick(container, ICS)

    expect(screen.getByText(/2 entries imported from this calendar before will be replaced/)).toBeInTheDocument()
  })

  it('explains a file that is not a calendar, and offers no way to import it', async () => {
    const { container } = render(<VaultSettings vault={LOCAL_VAULT} />)

    await pick(container, '<html>Please sign in</html>')

    expect(screen.getByText('Not a calendar')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument()
  })
})

// The conversion half of #1097: a subscription is a view, and this is how it
// stops being one. The events are already in the store as the feed vault's
// layer, so this exercises the same planner the file import uses.
describe('VaultSettings — moving a subscription in', () => {
  const persistence = installFakePersistence()

  const FEED: VaultRef = { id: 'feed', name: 'Holidays', kind: 'ical', ical: { url: 'https://x/y.ics' } }
  const TARGET: VaultRef = { id: TEST_VAULT, name: 'Notes', kind: 'local' }

  /** Register both vaults and give the feed one event, as a mounted feed has. */
  function seedFeed() {
    useStore.setState({ vaults: [FEED, TARGET] })
    const occ = makeOcc({
      id: 'feed-1', entryKey: entryKey('feed', 'ical-abc'), date: '2026-08-17',
      metadata: { vaultId: 'feed', fileSlug: 'ical-abc', title: 'Boxing Day', extra: { uid: 'xmas@example' } },
    })
    const roots: Roots = new Map([[entryKey('feed', 'ical-abc'), {
      title: 'Boxing Day', tags: [], items: [], vaultId: 'feed', fileSlug: 'ical-abc',
      extra: { uid: 'xmas@example' },
    }]])
    useStore.getState().setVaultLayer('feed', new Map([[entryKey('feed', 'ical-abc'), {
      key: entryKey('feed', 'ical-abc'), root: roots.get(entryKey('feed', 'ical-abc'))!, items: [occ] as [typeof occ],
    }]]))
  }

  it('is offered on a subscription and withheld from a writable vault', () => {
    seedFeed()
    const { rerender } = render(<VaultSettings vault={FEED} />)
    expect(screen.getByRole('button', { name: /Move in/ })).toBeInTheDocument()

    rerender(<VaultSettings vault={TARGET} />)
    expect(screen.queryByRole('button', { name: /Move in/ })).not.toBeInTheDocument()
  })

  it('names the count and the target, and writes into the target vault on confirm', () => {
    seedFeed()
    render(<VaultSettings vault={FEED} />)

    fireEvent.click(screen.getByRole('button', { name: /Move in/ }))
    expect(screen.getByText(/^1 event becomes an ordinary entry you can edit/)).toBeInTheDocument()
    expect(persistence.writes).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Move in' }))

    // Written into the *target*, under a readable name — not left on the
    // feed's own `ical-<hash>` slug.
    expect(persistence.writes).toEqual([testKey('boxing-day')])
    expect(persistence.contentByKey.get(testKey('boxing-day'))).toContain('uid: xmas@example')
  })

  it('removes the subscription by default, and leaves it when unticked', () => {
    // The remove-vault tests earlier in this file call the same mock.
    vi.mocked(removeVault).mockClear()
    seedFeed()
    const { unmount } = render(<VaultSettings vault={FEED} />)
    fireEvent.click(screen.getByRole('button', { name: /Move in/ }))
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Move in' }))

    expect(vi.mocked(removeVault)).not.toHaveBeenCalled()
    unmount()

    seedFeed()
    render(<VaultSettings vault={FEED} />)
    fireEvent.click(screen.getByRole('button', { name: /Move in/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Move in' }))

    // Default on: leaving both would show every event twice in the agenda.
    expect(vi.mocked(removeVault)).toHaveBeenCalledWith('feed')
  })

  it('explains itself and offers no target when nothing can be written to', () => {
    useStore.setState({ vaults: [FEED] })
    render(<VaultSettings vault={FEED} />)

    expect(screen.getByRole('button', { name: /Move in/ })).toBeDisabled()
    expect(screen.getByText(/You need a folder Meridian can write to first/)).toBeInTheDocument()
  })
})
