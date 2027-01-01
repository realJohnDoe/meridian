// @vitest-environment jsdom
import { useState, type ComponentProps } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import ItemsList from './ItemsList'
import { ItemsPicker } from './ItemsPicker'
import { setupStore, seedStore, installFakePersistence, makeOcc, makeSeries, makeRoots, testKey, makeRootMeta, TEST_VAULT } from '@/test-utils'
import { toggleOccDone } from '@/occurrenceActions'
import { useStore } from '@/store'
import type { Roots, StoreOcc } from '@/types'

// Counts row renders by what each row shows. The compiler doesn't run under
// vitest, so a row re-renders exactly when the ItemRow around it does.
const rendered = vi.hoisted((): string[] => [])
vi.mock(import('./MarkdownTaskRow'), async importActual => {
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

function Harness({ initialItems, roots }: { initialItems: string[]; roots: Roots }) {
  const [items, setItems] = useState(initialItems)
  return (
    <ItemsList
      items={items}
      onChange={setItems}
      recordUndo={a => a()}
      roots={roots}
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

describe('ItemsList reordering', () => {
  it('shows rows in file order, each movable, a dated one included', () => {
    const roots = makeRoots('current.md')
    roots.set(testKey('party.md'), makeRootMeta('party.md', { title: 'Party' }))
    seedStore([makeOcc({ entryKey: testKey('party.md'), date: '2099-01-01', metadata: { vaultId: TEST_VAULT, fileSlug: 'party.md', title: 'Party' } })], roots)
    render(<Harness initialItems={['[ ] zucchini', '[[party.md]]', '[ ] apples']} roots={roots} />)

    const keys = [...document.querySelectorAll<HTMLElement>('[data-item-key]')].map(el => el.dataset.itemKey)
    expect(keys).toEqual(['task:zucchini', 'link:party.md', 'task:apples'])
    expect(screen.getAllByLabelText('Reorder')).toHaveLength(3)
  })

  const grip = (text: string) => within(screen.getByText(text).closest<HTMLElement>('[data-item-key]')!).getByLabelText('Reorder')

  it('moves a line in the file, past a done one, from the grip\'s menu', () => {
    const onItems = vi.fn()
    function Recorder() {
      const [items, setItems] = useState(['[ ] a', '[x] b', '[ ] c'])
      return <ItemsList items={items} onChange={next => { onItems(next); setItems(next) }} roots={makeRoots('current.md')} vaultId={TEST_VAULT} onPromote={() => null} recordUndo={a => a()} />
    }
    render(<Recorder />)

    fireEvent.click(grip('c'))
    fireEvent.click(screen.getByText('Move up'))

    expect(onItems).toHaveBeenLastCalledWith(['[ ] c', '[ ] a', '[x] b'])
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

  it.each([
    ['links the entry made from it', 'linked', '[[linked]]'],
    ['keeps it when no entry could be made', null, '[ ] Buy oat milk'],
  ])('converts an unsaved edit and %s', (_, slug, line) => {
    const onPromote = vi.fn(() => slug)
    const onChange = vi.fn()
    render(<ItemsList items={['[ ] Buy milk']} onChange={onChange} roots={makeRoots('current.md')} vaultId={TEST_VAULT} onPromote={onPromote} recordUndo={a => a()} />)

    fireEvent.click(screen.getByText('Buy milk'))
    fireEvent.change(screen.getByRole('textbox', { name: 'Task text' }), { target: { value: 'Buy oat milk' } })
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Convert to item' }))
    if (!slug) fireEvent.blur(screen.getByRole('textbox', { name: 'Task text' }))

    expect(onPromote).toHaveBeenCalledWith('Buy oat milk', false)
    expect(onChange).toHaveBeenLastCalledWith([line])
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

describe('ItemsList duplicate tasks', () => {
  const add = async (text: string) => {
    Element.prototype.scrollIntoView = () => {}
    fireEvent.click(screen.getByText('Add item…'))
    const input = screen.getByPlaceholderText('Add an item or link an entry…')
    fireEvent.change(input, { target: { value: text } })
    await waitFor(() => expect(document.querySelector('[cmdk-item][aria-selected="true"]')).not.toBeNull())
    fireEvent.click(screen.getByText(`"${text}"`))
  }
  function Recorder({ initialItems, onItems }: { initialItems: string[]; onItems: (items: string[]) => void }) {
    const [items, setItems] = useState(initialItems)
    return <ItemsList items={items} onChange={next => { onItems(next); setItems(next) }} roots={makeRoots('current.md')} vaultId={TEST_VAULT} onPromote={() => null} recordUndo={a => a()} />
  }

  it('shows duplicates once without writing, and drops them on the next change', () => {
    const onItems = vi.fn()
    render(<Recorder initialItems={['[ ] a', '[ ] a', '[ ] b']} onItems={onItems} />)

    expect(screen.getAllByText('a')).toHaveLength(1)
    expect(onItems).not.toHaveBeenCalled()

    fireEvent.click(within(screen.getByText('b').closest<HTMLElement>('[data-item-key]')!).getByRole('checkbox'))

    expect(onItems).toHaveBeenLastCalledWith(['[ ] a', '[x] b'])
  })

  it('writes nothing when the added text is already open', async () => {
    const onItems = vi.fn()
    render(<Recorder initialItems={['[ ] eggs']} onItems={onItems} />)

    await add('eggs')

    expect(onItems).not.toHaveBeenCalled()
  })

  it('reopens the done line when its text is added again', async () => {
    const onItems = vi.fn()
    render(<Recorder initialItems={['[x] eggs']} onItems={onItems} />)

    await add('eggs')

    expect(onItems).toHaveBeenLastCalledWith(['[ ] eggs'])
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

describe('ItemsList without items', () => {
  const heading = () => screen.queryByText('In this list')
  const addTask = async (text: string) => {
    Element.prototype.scrollIntoView = () => {}
    const input = screen.getByPlaceholderText('Add an item or link an entry…')
    fireEvent.change(input, { target: { value: text } })
    await waitFor(() => expect(document.querySelector('[cmdk-item][aria-selected="true"]')).not.toBeNull())
    fireEvent.keyDown(input, { key: 'Enter' })
  }

  it('shows only the add button, and opens the picker in one click', () => {
    render(<Harness initialItems={[]} roots={makeRoots('current.md')} />)

    expect(heading()).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add item…' }))
    expect(screen.getByPlaceholderText('Add an item or link an entry…')).toBeInTheDocument()
  })

  it('shows the heading once the first item is added, keeping the focus on the same button', async () => {
    render(<Harness initialItems={[]} roots={makeRoots('current.md')} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add item…' }))

    await addTask('eggs')

    expect(heading()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add item…' })).toHaveFocus()
  })

  it('keeps the heading while the last row animates out', () => {
    render(<Harness initialItems={['[ ] eggs']} roots={makeRoots('current.md')} />)

    fireEvent.click(screen.getByLabelText('Remove'))

    expect(collapsingRows()).toHaveLength(1)
    expect(heading()).toBeInTheDocument()
  })

  it('keeps the heading when every item is done', () => {
    render(<Harness initialItems={['[x] eggs']} roots={makeRoots('current.md')} />)

    expect(heading()).toBeInTheDocument()
  })
})
