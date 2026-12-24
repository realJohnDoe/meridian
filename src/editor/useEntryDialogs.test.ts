// @vitest-environment jsdom
import { fmtISO } from '@/model'
import { describe, it, expect, vi } from 'vitest'
import { renderHook, act, fireEvent } from '@testing-library/react'
import { useEntryDialogs } from './useEntryDialogs'
import { ENTRY_DEFAULT } from './state'
import type { EntryState } from './state'
import { makeOcc } from '@/test-utils'

function setup(entry: EntryState = ENTRY_DEFAULT) {
  const updateEntry = vi.fn()
  const { result } = renderHook(() => useEntryDialogs(entry, updateEntry))
  return { result, updateEntry }
}

describe('useEntryDialogs', () => {
  it('opens a dialog by id and closes it via onClose', () => {
    const { result } = setup()
    act(() => result.current.handleOpenDlg('dlgDate'))
    expect(result.current.dialogHandlers.activeDialog).toBe('dlgDate')

    act(() => result.current.dialogHandlers.onClose())
    expect(result.current.dialogHandlers.activeDialog).toBeNull()
  })

  it('handleOpenRepeatDlg always opens the repeat dialog', () => {
    const { result } = setup()
    act(() => result.current.handleOpenRepeatDlg())
    expect(result.current.dialogHandlers.activeDialog).toBe('dlgRepeat')
  })

  // The hook deliberately installs no document-level Escape listener: each
  // dialog is a Radix/vaul layer that dismisses itself and reports it through
  // onOpenChange. A global listener also fired for nested layers, closing the
  // whole stack at once — see the nesting test in DialogStack.test.tsx.
  it('does not close the active dialog on a bare document Escape', () => {
    const { result } = setup()
    act(() => result.current.handleOpenDlg('dlgDate'))

    act(() => { fireEvent.keyDown(document, { key: 'Escape' }) })
    expect(result.current.dialogHandlers.activeDialog).toBe('dlgDate')
  })

  it('handleDateRemove clears scheduled but keeps the duration, then closes the dialog', () => {
    const entry: EntryState = { ...ENTRY_DEFAULT, scheduled: { date: '2026-06-15', time: '09:00' }, duration: '1h' }
    const { result, updateEntry } = setup(entry)
    act(() => result.current.handleOpenDlg('dlgDate'))

    act(() => result.current.dialogHandlers.onDateRemove())

    expect(updateEntry).toHaveBeenCalledWith(expect.objectContaining({ scheduled: null, duration: '1h' }))
    expect(result.current.dialogHandlers.activeDialog).toBeNull()
  })

  it('prototype #1619: handleTimeConfirm on an entry with no date schedules it today', () => {
    const { result, updateEntry } = setup({ ...ENTRY_DEFAULT, scheduled: null })
    act(() => result.current.dialogHandlers.onTimeConfirm('10:30'))
    expect(updateEntry).toHaveBeenCalledWith(expect.objectContaining({ scheduled: { date: fmtISO(new Date()), time: '10:30' } }))
  })

  it('handleTimeConfirm updates the time on an already-scheduled entry', () => {
    const entry: EntryState = { ...ENTRY_DEFAULT, scheduled: { date: '2026-06-15', time: '09:00' } }
    const { result, updateEntry } = setup(entry)
    act(() => result.current.dialogHandlers.onTimeConfirm('10:30'))
    expect(updateEntry).toHaveBeenCalledWith(expect.objectContaining({ scheduled: { date: '2026-06-15', time: '10:30' } }))
  })

  it('onRepeatConfirm switches scope to "all" when converting a single occurrence into a series', () => {
    const entry: EntryState = { ...ENTRY_DEFAULT, editScope: 'single', item: makeOcc() }
    const { result, updateEntry } = setup(entry)
    act(() => result.current.dialogHandlers.onRepeatConfirm({ type: 'schedule', freq: 'weekly' }))
    expect(updateEntry).toHaveBeenCalledWith(expect.objectContaining({
      repeat: { type: 'schedule', freq: 'weekly' },
      editScope: 'all',
    }))
  })

  it('onRepeatConfirm leaves the scope alone for an occurrence already in a series', () => {
    const entry: EntryState = { ...ENTRY_DEFAULT, editScope: 'single', item: makeOcc({ ownerId: 'series-1' }) }
    const { result, updateEntry } = setup(entry)
    act(() => result.current.dialogHandlers.onRepeatConfirm({ type: 'schedule', freq: 'weekly' }))
    expect(updateEntry).toHaveBeenCalledWith(expect.objectContaining({ editScope: 'single' }))
  })

  it('handlePriority sets the priority and closes the dialog', () => {
    const { result, updateEntry } = setup()
    act(() => result.current.handleOpenDlg('dlgPriority'))
    act(() => result.current.dialogHandlers.onPriority('high'))
    expect(updateEntry).toHaveBeenCalledWith(expect.objectContaining({ priority: 'high' }))
    expect(result.current.dialogHandlers.activeDialog).toBeNull()
  })

  it('setSeriesSheetConfig / handleDeleteClose drive the delete + series-sheet state', () => {
    const { result } = setup()
    act(() => result.current.setPendingDelete({ title: 'Note', onConfirm: () => {}, onArchive: () => {} }))
    expect(result.current.dialogHandlers.pendingDelete?.title).toBe('Note')

    act(() => result.current.dialogHandlers.onDeleteClose())
    expect(result.current.dialogHandlers.pendingDelete).toBeNull()
  })
})
