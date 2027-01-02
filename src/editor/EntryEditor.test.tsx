// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import type * as ReactRouter from '@tanstack/react-router'
import { useStore } from '@/store'
import { setupStore, seedStore, installFakePersistence, makeOcc, makeSeries, makeRoots, testKey, TEST_VAULT } from '@/test-utils'
import type { EditScope, FileMetadata, Occurrence, Roots } from '@/types'
import { useEntryEditor } from './useEntryEditor'
import { DEVICE_REF } from '@/vaultRef'
import EntryEditor from './EntryEditor'
import { fmtShort } from '@/format'

const { navigateMock, backMock } = vi.hoisted(() => ({ navigateMock: vi.fn(), backMock: vi.fn() }))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const [actual, { navigateStub, linkStub }] = await Promise.all([importOriginal<typeof ReactRouter>(), import('@/test-utils/router')])
  return { ...actual, ...navigateStub({ navigate: navigateMock, back: backMock }), Link: linkStub }
})

// CodeMirror can't mount in jsdom — stand in a plain textarea wired to the same
// body/onChange contract EntryBody exposes to EntryEditor.
vi.mock('./EntryBody', () => ({
  default: ({ body, onChange }: { body: string; onChange?: (b: string) => void }) => (
    <textarea aria-label="body" defaultValue={body} onChange={(e) => onChange?.(e.target.value)} />
  ),
}))

setupStore()
const persistence = installFakePersistence()

// jsdom lays nothing out, so every rect is zeros — see ListedOnRow.test.tsx for why
// that reads as "scrolled out of view" and hides the floating picker entirely.
Element.prototype.getBoundingClientRect = () =>
  ({ x: 0, y: 100, top: 100, left: 0, right: 200, bottom: 130, width: 200, height: 30, toJSON: () => ({}) })

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

function Harness({ occ }: { occ: Occurrence }) {
  const hooks = useEntryEditor(occ)
  return <EntryEditor hooks={hooks} items={[occ]} roots={makeRoots(occ.entryKey)} />
}

describe('EntryEditor', () => {
  it('autosaves a body edit after the debounce and persists a checkbox toggle immediately', () => {
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', done: false } })
    seedStore([occ], makeRoots('note.md'))
    render(<Harness occ={occ} />)

    fireEvent.change(screen.getByLabelText('body'), { target: { value: 'new body text' } })
    expect(persistence.writes).toEqual([]) // debounced, not yet committed

    act(() => { vi.advanceTimersByTime(1500) })

    expect(persistence.writes).toEqual([testKey('note.md')])
    expect(useStore.getState().roots.get(testKey('note.md'))?.body).toBe('new body text')

    fireEvent.click(screen.getByRole('checkbox'))

    expect(persistence.writes).toEqual([testKey('note.md'), testKey('note.md')])
    const saved = useStore.getState().items.find(i => i.id === 'occ-1') as { metadata: { done?: boolean } } | undefined
    expect(saved?.metadata.done).toBe(true)
  })
})

it('says a cleared title holds up saving, tied to the field', () => {
  const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md') })
  seedStore([occ], makeRoots('note.md', { title: 'Lunch' }))
  render(<Harness occ={occ} />)
  const title = screen.getByPlaceholderText('Title')
  expect(title).not.toHaveAccessibleDescription()

  fireEvent.change(title, { target: { value: '' } })
  expect(title).toHaveAccessibleDescription('Add a title to save changes')

  fireEvent.change(title, { target: { value: 'Dinner' } })
  expect(title).not.toHaveAccessibleDescription()
})

// Reproduces the reported bug: adding a brand-new, never-saved entry straight to
// a list showed that list's chip twice. `handleAddLink` writes the link directly
// (since Save/Back flush nothing when no autosave is pending — see
// useEntryEditor.test.tsx's "listed on" suite) *and* leaves the pick sitting in
// `pendingLinks.pendingKeys`; once the store's `backlinks` index catches up with
// that same write, the list showed up from both sources at once.
describe('EntryEditor — listed on', () => {
  function NewEntryHarness() {
    const hooks = useEntryEditor(null, 'all', 'Buy milk')
    return <EntryEditor hooks={hooks} items={[]} roots={useStore.getState().roots} />
  }

  it('takes a list before the title, and writes it on the first save', () => {
    seedStore([], makeRoots('groceries', { title: 'Groceries' }))
    function UntitledHarness() {
      const hooks = useEntryEditor(null, 'all')
      return <EntryEditor hooks={hooks} items={[]} roots={useStore(s => s.roots)} />
    }
    render(<UntitledHarness />)

    fireEvent.click(screen.getByRole('button', { name: /add to list/i }))
    fireEvent.change(screen.getByPlaceholderText('Find or create a list…'), { target: { value: 'Groceries' } })
    fireEvent.click(screen.getByText('Groceries').closest('[cmdk-item]')!)
    expect(useStore.getState().roots.get(testKey('groceries'))?.items).toEqual([])

    fireEvent.change(screen.getByPlaceholderText('Title'), { target: { value: 'Buy milk' } })
    act(() => { vi.advanceTimersByTime(1500) })

    expect(useStore.getState().roots.get(testKey('groceries'))?.items).toEqual(['[[buy-milk]]'])
  })

  it('does not duplicate the chip for a list a brand-new entry was added to', () => {
    seedStore([], makeRoots('groceries', { title: 'Groceries' }))
    render(<NewEntryHarness />)

    fireEvent.click(screen.getByRole('button', { name: /add to list/i }))
    fireEvent.change(screen.getByPlaceholderText('Find or create a list…'), { target: { value: 'Groceries' } })
    fireEvent.click(screen.getByText('Groceries').closest('[cmdk-item]')!)

    expect(useStore.getState().roots.get(testKey('groceries'))?.items).toEqual(['[[buy-milk]]'])
    expect(screen.getAllByText('Groceries')).toHaveLength(1)
  })
})

// plans/archived-entries.md PR 2. A local harness rather than `Harness` above:
// this one's `roots` prop is keyed correctly on the occurrence's own entryKey
// (Harness's `makeRoots(occ.entryKey)` re-wraps an already-vault-qualified key
// as if it were a bare slug, so `roots.get(effectiveKey)` on it never resolves
// — harmless for the one test that uses it today, since that test never reads
// per-entry root fields off the `roots` prop, but wrong for this one, which is
// exactly that lookup.
describe('EntryEditor — archived banner', () => {
  function ArchiveHarness({ occ, roots }: { occ: Occurrence; roots: Roots }) {
    const hooks = useEntryEditor(occ)
    return <EntryEditor hooks={hooks} items={[occ]} roots={roots} />
  }

  function archivedRoots(occ: Occurrence, title: string, archived: boolean): Roots {
    const { vaultId, fileSlug } = occ.metadata
    return new Map([[occ.entryKey, { title, tags: [], items: [], vaultId, fileSlug, ...(archived ? { archived: true } : {}) }]])
  }

  it('shows the archived banner with an Unarchive action', () => {
    const occ = makeOcc({ id: 'occ-arch', entryKey: testKey('old-task.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'old-task.md', title: 'Old Task' } })
    seedStore([occ], makeRoots('old-task.md', { archived: true }))

    render(<ArchiveHarness occ={occ} roots={archivedRoots(occ, 'Old Task', true)} />)

    expect(screen.getByText(/archived/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Unarchive' })).toBeInTheDocument()
  })

  it('links the banner to the entry’s own vault settings', () => {
    const occ = makeOcc({ id: 'occ-link', entryKey: testKey('old-task.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'old-task.md', title: 'Old Task' } })
    seedStore([occ], makeRoots('old-task.md', { archived: true }))
    useStore.setState({ vaults: [{ id: TEST_VAULT, name: 'Work', kind: 'local' }] })

    render(<ArchiveHarness occ={occ} roots={archivedRoots(occ, 'Old Task', true)} />)

    expect(screen.getByRole('link', { name: 'Work' })).toHaveAttribute('href', `/settings/vault/${TEST_VAULT}`)
  })

  it('shows no banner for an ordinary, unarchived entry', () => {
    const occ = makeOcc({ id: 'occ-plain', entryKey: testKey('plain-task.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'plain-task.md', title: 'Plain Task' } })
    seedStore([occ], makeRoots('plain-task.md'))

    render(<ArchiveHarness occ={occ} roots={archivedRoots(occ, 'Plain Task', false)} />)

    expect(screen.queryByRole('button', { name: 'Unarchive' })).not.toBeInTheDocument()
  })

  it('clicking Unarchive clears the flag in the store', () => {
    const occ = makeOcc({ id: 'occ-unarch', entryKey: testKey('unarchive-me.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'unarchive-me.md', title: 'Coming Back' } })
    seedStore([occ], makeRoots('unarchive-me.md', { archived: true }))

    render(<ArchiveHarness occ={occ} roots={archivedRoots(occ, 'Coming Back', true)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Unarchive' }))

    expect(useStore.getState().roots.get(testKey('unarchive-me.md'))?.archived).toBeUndefined()
  })
})

describe('EntryEditor — archived banner with auto-delete', () => {
  function LiveHarness({ occ }: { occ: Occurrence }) {
    const hooks = useEntryEditor(occ)
    return <EntryEditor hooks={hooks} items={[occ]} roots={useStore(s => s.roots)} />
  }
  function setup(root: Partial<FileMetadata>, deleteAfterDays?: number) {
    vi.setSystemTime(new Date(2026, 1, 1))
    useStore.setState({ vaults: [{ id: TEST_VAULT, name: 'Work', kind: 'local', deleteAfterDays }] })
    const occ = makeOcc({ id: 'occ-del', entryKey: testKey('d.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'd.md', title: 'D' } })
    seedStore([occ], makeRoots('d.md', { archived: true, ...root }))
    render(<LiveHarness occ={occ} />)
  }

  it('shows the deletion date, and Keep stops it until undone', () => {
    setup({ archivedAt: '2026-01-27' }, 30)
    const dated = `Archived. Deletes on ${fmtShort(new Date(2026, 1, 26))}.`
    expect(screen.getByText(dated)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Unarchive' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(screen.getByText('Archived. Kept, won\'t be deleted.')).toBeInTheDocument()
    expect(persistence.contentByKey.get(testKey('d.md'))).toContain('retention: keep')

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByText(dated)).toBeInTheDocument()
  })

  it('says the next sync once the date has passed', () => {
    setup({ archivedAt: '2025-12-01' }, 30)
    expect(screen.getByText('Archived. Deletes at the next sync.')).toBeInTheDocument()
  })

  it.each([
    ['the setting off', { archivedAt: '2026-01-27' }, undefined],
    ['no archivedAt', {}, 30],
  ])('is the plain banner with %s', (_, root, days) => {
    setup(root, days)
    expect(screen.getByText(/hidden from the calendar and search/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Keep' })).not.toBeInTheDocument()
  })
})

describe('EntryEditor — auto-archive banner', () => {
  function RetentionHarness({ occ }: { occ: Occurrence }) {
    const hooks = useEntryEditor(occ)
    return <EntryEditor hooks={hooks} items={[occ]} roots={useStore.getState().roots} />
  }
  async function setup({ retentionDays, retention, done = true, due = new Date(2026, 0, 27).getTime() }: {
    retentionDays?: number; retention?: 'keep'; done?: boolean; due?: number | null
  }) {
    vi.setSystemTime(new Date(2026, 0, 1))
    persistence.archiveDate = due
    useStore.setState({
      vaults: [{ id: TEST_VAULT, name: 'Work', kind: 'github', github: { owner: 'a', repo: 'b', branch: 'main' }, retentionDays }],
    })
    const occ = makeOcc({ id: 'occ-ret', entryKey: testKey('r.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'r.md', title: 'R', done } })
    seedStore([occ], makeRoots('r.md', retention ? { retention } : {}))
    render(<RetentionHarness occ={occ} />)
    await act(() => vi.advanceTimersByTimeAsync(0))
  }

  it('shows the archive date on a finished entry, and Keep sets retention: keep until undone', async () => {
    await setup({ retentionDays: 30 })
    expect(screen.getByText(`Archives on ${fmtShort(new Date(2026, 0, 27))}.`)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(persistence.contentByKey.get(testKey('r.md'))).toContain('retention: keep')
    expect(screen.getByText(/won't be archived automatically/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(persistence.contentByKey.get(testKey('r.md'))).not.toContain('retention')
    expect(screen.getByRole('button', { name: 'Keep' })).toBeInTheDocument()
  })

  it('says the next sync once the date has passed', async () => {
    await setup({ retentionDays: 30, due: new Date(2025, 11, 1).getTime() })
    expect(screen.getByText('Archives at the next sync.')).toBeInTheDocument()
  })

  it.each([
    ['unfinished', { retentionDays: 30, done: false }],
    ['of unknown age', { retentionDays: 30, due: null }],
    ['in a vault with auto-archive off', {}],
  ])('shows no banner for an entry %s', async (_, options) => {
    await setup(options)
    expect(screen.queryByText(/^Archives/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Keep' })).not.toBeInTheDocument()
  })

  it('keeps the Kept banner with auto-archive off', async () => {
    await setup({ retention: 'keep' })
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
  })
})

// #1120: with genuinely no vault registered (the Tutorial removed, nothing added
// in its place), a brand-new entry has nowhere to save to. saveNode already
// refuses that silently (see save.ts) — the fix is showing it rather than
// losing the entry with no trace, and not misreporting it as a missing title.
describe('EntryEditor — no vault to save to', () => {
  function NewEntryHarness({ title }: { title: string }) {
    const hooks = useEntryEditor(null, 'all', title)
    return <EntryEditor hooks={hooks} items={[]} roots={useStore.getState().roots} />
  }

  it('shows a banner linking to add-vault, and never flags the present title as missing', () => {
    useStore.setState({ defaultVaultId: null, vaults: [] })
    render(<NewEntryHarness title="Call the plumber" />)

    expect(screen.getByText(/no folder to save to yet/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /add a folder/i })).toHaveAttribute('href', '/settings/vault/new')
    expect(persistence.writes).toEqual([])

    fireEvent.change(screen.getByPlaceholderText('Title'), { target: { value: 'Call the plumber tomorrow' } })
    act(() => { vi.advanceTimersByTime(1500) })

    // Autosave found nowhere to write and gave up quietly — it must not have
    // taken the titleMissing branch, which would paint the (present) title's
    // placeholder as an error.
    expect(persistence.writes).toEqual([])
    expect(screen.getByPlaceholderText('Title').className).not.toMatch(/text-destructive-text/)
  })
})

describe('EntryEditor — new entry outside a folder', () => {
  function NewEntryHarness({ title, vault }: { title: string; vault?: string }) {
    const hooks = useEntryEditor(null, 'all', title, vault ? { vault } : undefined)
    return <EntryEditor hooks={hooks} items={[]} roots={useStore.getState().roots} />
  }

  it('says it is only on this device, with a way to connect a folder', () => {
    useStore.setState({ defaultVaultId: DEVICE_REF.id, vaults: [DEVICE_REF] })

    render(<NewEntryHarness title="Call the plumber" />)

    expect(screen.getByText('Only in this browser. Clearing its data deletes this.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Connect a folder' })).toHaveAttribute('href', '/settings/vault/new')
  })

  it('shows the sandbox banner for one created on a Tutorial list', () => {
    useStore.setState({ defaultVaultId: DEVICE_REF.id, vaults: [{ id: 'example', name: 'Tutorial', kind: 'example' }, DEVICE_REF] })
    useStore.getState().setVaultSync('example', { readOnly: true })

    render(<NewEntryHarness title="Call the plumber" vault="example" />)

    expect(screen.queryByText('Only in this browser. Clearing its data deletes this.')).not.toBeInTheDocument()

    expect(screen.getByText(/tutorial is a sandbox/i)).toBeInTheDocument()
    expect(screen.queryByText(/no folder to save to yet/i)).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('Title').className).not.toMatch(/text-destructive-text/)
  })
})

describe('EntryEditor — repeat chip on a recurring occurrence', () => {
  function setup(repeat: NonNullable<ReturnType<typeof makeSeries>['repeat']>) {
    const series = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), date: '2026-05-25', time: null, repeat })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), ownerId: 'series-1', date: '2026-09-14', time: null, source: 'generated', metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', title: 'Standup' } })
    seedStore([series, occ], makeRoots('note.md', { title: 'Standup' }))
    render(<Harness occ={occ} />)
  }

  it('shows the series rule in single scope without changing the scope', () => {
    setup({ type: 'schedule', freq: 'weekly', byweekday: ['mo', 'we', 'fr'] })
    expect(screen.getByRole('button', { name: /repeat/i })).toHaveTextContent('Mon, Wed, Fri')
    expect(screen.getByRole('combobox', { name: /edit/i })).toHaveTextContent('Edit this occurrence')
  })

  it('shows an after-completion rule too', () => {
    setup({ type: 'after_completion', interval: '2 days' })
    expect(screen.getByRole('button', { name: /repeat/i })).toHaveTextContent('2 days after completion')
  })

  it('tapping it selects "Edit whole series" and opens the dialog with the series rule', () => {
    setup({ type: 'schedule', freq: 'weekly', byweekday: ['mo', 'we', 'fr'] })
    fireEvent.click(screen.getByRole('button', { name: /repeat/i }))
    expect(screen.getByRole('combobox', { name: /edit/i, hidden: true })).toHaveTextContent('Edit whole series')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(persistence.writes).toEqual([])
  })

  function openAndReadScope() {
    fireEvent.click(screen.getByRole('button', { name: /^repeat/i }))
    return () => screen.getByRole('combobox', { name: /edit/i, hidden: true })
  }

  it.each([
    ['Cancel', () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['Escape', () => fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })],
  ])('%s returns to "Edit this occurrence" without writing', (_, dismiss) => {
    setup({ type: 'schedule', freq: 'weekly', byweekday: ['mo'] })
    const scope = openAndReadScope()
    dismiss()
    expect(scope()).toHaveTextContent('Edit this occurrence')
    expect(persistence.writes).toEqual([])
  })

  it('Set keeps "Edit whole series"', () => {
    setup({ type: 'schedule', freq: 'weekly', byweekday: ['mo'] })
    const scope = openAndReadScope()
    fireEvent.click(screen.getByRole('button', { name: 'Set' }))
    expect(scope()).toHaveTextContent('Edit whole series')
  })

  it('Cancel keeps "Edit whole series" when it was chosen before', () => {
    setup({ type: 'schedule', freq: 'weekly', byweekday: ['mo'] })
    // Dismissing once first: a later open must not reuse its restore.
    openAndReadScope()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('combobox', { name: /edit/i }))
    fireEvent.click(screen.getByRole('option', { name: 'Edit whole series' }))
    const scope = openAndReadScope()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(scope()).toHaveTextContent('Edit whole series')
  })
})

describe('EntryEditor — what every occurrence shares', () => {
  const line = 'Title, lists and description are the same for every occurrence.'

  function setup(scope: EditScope, recurring = true) {
    const entryKey = testKey('note.md')
    const series = makeSeries({ id: 'series-1', entryKey, date: '2026-05-25', time: null, repeat: { type: 'schedule', freq: 'weekly' } })
    const occ = makeOcc({ id: 'occ-1', entryKey, date: '2026-09-14', time: null, ...(recurring && { ownerId: 'series-1', source: 'generated' }) })
    seedStore(recurring ? [series, occ] : [occ], makeRoots('note.md', { title: 'Standup' }))
    function ScopedHarness() {
      const hooks = useEntryEditor(occ, scope)
      return <EntryEditor hooks={hooks} items={[occ]} roots={makeRoots('note.md')} />
    }
    render(<ScopedHarness />)
    return screen.getByPlaceholderText('Title')
  }

  it.each(['single', 'future'] as const)('says so at scope %s, and describes the title by it', (scope) => {
    const title = setup(scope)
    expect(screen.getByText(line)).toBeInTheDocument()
    expect(title).toHaveAccessibleDescription(line)

    fireEvent.change(title, { target: { value: '' } })
    expect(title).toHaveAccessibleDescription(`Add a title to save changes ${line}`)
  })

  it.each([['all', true], ['add', true], ['single', false]] as const)('says nothing at scope %s (recurring: %s)', (scope, recurring) => {
    const title = setup(scope, recurring)
    expect(screen.queryByText(line)).not.toBeInTheDocument()
    expect(title).not.toHaveAccessibleDescription()
  })
})
