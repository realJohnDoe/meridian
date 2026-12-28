// @vitest-environment jsdom
import { useState, type ComponentProps } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import ItemsList, { rowSortKey } from './ItemsList'
import { parseItemEntry } from './items'
import { ItemsPicker } from './ItemsPicker'
import { setupStore, seedStore, installFakePersistence, makeOcc, makeSeries, makeRoots, testKey, makeRootMeta, TEST_VAULT } from '@/test-utils'
import { toggleOccDone } from '@/occurrenceActions'
import { compareSortKeys } from '@/calendar'
import { useStore } from '@/store'
import type { Occurrence, Roots, StoreOcc } from '@/types'

// Counts row renders by what each row shows. The compiler doesn't run under
// vitest, so a card re-renders exactly when the ItemRow around it does.
const rendered = vi.hoisted((): string[] => [])
vi.mock(import('./MarkdownTaskCard'), async importActual => {
  const { default: Actual } = await importActual()
  return { default: (props: ComponentProps<typeof Actual>) => { rendered.push(props.text); return <Actual {...props} /> } }
})
vi.mock(import('@/components'), async importActual => {
  const actual = await importActual()
  const { OccurrenceCard } = actual
  return { ...actual, OccurrenceCard: (props: ComponentProps<typeof OccurrenceCard>) => { rendered.push(props.occ.metadata.title); return <OccurrenceCard {...props} /> } }
})

setupStore()
const persistence = installFakePersistence()

// jsdom lays nothing out, so every rect is zeros — and a zero-height anchor
// resting on the top of the usable band reads as "scrolled out of view",
// which makes useFloatingCombobox measure no placement and the portaled
// list render nothing at all (see computeFloatingPlacement). One plausible
// rect is enough to put the picker's suggestion list on screen.
Element.prototype.getBoundingClientRect = () =>
  ({ x: 0, y: 100, top: 100, left: 0, right: 200, bottom: 130, width: 200, height: 30, toJSON: () => ({}) })

// jsdom implements no Web Animations API. FlipList reaches for it whenever a
// row moves or enters, so a harmless stub is needed for any test that
// re-renders ItemsList — the content of the calls isn't what these tests are
// checking; see FlipList.test.tsx for that. Installed once,
// module-wide, rather than per-test with cleanup: `afterEach` hooks run in
// reverse registration order, so a stub torn down in this file's own
// `afterEach` would already be gone by the time RTL's global `afterEach(cleanup)`
// (registered earlier, in test-utils/setup.ts) unmounts the tree and flushes
// any animation the unmount itself triggers.
// eslint-disable-next-line @typescript-eslint/unbound-method, @typescript-eslint/no-unnecessary-condition -- polyfill assignment; DOM lib types claim this is always defined, but jsdom doesn't implement it, so the guard is load-bearing at runtime
Element.prototype.animate ??= (() => ({ finished: new Promise(() => {/* never settles */}), cancel: vi.fn() })) as unknown as typeof Element.prototype.animate

type Row = Parameters<typeof rowSortKey>[0]

function linkRow(occ: Occurrence | undefined, ref = 'note.md'): Row {
  return { entry: { ...parseItemEntry(`[[${ref}]]`), key: `link:${ref}` }, occ }
}

function taskRow(idx: number, raw: string): Row {
  const entry = parseItemEntry(raw)
  return { entry: { ...entry, key: `task:${idx}` }, occ: undefined }
}

const FUTURE = new Date('2099-01-01T09:00:00')
const PAST   = new Date('2000-01-01T09:00:00')
// Between PAST and FUTURE, so soonerEvent/laterEvent read as active and the
// past-event fixture reads as dimmed.
const NOW    = new Date('2020-06-15T12:00:00')

describe('rowSortKey', () => {
  it('groups an undone link to a note as active, typeKey -1, ahead of events and tasks', () => {
    const occ = makeOcc({ date: '', metadata: { fileSlug: 'note', title: 'My Note' } })
    expect(rowSortKey(linkRow(occ), NOW)).toEqual({ bucket: 0, typeKey: -1, prioKey: 3, jsTimeMs: 0, title: 'My Note' })
  })

  it('groups an undone link to a future timed event as active, typeKey 2, by time', () => {
    const occ = makeOcc({ date: '2099-01-01', time: '09:00', metadata: { fileSlug: 'note', title: 'Launch', jsTime: FUTURE } })
    expect(rowSortKey(linkRow(occ), NOW)).toEqual({ bucket: 0, typeKey: 2, prioKey: 3, jsTimeMs: FUTURE.getTime(), title: 'Launch' })
  })

  it.each([
    ['high', 0], ['medium', 1], ['low', 2], [undefined, 3],
  ] as const)('groups an undone link to a %s-priority task with prioKey %i', (priority, rank) => {
    const occ = makeOcc({ time: null, metadata: { fileSlug: 'note', title: 'Task', done: false, priority } })
    expect(rowSortKey(linkRow(occ), NOW)).toEqual({ bucket: 0, typeKey: 3, prioKey: rank, jsTimeMs: 0, title: 'Task' })
  })

  it('groups an open string task as an active, task-typed row past no-priority links, sorted by its own text', () => {
    expect(rowSortKey(taskRow(7, '[ ] buy milk'), NOW)).toEqual({ bucket: 0, typeKey: 3, prioKey: 4, jsTimeMs: 0, title: 'buy milk' })
  })

  it('groups a done task-link into the dimmed bucket, same type/priority key as an open task', () => {
    const occ = makeOcc({ time: null, metadata: { fileSlug: 'note', title: 'Finished', done: true } })
    expect(rowSortKey(linkRow(occ), NOW)).toEqual({ bucket: 1, typeKey: 3, prioKey: 3, jsTimeMs: 0, title: 'Finished' })
  })

  it('groups a past event-link into the dimmed bucket, keeping its timed-event type key', () => {
    const occ = makeOcc({ date: '2000-01-01', time: '09:00', metadata: { fileSlug: 'note', title: 'Old Meeting', jsTime: PAST } })
    expect(rowSortKey(linkRow(occ), NOW)).toEqual({ bucket: 1, typeKey: 2, prioKey: 3, jsTimeMs: PAST.getTime(), title: 'Old Meeting' })
  })

  it('groups a done string task into the dimmed bucket', () => {
    expect(rowSortKey(taskRow(0, '[x] buy milk'), NOW)).toEqual({ bucket: 1, typeKey: 3, prioKey: 4, jsTimeMs: 0, title: 'buy milk' })
  })

  it('groups a link with no resolvable occurrence into its own trailing bucket — broken link', () => {
    expect(rowSortKey(linkRow(undefined), NOW)).toEqual({ bucket: 2, typeKey: 0, prioKey: 0, jsTimeMs: 0, title: 'note.md' })
  })
})

describe('ItemsList sort order (end-to-end via rowSortKey)', () => {
  // Mirrors the production comparator in ItemsList's `sortedRows`, built on
  // top of the exported `rowSortKey` + `compareSortKeys` — the same rule
  // sortOccs applies to every calendar view — so this exercises the real
  // per-row logic rather than a copy of it.
  function sortRows(rows: Row[], now: Date): Row[] {
    return [...rows].sort((a, b) => compareSortKeys(rowSortKey(a, now), rowSortKey(b, now)))
  }

  it('orders active items by type/priority/time/title, then dimmed items the same way, then broken links', () => {
    const note        = makeOcc({ date: '', metadata: { fileSlug: 'note', title: 'Note' } })
    const laterEvent   = makeOcc({ date: '2099-01-02', time: '09:00', metadata: { fileSlug: 'note', title: 'Later', jsTime: new Date('2099-01-02T09:00:00') } })
    const soonerEvent  = makeOcc({ date: '2099-01-01', time: '09:00', metadata: { fileSlug: 'note', title: 'Sooner', jsTime: FUTURE } })
    const highTask     = makeOcc({ time: null, metadata: { fileSlug: 'note', title: 'High prio', done: false, priority: 'high' } })
    const lowTask      = makeOcc({ time: null, metadata: { fileSlug: 'note', title: 'Low prio', done: false, priority: 'low' } })
    const doneTaskLink = makeOcc({ time: null, metadata: { fileSlug: 'note', title: 'Done link', done: true } })

    const rows: Row[] = [
      linkRow(doneTaskLink),
      linkRow(undefined),                           // broken link
      taskRow(1, '[ ] second stored task'),
      linkRow(lowTask),
      taskRow(0, '[ ] first stored task'),
      linkRow(highTask),
      taskRow(2, '[x] done string task'),
      linkRow(laterEvent),
      linkRow(soonerEvent),
      linkRow(note),
    ]

    const titles = sortRows(rows, NOW).map(({ entry, occ }) =>
      entry.kind === 'link' ? occ?.metadata.title : entry.text,
    )

    // Notes (typeKey -1) lead, then timed items (typeKey 2) by time, then
    // untimed task-typed rows (typeKey 3): prioritized links, then
    // plain checklist-text tasks last (their own prio rank sits past every
    // link's), each tier by title — then the same rule again for the
    // dimmed bucket, then the broken link last.
    expect(titles).toEqual([
      'Note',
      'Sooner', 'Later',
      'High prio', 'Low prio', 'first stored task', 'second stored task',
      'Done link', 'done string task',
      undefined, // broken link has no title
    ])
  })
})

function Harness({ initialItems, roots }: { initialItems: string[]; roots: Roots }) {
  const [items, setItems] = useState(initialItems)
  return (
    <ItemsList
      items={items}
      onChange={setItems}
      recordUndo={a => a()}
      roots={roots}
      currentKey={null}
      vaultId={TEST_VAULT}
      onPromote={() => null}
    />
  )
}

describe('ItemsList active/done split', () => {
  it('shows open tasks immediately and hides done tasks behind a collapsed "Done" section', () => {
    render(<Harness initialItems={['[ ] Buy milk', '[x] Return books']} roots={makeRoots('current.md')} />)

    expect(screen.getByText('Buy milk')).toBeInTheDocument()
    expect(screen.queryByText('Return books')).not.toBeInTheDocument()
    expect(screen.getByText('Done · 1')).toBeInTheDocument()
  })

  it('reveals done tasks when the Done section is expanded', () => {
    render(<Harness initialItems={['[ ] Buy milk', '[x] Return books']} roots={makeRoots('current.md')} />)

    fireEvent.click(screen.getByText('Done · 1'))

    expect(screen.getByText('Return books')).toBeInTheDocument()
  })
})

/**
 * A row on its way out stays mounted and squeezes shut in flow — so what marks
 * it is a grid row driven to `0fr`, not a separate overlay element.
 */
function collapsingRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[inert]')]
    .filter(el => el.style.gridTemplateRows === '0fr')
}

describe('ItemsList exit animation', () => {
  it('renders an exiting overlay when a task is marked done', () => {
    render(<Harness initialItems={['[ ] Buy milk']} roots={makeRoots('current.md')} />)

    fireEvent.click(screen.getByRole('checkbox'))

    // The task moved to the (collapsed, invisible) done group, so the only
    // surviving on-screen copy is the row being held back mid-collapse.
    expect(screen.getByText('Buy milk')).toBeInTheDocument()
    expect(collapsingRows()).toHaveLength(1)
  })

  it('animates a task out of the Done section when it is un-checked', () => {
    render(<Harness initialItems={['[x] Return books']} roots={makeRoots('current.md')} />)

    fireEvent.click(screen.getByText('Done · 1'))
    fireEvent.click(screen.getByRole('checkbox'))

    // One copy collapses out of Done; the reopened task lands in the active list.
    expect(collapsingRows()).toHaveLength(1)
    expect(screen.getAllByText('Return books')).toHaveLength(2)
  })
})

describe('ItemsList row identity', () => {
  // A row is tracked by its `data-item-key` — React reuses its element by it and
  // the FlipList glides it from wherever that key last was. So a removal has to
  // leave every surviving row's key alone. Keyed by position in `items` it did
  // not: removing one item renumbered every later one, so each survivor
  // inherited its neighbour's key and got glided from that neighbour's old spot
  // — a list where nothing but the removed row moved appeared to shuffle.
  const keyOf = (text: string) =>
    screen.getByText(text).closest('[data-item-key]')!.getAttribute('data-item-key')

  const removeRow = (text: string) => {
    const row = screen.getByText(text).closest('[data-item-key]')!
    fireEvent.click(within(row as HTMLElement).getByLabelText('Remove'))
  }

  it('keeps every surviving row under the key it already had when an item is removed', () => {
    // Stored back-to-front of the order they sort in, so an index-derived key
    // doesn't even line up with the row it would be renumbered onto.
    render(<Harness initialItems={['[ ] cherry', '[ ] banana', '[ ] apple']} roots={makeRoots('current.md')} />)

    const before = { apple: keyOf('apple'), cherry: keyOf('cherry') }

    removeRow('banana')

    expect(keyOf('apple')).toBe(before.apple)
    expect(keyOf('cherry')).toBe(before.cherry)
  })

  it('collapses the removed row out rather than snapping it away', () => {
    render(<Harness initialItems={['[ ] Buy milk']} roots={makeRoots('current.md')} />)

    removeRow('Buy milk')

    expect(collapsingRows()).toHaveLength(1)
  })
})

describe('ItemsList wikilink rows', () => {
  // onToggleDone wraps the real production action (rather than a bare
  // vi.fn()) so these exercise the actual store mutation the exit-animation
  // decision reads back — a mock that never touches the store can't tell
  // this fixed logic apart from the bug it fixes (see the recurring-series
  // case below).
  it('calls onToggleDone and begins an exit animation when a standalone linked task is checked off', () => {
    const occ = makeOcc({ entryKey: testKey('linked.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'linked.md', title: 'Linked Task', done: false } })
    const onToggleDone = vi.fn(toggleOccDone)
    const roots = makeRoots('current.md')
    roots.set(testKey('linked.md'), makeRootMeta('linked.md', { title: 'Linked Task', tags: [], items: [] }))
    seedStore([occ], roots)

    function LinkHarness() {
      const [items, setItems] = useState(['[[linked.md]]'])
      return (
        <ItemsList
          items={items}
          onChange={setItems}
          recordUndo={a => a()}
          roots={roots}
          currentKey={testKey('current.md')}
          vaultId={TEST_VAULT}
          onPromote={() => null}
          onToggleDone={onToggleDone}
        />
      )
    }

    render(<LinkHarness />)

    fireEvent.click(screen.getByRole('checkbox'))

    // The occurrence onToggleDone receives is the one resolved from the store's
    // `fom` map (joined + expanded), not the raw seeded object — it carries
    // extra computed fields (jsTime, excluded), so match on identity, not equality.
    expect(onToggleDone).toHaveBeenCalledWith(expect.objectContaining({ entryKey: testKey('linked.md') }))
    // Checking off the file's only occurrence leaves nothing else to
    // represent it, so it truly leaves the active list — exit animation.
    expect(collapsingRows()).toHaveLength(1)
  })

  it('does not begin an exit animation when checking off one occurrence of a recurring linked series', () => {
    // A wikilink row represents a *file*, not a single occurrence: for a daily
    // series with no end, checking off today's occurrence just makes
    // fileOccurrenceMap's resolveOneKey re-resolve to tomorrow's — still open —
    // occurrence. The row never leaves the active list, so there's nothing to
    // fade: an exit animation here would show a stale ghost over a row that's
    // still there, just displaying a different date.
    const series = makeSeries({
      entryKey: testKey('linked.md'),
      date: '2026-01-01',
      time: null,
      repeat: { type: 'schedule', freq: 'daily' },
      metadata: { participants: [], done: false },
    })
    const onToggleDone = vi.fn(toggleOccDone)
    const roots = makeRoots('current.md')
    roots.set(testKey('linked.md'), makeRootMeta('linked.md', { title: 'Linked Task', tags: [], items: [] }))
    seedStore([series], roots)

    function LinkHarness() {
      const [items, setItems] = useState(['[[linked.md]]'])
      return (
        <ItemsList
          items={items}
          onChange={setItems}
          recordUndo={a => a()}
          roots={roots}
          currentKey={testKey('current.md')}
          vaultId={TEST_VAULT}
          onPromote={() => null}
          onToggleDone={onToggleDone}
        />
      )
    }

    render(<LinkHarness />)

    fireEvent.click(screen.getByRole('checkbox'))

    expect(onToggleDone).toHaveBeenCalledWith(expect.objectContaining({ entryKey: testKey('linked.md') }))
    expect(collapsingRows()).toHaveLength(0)
  })
})

describe('ItemsList row callbacks', () => {
  function Recorder({ initialItems, onItems, roots }: { initialItems: string[]; onItems: (items: string[]) => void; roots: Roots }) {
    const [items, setItems] = useState(initialItems)
    return (
      <ItemsList
        items={items}
        onChange={next => { onItems(next); setItems(next) }}
        recordUndo={a => a()}
        roots={roots}
        currentKey={testKey('current.md')}
        vaultId={TEST_VAULT}
        onPromote={() => null}
        onToggleDone={toggleOccDone}
      />
    )
  }
  const tick = (text: string) => { fireEvent.click(within(screen.getByText(text).closest<HTMLElement>('[data-item-key]')!).getByRole('checkbox')) }
  const remove = (text: string) => { fireEvent.click(within(screen.getByText(text).closest<HTMLElement>('[data-item-key]')!).getByLabelText('Remove')) }

  // One `act` around both clicks holds the render back until after the second,
  // so the second runs the callbacks that existed before the first.
  it('keeps both ticks when the second lands before the first has rendered', () => {
    const onItems = vi.fn()
    render(<Recorder initialItems={['[ ] a', '[ ] b', '[ ] c']} onItems={onItems} roots={makeRoots('current.md')} />)

    act(() => { tick('a'); tick('c') })

    expect(onItems).toHaveBeenLastCalledWith(['[x] a', '[ ] b', '[x] c'])
    expect(collapsingRows()).toHaveLength(2)
  })

  it('ticks the right row when an earlier one was removed before the render', () => {
    const onItems = vi.fn()
    render(<Recorder initialItems={['[ ] a', '[ ] b', '[ ] c']} onItems={onItems} roots={makeRoots('current.md')} />)

    act(() => { remove('a'); tick('b') })

    expect(onItems).toHaveBeenLastCalledWith(['[x] b', '[ ] c'])
  })

  it('writes an inline edit over the row it was made in', () => {
    const onItems = vi.fn()
    render(<Recorder initialItems={['[ ] a', '[x] b', '[ ] c']} onItems={onItems} roots={makeRoots('current.md')} />)

    fireEvent.click(screen.getByText('c'))
    const input = screen.getByDisplayValue('c')
    fireEvent.change(input, { target: { value: ' d ' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onItems).toHaveBeenLastCalledWith(['[ ] a', '[x] b', '[ ] d'])
    expect(screen.queryByDisplayValue('d')).not.toBeInTheDocument()
  })

  it.each([['ticking', tick], ['removing', remove]])('re-renders no untouched row on %s one', (_, change) => {
    const roots = makeRoots('current.md')
    roots.set(testKey('linked.md'), makeRootMeta('linked.md', { title: 'Linked', tags: [], items: [] }))
    seedStore([makeOcc({ entryKey: testKey('linked.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'linked.md', title: 'Linked', done: false } })], roots)
    const tasks = Array.from({ length: 60 }, (_, i) => `ware ${i}`)
    rendered.length = 0
    render(<Recorder initialItems={['[[linked.md]]', ...tasks.map(t => `[ ] ${t}`)]} onItems={vi.fn()} roots={roots} />)
    expect(new Set(rendered)).toEqual(new Set(['Linked', ...tasks]))

    rendered.length = 0
    change('ware 7')

    expect(new Set(rendered)).toEqual(new Set(['ware 7']))
  })
})

describe('ItemsList link picker', () => {
  it('excludes files already linked in items from the "Link an entry" list', () => {
    const roots = makeRoots('current.md')
    roots.set(testKey('other.md'), makeRootMeta('other.md', { title: 'Other File' }))
    roots.set(testKey('third.md'), makeRootMeta('third.md', { title: 'Third File' }))

    render(<Harness initialItems={['[[other.md]]']} roots={roots} />)

    fireEvent.click(screen.getByText('Add item…'))

    expect(screen.queryByText('Other File')).not.toBeInTheDocument()
    expect(screen.getByText('Third File')).toBeInTheDocument()
  })

  it('reopens a done file when it is picked from the "Link an entry" list', () => {
    const doneOcc = makeOcc({ id: 'occ-1', entryKey: testKey('done.md'), date: '2020-01-01', metadata: { vaultId: TEST_VAULT, fileSlug: 'done.md', title: 'Old Task', done: true } })
    const roots = makeRoots('current.md')
    roots.set(testKey('done.md'), makeRootMeta('done.md', { title: 'Old Task' }))
    seedStore([doneOcc], roots)

    render(<Harness initialItems={[]} roots={roots} />)

    fireEvent.click(screen.getByText('Add item…'))
    fireEvent.click(screen.getByText('Old Task'))

    // Same reopen procedure `redoItem` runs for a done row already in the
    // list (see the "Done items" group) — a fresh undated, undone occurrence
    // for the file, alongside the original done one.
    const doneKeyItems = useStore.getState().items.filter(i => i.entryKey === testKey('done.md')) as StoreOcc[]
    expect(doneKeyItems).toHaveLength(2)
    const reopened = doneKeyItems.find(i => i.id !== 'occ-1')
    expect(reopened?.metadata.done).toBe(false)
    expect(persistence.writes).toContain(testKey('done.md'))
  })

  it('adds a new line exactly once on Enter', async () => {
    Element.prototype.scrollIntoView = () => {}
    const onAddTask = vi.fn()
    render(
      <ItemsPicker
        roots={makeRoots('current.md')} vaultId={TEST_VAULT} linkedSlugs={new Set()} doneItems={[]}
        onAddTask={onAddTask} onAddLink={vi.fn()} onRedo={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByText('Add item…'))
    const input = screen.getByPlaceholderText('Add an item or link an entry…')
    fireEvent.change(input, { target: { value: 'eggs' } })
    // cmdk picks the item Enter acts on a tick after typing.
    await waitFor(() => expect(document.querySelector('[cmdk-item][aria-selected="true"]')).not.toBeNull())

    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onAddTask.mock.calls).toEqual([['eggs']])
  })
})
