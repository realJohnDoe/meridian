// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import RepeatDialog from './RepeatDialog'
import { monthlyWeekdaySpec } from '@/model'
import { setupStore } from '@/test-utils'
import { fmtEndDate } from '@/format'
import type { Repeat, Scheduled } from '@/types'

setupStore()

interface RenderOpts {
  scheduled?: Scheduled | null
  tracked?: boolean
  itemType?: string
  repeat?: Repeat | null
}

// RepeatDialog only reverse-engineers its internal state from `repeat` when
// `open` transitions to true (useResetOnChange skips the initial mount) —
// mirrors how it's really used: mounted closed, then opened on demand.
function renderOpen(opts: RenderOpts = {}) {
  const onConfirm = vi.fn()
  const onRemove = vi.fn()
  const onClose = vi.fn()
  const props = {
    scheduled: opts.scheduled ?? null,
    tracked: opts.tracked ?? false,
    itemType: opts.itemType,
    repeat: opts.repeat ?? null,
    onConfirm,
    onRemove,
    onClose,
  }
  const { rerender } = render(<RepeatDialog {...props} open={false} />)
  rerender(<RepeatDialog {...props} open={true} />)
  return { onConfirm, onRemove, onClose }
}

function clickSet() {
  fireEvent.click(screen.getByRole('button', { name: 'Set' }))
}

describe('RepeatDialog', () => {
  it('seeds its form from `repeat` on the closed-to-open transition', () => {
    const repeat: Repeat = { type: 'schedule', freq: 'weekly', interval: 2, byweekday: ['mo', 'we', 'fr'] }
    const { onConfirm } = renderOpen({ repeat, scheduled: { date: '2026-06-15', time: '09:00' } })

    clickSet()

    expect(onConfirm).toHaveBeenCalledWith(repeat)
  })

  it('adding a weekday chip extends byweekday on the encoded payload', () => {
    const repeat: Repeat = { type: 'schedule', freq: 'weekly', interval: 2, byweekday: ['mo', 'we', 'fr'] }
    const { onConfirm } = renderOpen({ repeat, scheduled: { date: '2026-06-15', time: '09:00' } })

    fireEvent.click(screen.getByRole('button', { name: 'Sa' }))
    clickSet()

    expect(onConfirm).toHaveBeenCalledWith({ ...repeat, byweekday: ['mo', 'we', 'fr', 'sa'] })
  })

  it('switching monthly mode from same-day to weekday-pattern changes the encoded payload', () => {
    const spec = monthlyWeekdaySpec(new Date(2026, 5, 15))
    const repeat: Repeat = { type: 'schedule', freq: 'monthly', interval: 1, bymonthday: [15] }
    const { onConfirm } = renderOpen({ repeat, scheduled: { date: '2026-06-15', time: '' } })

    fireEvent.click(screen.getByRole('button', { name: spec.label }))
    clickSet()

    expect(onConfirm).toHaveBeenCalledWith({
      type: 'schedule', freq: 'monthly', interval: 1, byweekday: spec.byweekday, bysetpos: spec.bysetpos,
    })
  })

  it('selecting months on a yearly repeat encodes bymonth', () => {
    const repeat: Repeat = { type: 'schedule', freq: 'yearly', interval: 1 }
    const { onConfirm } = renderOpen({ repeat, scheduled: { date: '2026-06-15', time: '' } })

    fireEvent.click(screen.getByRole('button', { name: 'Mar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sep' }))
    clickSet()

    expect(onConfirm).toHaveBeenCalledWith({ type: 'schedule', freq: 'yearly', interval: 1, bymonth: [3, 9] })
  })

  it('switching the repeat unit to yearly defaults the scheduled month as selected', () => {
    const { onConfirm } = renderOpen({ scheduled: { date: '2026-06-15', time: '' } })

    fireEvent.click(screen.getAllByRole('combobox')[1]!) // "Repeats every" unit select
    fireEvent.click(screen.getByRole('option', { name: 'years' }))
    clickSet()

    expect(onConfirm).toHaveBeenCalledWith({ type: 'schedule', freq: 'yearly', interval: 1, bymonth: [6] })
  })

  it('does not override an already-selected month when re-picking yearly', () => {
    const repeat: Repeat = { type: 'schedule', freq: 'yearly', interval: 1, bymonth: [9] }
    const { onConfirm } = renderOpen({ repeat, scheduled: { date: '2026-06-15', time: '' } })

    // Switch away to monthly and back to yearly — the existing selection survives.
    fireEvent.click(screen.getAllByRole('combobox')[1]!)
    fireEvent.click(screen.getByRole('option', { name: 'months' }))
    fireEvent.click(screen.getAllByRole('combobox')[1]!)
    fireEvent.click(screen.getByRole('option', { name: 'years' }))
    clickSet()

    expect(onConfirm).toHaveBeenCalledWith(repeat)
  })

  it('switching yearly mode from same-day to weekday-pattern changes the encoded payload', () => {
    const spec = monthlyWeekdaySpec(new Date(2026, 5, 15))
    const repeat: Repeat = { type: 'schedule', freq: 'yearly', interval: 1 }
    const { onConfirm } = renderOpen({ repeat, scheduled: { date: '2026-06-15', time: '' } })

    fireEvent.click(screen.getByRole('button', { name: spec.label.replace(' of the month', '') }))
    clickSet()

    expect(onConfirm).toHaveBeenCalledWith({
      type: 'schedule', freq: 'yearly', interval: 1, byweekday: spec.byweekday, bysetpos: spec.bysetpos,
    })
  })

  it('switching end type to "After a number of times" and entering a count encodes it', () => {
    const repeat: Repeat = { type: 'schedule', freq: 'weekly', interval: 1, byweekday: ['mo'] }
    const { onConfirm } = renderOpen({ repeat, scheduled: { date: '2026-06-15', time: '' } })

    fireEvent.click(screen.getByRole('radio', { name: 'After a number of times' }))
    fireEvent.change(screen.getByPlaceholderText('occurrences'), { target: { value: '5' } })
    clickSet()

    expect(onConfirm).toHaveBeenCalledWith({ ...repeat, end: { type: 'count', occurrences: 5 } })
  })

  it('shows an "On date" end as a locale date, not the stored YYYY-MM-DD', () => {
    const repeat: Repeat = { type: 'schedule', freq: 'weekly', interval: 1, byweekday: ['mo'], end: { type: 'until', date: '2030-12-31' } }
    renderOpen({ repeat, scheduled: { date: '2026-06-15', time: '' } })

    expect(screen.getByText(fmtEndDate('2030-12-31'))).toBeTruthy()
    expect(screen.queryByText('2030/12/31')).toBeNull()
  })

  it('switching end type to "Never" drops the end condition', () => {
    const repeat: Repeat = { type: 'schedule', freq: 'weekly', interval: 1, byweekday: ['mo'], end: { type: 'until', date: '2026-12-31' } }
    const { onConfirm } = renderOpen({ repeat, scheduled: { date: '2026-06-15', time: '' } })

    fireEvent.click(screen.getByRole('radio', { name: 'Never' }))
    clickSet()

    expect(onConfirm).toHaveBeenCalledWith({ type: 'schedule', freq: 'weekly', interval: 1, byweekday: ['mo'] })
  })

  describe('Set is disabled until the chosen end is complete', () => {
    const weekly: Repeat = { type: 'schedule', freq: 'weekly', interval: 1, byweekday: ['mo'] }
    const scheduled = { date: '2026-06-15', time: '' }
    const setButton = () => screen.getByRole('button', { name: 'Set' })

    it('blank "On date" disables Set', () => {
      renderOpen({ repeat: weekly, scheduled })
      fireEvent.click(screen.getByRole('radio', { name: 'On date' }))
      expect(setButton()).toBeDisabled()
    })

    it.each(['', '0', '-3'])('"After a number of times" with "%s" disables Set', (value) => {
      renderOpen({ repeat: weekly, scheduled })
      fireEvent.click(screen.getByRole('radio', { name: 'After a number of times' }))
      fireEvent.change(screen.getByPlaceholderText('occurrences'), { target: { value } })
      expect(setButton()).toBeDisabled()
    })

    it('"After a number of times" with 5 enables Set', () => {
      renderOpen({ repeat: weekly, scheduled })
      fireEvent.click(screen.getByRole('radio', { name: 'After a number of times' }))
      fireEvent.change(screen.getByPlaceholderText('occurrences'), { target: { value: '5' } })
      expect(setButton()).toBeEnabled()
    })

    it('"Never" leaves Set enabled', () => {
      renderOpen({ repeat: weekly, scheduled })
      expect(setButton()).toBeEnabled()
    })

    it('switching from "On date" to "After a number of times" clears the date, and back restores it', () => {
      const until: Repeat = { ...weekly, end: { type: 'until', date: '2026-12-31' } }
      const { onConfirm } = renderOpen({ repeat: until, scheduled })

      fireEvent.click(screen.getByRole('radio', { name: 'After a number of times' }))
      expect(screen.getByPlaceholderText('occurrences')).toHaveValue(null)
      expect(setButton()).toBeDisabled()

      fireEvent.click(screen.getByRole('radio', { name: 'On date' }))
      expect(setButton()).toBeEnabled()
      clickSet()
      expect(onConfirm).toHaveBeenCalledWith(until)
    })
  })

  it('round-trips an after-completion repeat', () => {
    // The only case that renders with tracked:true and freq === 'after_completion' —
    // covers the after-completion sub-form branch, the Select's disabled/value
    // ternary, and the "Both Schedule and Track Completion" hint text (since reworded), none of
    // which repeatForm.test.ts's pure round-trip can reach.
    const repeat: Repeat = { type: 'after_completion', interval: '3 weeks' }
    const { onConfirm } = renderOpen({ repeat, scheduled: null, tracked: true })

    clickSet()

    expect(onConfirm).toHaveBeenCalledWith(repeat)
  })

  it('Remove calls onRemove and onClose without confirming', () => {
    const repeat: Repeat = { type: 'schedule', freq: 'weekly', interval: 1, byweekday: ['mo'] }
    const { onConfirm, onRemove, onClose } = renderOpen({ repeat, scheduled: { date: '2026-06-15', time: '' } })

    fireEvent.click(screen.getByRole('button', { name: /Remove/ }))

    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
