// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import AgendaOverdueGroupRow from './AgendaOverdueGroupRow'
import { setupStore, makeOcc, TEST_VAULT } from '@/test-utils'
import { useStore } from '@/store'
import type { VaultRef } from '@/vaultRef'
import type { Occurrence } from '@/types'

setupStore()

function baseProps() {
  return {
    occ: makeOcc({ id: 'overdue-1', metadata: { fileSlug: 'note', title: 'Pay the invoice', done: false } }),
    occs: [] as Occurrence[],
    oldest: new Date(),
    onOpen: vi.fn(),
    onToggleDone: vi.fn(),
    onSkipAll: vi.fn(),
    onSwipeDelete: vi.fn(() => vi.fn()),
  }
}

/** Swipes the row containing `title` fully left, as if deleting it. */
function swipeLeft(title: string) {
  const card = screen.getByRole('button', { name: title })
  const row = card.closest('.swipe-row')
  if (!row) throw new Error(`no .swipe-row ancestor for "${title}"`)
  fireEvent.touchStart(row, { touches: [{ clientX: 300, clientY: 0 }] })
  fireEvent.touchMove(row, { touches: [{ clientX: 0, clientY: 0 }] })
  fireEvent.touchEnd(row, { changedTouches: [{ clientX: 0, clientY: 0 }] })
}

describe('AgendaOverdueGroupRow', () => {
  it('swipe-deletes the represented occurrence in a normal vault', () => {
    const props = baseProps()
    render(<AgendaOverdueGroupRow {...props} />)

    swipeLeft('Pay the invoice')

    expect(props.onSwipeDelete).toHaveBeenCalledWith(props.occ)
  })

  it('does not swipe-delete a row in a read-only (iCal) vault', () => {
    const vault: VaultRef = { id: TEST_VAULT, name: 'Family calendar', kind: 'ical', ical: { url: 'https://example.com/cal.ics' } }
    useStore.setState({ vaults: [vault] })
    const props = baseProps()
    render(<AgendaOverdueGroupRow {...props} />)

    swipeLeft('Pay the invoice')

    expect(props.onSwipeDelete).not.toHaveBeenCalled()
  })

  // #1129: a hover-only title tooltip never surfaces on a touchscreen, so the
  // count explains itself on tap, without opening the card underneath.
  it('opens a menu from the ×N count that acts on every missed occurrence', () => {
    const props = baseProps()
    props.occs = [props.occ, props.occ, props.occ]
    render(<AgendaOverdueGroupRow {...props} />)

    fireEvent.click(screen.getByText('×3'))
    expect(screen.getByRole('dialog', { name: /Missed 3 times, oldest/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Mark all done' }))
    fireEvent.click(screen.getByText('×3'))
    fireEvent.click(screen.getByRole('button', { name: 'Skip all missed' }))

    expect(props.onToggleDone).toHaveBeenCalledWith(props.occ, props.occs)
    expect(props.onSkipAll).toHaveBeenCalledWith(props.occ, props.occs)
    expect(props.onOpen).not.toHaveBeenCalled()
  })

  it('offers no actions on the count in a read-only (iCal) vault', () => {
    const vault: VaultRef = { id: TEST_VAULT, name: 'Family calendar', kind: 'ical', ical: { url: 'https://example.com/cal.ics' } }
    useStore.setState({ vaults: [vault] })
    const props = baseProps()
    props.occs = [props.occ, props.occ]
    render(<AgendaOverdueGroupRow {...props} />)

    fireEvent.click(screen.getByText('×2'))

    expect(screen.getByRole('dialog', { name: /Missed 2 times/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mark all done' })).not.toBeInTheDocument()
  })

  it('springs back and deletes nothing when the swipe is cancelled, short of the threshold or past it', () => {
    const props = baseProps()
    render(<AgendaOverdueGroupRow {...props} />)
    const row = screen.getByRole('button', { name: 'Pay the invoice' }).closest<HTMLElement>('.swipe-row')!

    for (const clientX of [250, 100]) {
      fireEvent.touchStart(row, { touches: [{ clientX: 300, clientY: 0 }] })
      fireEvent.touchMove(row, { touches: [{ clientX, clientY: 0 }] })
      fireEvent.touchCancel(row)
      expect(row.style.getPropertyValue('--swipe-x')).toBe('0px')
    }

    expect(props.onSwipeDelete).not.toHaveBeenCalled()
  })
})
