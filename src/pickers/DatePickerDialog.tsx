import { useState } from 'react'
import { addDays, startOfToday } from 'date-fns'
import { fmtISO, fmtMonth, parseDateString } from '@/model'
import { CALENDAR_FORMATTERS, useCalendarWeekStartsOn } from '@/calendar'
import { useResetOnChange } from '@/hooks'
import {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalTitle,
  ResponsiveModalActions,
} from './responsive-modal'
import { Calendar } from '@/components/primitives/calendar'
import { Button } from '@/components/primitives/button'
import { SlideTransition } from '@/components/primitives/slide-transition'

// ── Component ───────────────────────────────────────────────────
interface Props {
  open: boolean
  /** ISO "YYYY-MM-DD" of the currently scheduled date, or "" if unset */
  initialDate: string
  onConfirm: (dateStr: string) => void
  /** Omit when no date is saved. */
  onRemove?: () => void
  /** See `ResponsiveModalActions`. */
  removeLabel?: string
  onClose: () => void
  /** ISO bounds, inclusive: days outside them are greyed out and can't be set. */
  min?: string
  max?: string
  /** Force the centered Dialog shell. Used when nesting this picker inside
   *  another drawer, to avoid stacking two bottom sheets on mobile. */
  forceDialog?: boolean
}

export default function DatePickerDialog({ open, initialDate, onConfirm, onRemove, removeLabel, onClose, min, max, forceDialog }: Props) {
  const ws       = useCalendarWeekStartsOn()
  const today    = startOfToday()
  const tomorrow = addDays(today, 1)

  const [selected, setSelected] = useState<Date | undefined>(parseDateString(initialDate) ?? undefined)
  const [month,    setMonth]    = useState<Date>(parseDateString(initialDate) ?? today)

  // Sync calendar to the entry's date whenever the dialog opens
  useResetOnChange([open, initialDate], () => {
    if (open) {
      const d = parseDateString(initialDate)
      setSelected(d ?? undefined)
      setMonth(d ?? today)
    }
  })

  const outOfRange = (d: Date) => (!!min && fmtISO(d) < min) || (!!max && fmtISO(d) > max)
  const isToday    = !!selected && fmtISO(selected) === fmtISO(today)
  const isTomorrow = !!selected && fmtISO(selected) === fmtISO(tomorrow)

  // A day tap, Today and Tomorrow all confirm at once: no Set button to miss.
  function confirm(date: Date) {
    onConfirm(fmtISO(date))
    onClose()
  }

  // Tapping the already selected day passes `undefined`: confirm the current date.
  function handleSelect(date: Date | undefined) {
    const d = date ?? selected
    if (d) confirm(d)
  }

  // ── Spacing contract ────────────────────────────────────────────
  // DrawerTitle  owns: text-to-separator gap (pb-2)
  // Separator    owns: nothing — it is a pure 1 px line
  // Content div  owns: gap below separator (pt-4) and gap above next separator (pb-4)
  // Actions      owns: gap below separator (pt-4, built into ResponsiveModalActions) and px-4
  return (
    <ResponsiveModal open={open} onOpenChange={(o) => !o && onClose()} forceDialog={forceDialog} autoFocusDrawer>
      <ResponsiveModalContent>

        <ResponsiveModalTitle>Date</ResponsiveModalTitle>

        {/* pt-4: gap from separator to first content (calendar)
            pb-4: gap from last content (Today/Tomorrow) to next separator   */}
        <div className="px-4 pt-4 pb-4">
          {/* pt-0 cancels Calendar's built-in p-3 top — separator-to-calendar
              gap is owned entirely by the content div's pt-4 above            */}
          <SlideTransition slideKey={fmtMonth(month)}>
            <Calendar
              mode="single"
              fixedWeeks
              weekStartsOn={ws}
              selected={selected}
              onSelect={handleSelect}
              disabled={outOfRange}
              month={month}
              onMonthChange={setMonth}
              formatters={CALENDAR_FORMATTERS}
              className="w-full [--cell-size:2.25rem] p-0"
            />
          </SlideTransition>

          {/* Shortcut toggles — filled when that day is selected in the grid.
              Calendar's pb-3 (12 px) keeps these closer to the grid than to
              the separator below (16 px from content div pb-4).               */}
          <div className="flex gap-2 mt-3">
            <Button
              variant={isToday ? 'default' : 'outline'}
              size="sm"
              className="flex-1 h-10 max-sm:h-11 text-[0.96875rem]"
              disabled={outOfRange(today)}
              onClick={() => confirm(today)}
            >
              Today
            </Button>
            <Button
              variant={isTomorrow ? 'default' : 'outline'}
              size="sm"
              className="flex-1 h-10 max-sm:h-11 text-[0.96875rem]"
              disabled={outOfRange(tomorrow)}
              onClick={() => confirm(tomorrow)}
            >
              Tomorrow
            </Button>
          </div>
        </div>

        <ResponsiveModalActions
          onRemove={onRemove && (() => { onRemove(); onClose() })}
          removeLabel={removeLabel}
          onCancel={onClose}
        />

      </ResponsiveModalContent>
    </ResponsiveModal>
  )
}
