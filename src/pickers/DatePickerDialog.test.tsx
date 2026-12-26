// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { addDays, format, startOfToday } from 'date-fns'
import { render, screen, fireEvent } from '@testing-library/react'
import DatePickerDialog from './DatePickerDialog'
import { setupStore } from '@/test-utils'

setupStore()

/** The grid's button for one day of March 2026 (react-day-picker labels days by full date). */
const day = (n: number) => screen.getAllByRole('button').find(b => b.closest('[data-day="2026-03-' + String(n).padStart(2, '0') + '"]'))!

describe('DatePickerDialog bounds', () => {
  it('greys out days past `max` and refuses to set one', () => {
    const onConfirm = vi.fn()
    render(<DatePickerDialog open initialDate="2026-03-02" max="2026-03-04" onConfirm={onConfirm} onRemove={vi.fn()} onClose={vi.fn()} />)

    expect(day(4)).not.toBeDisabled()
    expect(day(5)).toBeDisabled()

    fireEvent.click(day(5))
    expect(onConfirm).not.toHaveBeenCalled()

    fireEvent.click(day(4))
    expect(onConfirm).toHaveBeenCalledWith('2026-03-04')
  })

  it('greys out days before `min`', () => {
    render(<DatePickerDialog open initialDate="2026-03-10" min="2026-03-08" onConfirm={vi.fn()} onRemove={vi.fn()} onClose={vi.fn()} />)
    expect(day(7)).toBeDisabled()
    expect(day(8)).not.toBeDisabled()
  })
})

describe('DatePickerDialog shortcuts', () => {
  it('Tomorrow confirms tomorrow and closes in one tap', () => {
    const onConfirm = vi.fn()
    const onClose = vi.fn()
    render(<DatePickerDialog open initialDate="" onConfirm={onConfirm} onRemove={vi.fn()} onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }))
    expect(onConfirm).toHaveBeenCalledOnce()
    expect(onConfirm).toHaveBeenCalledWith(format(addDays(startOfToday(), 1), 'yyyy-MM-dd'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('tapping a grid day confirms it and closes, with no Set button', () => {
    const onConfirm = vi.fn()
    const onClose = vi.fn()
    render(<DatePickerDialog open initialDate="2026-03-02" onConfirm={onConfirm} onRemove={vi.fn()} onClose={onClose} />)

    expect(screen.queryByRole('button', { name: 'Set' })).toBeNull()
    fireEvent.click(day(9))
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('2026-03-09')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('tapping the selected day confirms the current date', () => {
    const onConfirm = vi.fn()
    const onClose = vi.fn()
    render(<DatePickerDialog open initialDate="2026-03-02" onConfirm={onConfirm} onRemove={vi.fn()} onClose={onClose} />)

    fireEvent.click(day(2))
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('2026-03-02')
    expect(onClose).toHaveBeenCalledOnce()
  })
})

describe('DatePickerDialog remove button', () => {
  it('is drawn only when the caller can remove, under the label it gives', () => {
    const props = { open: true, initialDate: '2026-03-02', onConfirm: vi.fn(), onClose: vi.fn() }
    const { rerender } = render(<DatePickerDialog {...props} />)
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()

    const onRemove = vi.fn()
    rerender(<DatePickerDialog {...props} onRemove={onRemove} removeLabel="No date" />)
    fireEvent.click(screen.getByRole('button', { name: 'No date' }))
    expect(onRemove).toHaveBeenCalledOnce()
  })
})
