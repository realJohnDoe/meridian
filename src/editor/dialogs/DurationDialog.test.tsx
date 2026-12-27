// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import DurationDialog from './DurationDialog'
import { setupStore, setMediaQuery } from '@/test-utils'
import { useStore } from '@/store'

setupStore()
const setTouch = setMediaQuery(true)

function renderOpen() {
  const onConfirm = vi.fn()
  const onClose = vi.fn()
  const props = { value: '', scheduled: null, itemType: 'task' as const, onConfirm, onRemove: vi.fn(), onClose }
  const { rerender } = render(<DurationDialog {...props} open={false} />)
  rerender(<DurationDialog {...props} open={true} />)
  return { onConfirm, onClose }
}

describe('DurationDialog presets', () => {
  it('stages a preset instead of committing it; Set commits and closes', () => {
    const { onConfirm, onClose } = renderOpen()

    fireEvent.click(screen.getByText('45m'))
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Set' }))
    expect(onConfirm).toHaveBeenCalledWith('45 minutes')
    expect(onClose).toHaveBeenCalled()
  })

  // The wheels start on a default, which is not a saved value.
  it('offers no Remove while the entry has no duration', () => {
    renderOpen()
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
  })
})

describe('DurationDialog end time button', () => {
  // A 30-minute duration from 09:00 ends at 09:30; the touch button shows that stored time.
  function openEndTime(hour12: boolean) {
    useStore.setState(st => ({ localePrefs: { ...st.localePrefs, hour12 } }))
    const onConfirm = vi.fn()
    const props = { value: '30 minutes', scheduled: { date: '2026-06-15', time: '09:00' }, itemType: 'event' as const, onConfirm, onRemove: vi.fn(), onClose: vi.fn() }
    const { rerender } = render(<DurationDialog {...props} open={false} />)
    rerender(<DurationDialog {...props} open={true} />)
  }

  it('shows the end time as 9:30 AM under the 12-hour clock', () => {
    setTouch(true)
    openEndTime(true)
    expect(screen.getByRole('button', { name: '9:30 AM' })).toBeTruthy()
  })

  it('shows the end time as 09:30 under the 24-hour clock', () => {
    setTouch(true)
    openEndTime(false)
    expect(screen.getByRole('button', { name: '09:30' })).toBeTruthy()
  })
})

describe('DurationDialog with a hand-written duration', () => {
  it('opens at 150 minutes for "2h 30m"', () => {
    const onConfirm = vi.fn()
    const props = { value: '2h 30m', scheduled: null, itemType: 'task' as const, onConfirm, onRemove: vi.fn(), onClose: vi.fn() }
    const { rerender } = render(<DurationDialog {...props} open={false} />)
    rerender(<DurationDialog {...props} open={true} />)
    fireEvent.click(screen.getByRole('button', { name: 'Set' }))
    expect(onConfirm).toHaveBeenCalledWith('150 minutes')
  })
})
