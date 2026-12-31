// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { Priority } from '@/types'
import PriorityDrawer from './PriorityDrawer'

function open(value: Priority | null) {
  const onSelect = vi.fn()
  const onClose = vi.fn()
  render(<PriorityDrawer open value={value} onSelect={onSelect} onClose={onClose} />)
  const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  return { onSelect, onClose, tap }
}

describe('PriorityDrawer', () => {
  it('applies a priority on tap and closes, with no Set or Cancel', () => {
    const { onSelect, onClose, tap } = open(null)
    expect(screen.queryByRole('button', { name: /^(Set|Cancel|Remove)$/ })).toBeNull()
    tap('High')
    expect(onSelect).toHaveBeenCalledWith('high')
    expect(onClose).toHaveBeenCalled()
  })

  it('only closes when the current priority is tapped', () => {
    const { onSelect, onClose, tap } = open('low')
    tap('Low')
    expect(onSelect).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('clears the priority with Remove', () => {
    const { onSelect, tap } = open('low')
    tap('Remove')
    expect(onSelect).toHaveBeenCalledWith(null)
  })
})
