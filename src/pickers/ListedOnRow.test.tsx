// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import ListedOnRow from './ListedOnRow'
import { setupStore, makeRoots, makeRootMeta, testKey, TEST_VAULT } from '@/test-utils'
import { useStore } from '@/store'
import type { Roots } from '@/types'

setupStore()

// jsdom lays nothing out, so every rect is zeros — and a zero-height anchor
// resting on the top of the usable band reads as "scrolled out of view", which
// makes useFloatingCombobox measure no placement and the portaled list render
// nothing at all (see computeFloatingPlacement). One plausible rect is enough
// to put the suggestions on screen; where the panel lands is
// FloatingComboboxList's own test, not this one's.
Element.prototype.getBoundingClientRect = () =>
  ({ x: 0, y: 100, top: 100, left: 0, right: 200, bottom: 130, width: 200, height: 30, toJSON: () => ({}) })

// jsdom has no scrollIntoView, which cmdk calls on the item it highlights.
Element.prototype.scrollIntoView = () => {}

// Enter acts on the highlighted item, which cmdk picks a tick after typing.
async function pressEnter(input: HTMLElement) {
  await waitFor(() => expect(document.querySelector('[cmdk-item][aria-selected="true"]')).not.toBeNull())
  fireEvent.keyDown(input, { key: 'Enter' })
}

function renderRow(roots: Roots, onCreate?: (title: string) => void) {
  const onAdd = vi.fn()
  render(
    <ListedOnRow
      linkedKeys={[]}
      entryKey={testKey('buy-milk')}
      vaultId={TEST_VAULT}
      roots={roots}
      onAdd={onAdd}
      onCreate={onCreate}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: /add to list/i }))
  const input = screen.getByPlaceholderText(onCreate ? 'Find or create a list…' : 'Find a list…')
  return {
    onAdd,
    type: (q: string) => fireEvent.change(input, { target: { value: q } }),
    enter: () => pressEnter(input),
  }
}

describe('ListedOnRow picker', () => {
  it('offers to create the list the query names when nothing matches', () => {
    const onCreate = vi.fn()
    const { type } = renderRow(makeRoots('groceries', { title: 'Groceries' }), onCreate)

    type('Shopping')
    fireEvent.click(screen.getByText('Shopping').closest('[cmdk-item]')!)

    expect(onCreate).toHaveBeenCalledWith('Shopping')
  })

  it('does not offer to create a list that already exists under that name', () => {
    const { type } = renderRow(makeRoots('groceries', { title: 'Groceries' }), vi.fn())

    type('groceries')

    expect(screen.queryByText(/^Create/)).not.toBeInTheDocument()
    expect(screen.getByText('Groceries')).toBeInTheDocument()
  })

  it('does not offer to create a list this entry is already on', () => {
    const onCreate = vi.fn()
    render(
      <ListedOnRow
        linkedKeys={[testKey('groceries')]}
        entryKey={testKey('buy-milk')}
        vaultId={TEST_VAULT}
        roots={makeRoots('groceries', { title: 'Groceries' })}
        onAdd={vi.fn()}
        onCreate={onCreate}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /add to list/i }))
    fireEvent.change(screen.getByPlaceholderText('Find or create a list…'), { target: { value: 'Groceries' } })

    // The list is filtered out of the candidates because this entry is already
    // on it — that must not read as "no such list, offer to make one".
    expect(screen.queryByText(/^Create/)).not.toBeInTheDocument()
  })

  it('says nothing matched when there is nothing to create with', () => {
    const { type } = renderRow(makeRoots('groceries', { title: 'Groceries' }))

    type('Shopping')

    expect(screen.getByText('No lists found')).toBeInTheDocument()
  })

  it.each([
    { query: 'Zzshopping', title: 'Groceries',     creates: true },
    { query: 'Run',        title: 'Grocery unit',  creates: true },
    { query: 'Groc',       title: 'Buy groceries', creates: false },
  ])('Enter on "$query" beside "$title" acts exactly once', async ({ query, title, creates }) => {
    const onCreate = vi.fn()
    const { onAdd, type, enter } = renderRow(makeRoots('list', { title }), onCreate)

    type(query)
    await enter()

    expect(onCreate.mock.calls).toEqual(creates ? [[query]] : [])
    expect(onAdd.mock.calls).toEqual(creates ? [] : [[testKey('list')]])
  })

  describe('before typing', () => {
    const roots: Roots = new Map([
      [testKey('lunch'), makeRootMeta('lunch', { title: 'Lunch with Sam' })],
      [testKey('zoo'), makeRootMeta('zoo', { title: 'Zoo trip', items: [testKey('lunch')] })],
      [testKey('fav'), makeRootMeta('fav', { title: 'Reading' })],
    ])

    it('offers favorites first, then entries that hold items, and still finds the rest by typing', () => {
      useStore.setState({ favorites: [testKey('fav')] })
      const { type } = renderRow(roots, vi.fn())

      expect([...document.querySelectorAll('[cmdk-item]')].map(e => e.textContent)).toEqual(['Reading', 'Zoo trip'])
      type('Lunch')
      expect(screen.getByText('Lunch with Sam')).toBeInTheDocument()
    })

    it('names the folder when there is nothing to offer', () => {
      useStore.setState({ vaults: [{ id: TEST_VAULT, name: 'Family', kind: 'device' }] })
      renderRow(makeRoots('lunch', { title: 'Lunch with Sam' }), vi.fn())
      expect(screen.getByText('No lists in Family yet. Type a name to find an entry or create a list.')).toBeInTheDocument()
    })
  })
})
