import { useState } from 'react'
import { useResetOnChange } from '@/hooks'
import { useIsTouchDevice } from '../use-touch-device'
import { addDays } from 'date-fns'
import { CalendarIcon } from 'lucide-react'
import { parseDateString, fmtISO, serialiseInterval } from '@/model'
import type { DurationUnit } from '@/model'
import type { Scheduled } from '@/types'
import {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalTitle,
  ResponsiveModalDescription,
  ResponsiveModalActions,
} from '@/pickers'
import { ToggleGroup, ToggleGroupItem } from '@/components/primitives/toggle-group'
import { segmentedGroupVariants, segmentedItemVariants } from '../segmentedGroup'
import { badgeVariants } from '@/components/primitives/badge'
import { Input, inputVariants } from '@/components/primitives/input'
import { cn } from '@/lib/cn'
import { NumberUnitInput } from './NumberUnitInput'
import { DatePickerDialog } from '@/pickers'
import TimePickerDialog from './TimePickerDialog'
import { parseDuration } from '@/model'
import {
  durationToEndDate, durationToEndDateTime, fmtEndDate, fmtEndTime,
  endDateToDuration, endDateTimeToDuration, fmtDuration,
} from '@/format'
import { useStore } from '@/store'

// ── Types / data ──────────────────────────────────────────────────────────────
const UNITS: readonly DurationUnit[] = ['minutes', 'hours', 'days', 'weeks', 'months', 'years']
type Tab  = 'interval' | 'endDate'

const PRESETS: { label: string; value: string }[] = [
  { label: '15m', value: '15 minutes' },
  { label: '30m', value: '30 minutes' },
  { label: '45m', value: '45 minutes' },
  { label: '1h',  value: '1 hour'    },
  { label: '2h',  value: '2 hours'   },
]

// ── Component ─────────────────────────────────────────────────────────────────
interface Props {
  open: boolean
  value: string
  scheduled: Scheduled | null
  itemType: 'task' | 'event' | 'note'
  onConfirm: (duration: string) => void
  onRemove: () => void
  onClose: () => void
}

export default function DurationDialog({ open, value, scheduled, itemType, onConfirm, onRemove, onClose }: Props) {
  const hour12  = useStore(s => s.localePrefs.hour12)
  const hasTime = !!scheduled?.time

  function defaultTab(): Tab {
    return (!scheduled || itemType === 'task') ? 'interval' : 'endDate'
  }

  const [tab,  setTab]  = useState<Tab>(defaultTab)
  const [n,    setN]    = useState(1)
  const [unit, setUnit] = useState<DurationUnit>('hours')
  const [endDate, setEndDate] = useState('')   // YYYY-MM-DD
  const [endTime, setEndTime] = useState('')   // HH:MM
  const [dateDlgOpen, setDateDlgOpen] = useState(false)
  const [timeDlgOpen, setTimeDlgOpen] = useState(false)
  const isTouch = useIsTouchDevice()

  useResetOnChange([open, value, scheduled?.date, scheduled?.time], () => {
    if (!open) return
    const parsed = value ? parseDuration(value) : null
    setN(parsed?.n ?? 1)
    setUnit(parsed?.unit ?? 'hours')
    setTab(defaultTab())
    if (!scheduled) return
    if (hasTime) {
      // No duration, or one that can't be read, starts at an hour.
      const end = durationToEndDateTime(scheduled.date, scheduled.time, value)
        ?? durationToEndDateTime(scheduled.date, scheduled.time, '1 hour')!
      setEndDate(end.date)
      setEndTime(end.time)
    } else {
      setEndDate(value
        ? durationToEndDate(scheduled.date, value)
        : fmtISO(addDays(parseDateString(scheduled.date) ?? new Date(), 1)))
    }
  })

  function switchTab(next: Tab) {
    if (next === tab || !scheduled) return
    if (next === 'endDate') {
      const dur = serialiseInterval(Math.max(1, n), unit)
      if (hasTime) {
        const end = durationToEndDateTime(scheduled.date, scheduled.time, dur)!
        setEndDate(end.date); setEndTime(end.time)
      } else {
        const converted = durationToEndDate(scheduled.date, dur)
        setEndDate(converted !== scheduled.date
          ? converted
          : fmtISO(addDays(parseDateString(scheduled.date) ?? new Date(), 1)))
      }
    } else {
      const dur = hasTime
        ? endDateTimeToDuration(scheduled.date, scheduled.time, endDate, endTime)
        : endDateToDuration(scheduled.date, endDate)
      const p = dur ? parseDuration(dur) : null
      setN(p?.n ?? 1); setUnit(p?.unit ?? 'hours')
    }
    setTab(next)
  }

  const computedDuration = scheduled
    ? (hasTime
        ? endDateTimeToDuration(scheduled.date, scheduled.time, endDate, endTime)
        : endDateToDuration(scheduled.date, endDate))
    : null

  // What the other tab works out to, shown under the switch so the segments stay short.
  function otherTabHint(): string | null {
    if (!scheduled) return null
    if (tab === 'interval') {
      if (n < 1) return null
      const dur = serialiseInterval(n, unit)
      const end = hasTime ? durationToEndDateTime(scheduled.date, scheduled.time, dur) : null
      const endDay = end?.date ?? durationToEndDate(scheduled.date, dur)
      if (!hasTime && endDay === scheduled.date) return null
      const day = parseDateString(endDay)?.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) ?? endDay
      return `Ends ${day}${end ? `, ${fmtEndTime(end.time, hour12)}` : ''}`
    }
    return computedDuration ? `Lasts ${fmtDuration(computedDuration)}` : null
  }
  const hint = otherTabHint()

  function handleSet() {
    const dur = tab === 'interval' ? serialiseInterval(Math.max(1, n), unit) : computedDuration
    if (!dur) return
    onConfirm(dur); onClose()
  }

  const endDateTabLabel = hasTime ? 'End date & time' : 'End date'

  return (
    <>
    <ResponsiveModal open={open} onOpenChange={(o) => !o && onClose()}>
      <ResponsiveModalContent>
        <ResponsiveModalTitle>Duration</ResponsiveModalTitle>
        <ResponsiveModalDescription>
          Set a duration by entering an interval or picking an end date
        </ResponsiveModalDescription>

        <div className="px-4 pt-4 pb-4 space-y-4">

          {/* Select-by toggle — only shown when a date is set */}
          {scheduled && <div className="space-y-1.5">
            <p className="text-sm font-semibold text-muted-foreground">Select by</p>
            <ToggleGroup
              type="single"
              value={tab}
              onValueChange={(v) => { if (v) switchTab(v as Tab) }}
              className={segmentedGroupVariants()}
            >
              {(['interval', 'endDate'] as Tab[]).map(t => (
                <ToggleGroupItem
                  key={t}
                  value={t}
                  className={segmentedItemVariants()}
                >
                  <span className="truncate">{t === 'interval' ? 'Interval' : endDateTabLabel}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {hint && <p className="text-[0.8125rem] text-muted-foreground">{hint}</p>}
          </div>}

          {/* Quick presets — interval tab only */}
          {tab === 'interval' && (
            <div className="flex gap-2 flex-wrap">
              {PRESETS.map(p => (
                <button
                  key={p.value}
                  type="button"
                  aria-pressed={serialiseInterval(Math.max(1, n), unit) === p.value}
                  className={badgeVariants({ variant: 'chip' })}
                  onClick={() => {
                    const parsed = parseDuration(p.value)
                    setN(parsed?.n ?? 1); setUnit(parsed?.unit ?? 'minutes')
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}

          {/* Interval */}
          {tab === 'interval' && (
            <div className="space-y-2">
              <NumberUnitInput
                label="Duration"
                n={n}
                onNChange={setN}
                unit={unit}
                units={UNITS}
                onUnitChange={setUnit}
                unitLabel={(u, count) => (count === 1 ? u.replace(/s$/, '') : u)}
              />
            </div>
          )}

          {/* End date — popover date picker + time input */}
          {tab === 'endDate' && (
            <div className="space-y-2">
              <div className="flex gap-2">
                <button
                  type="button"
                  className={cn(inputVariants(), 'flex-1 items-center justify-between gap-2 cursor-pointer')}
                  onClick={() => setDateDlgOpen(true)}
                >
                  <span className={endDate ? '' : 'text-muted-foreground'}>
                    {endDate ? fmtEndDate(endDate) : 'End date'}
                  </span>
                  <CalendarIcon size={13} className="text-muted-foreground shrink-0" />
                </button>

                {hasTime && isTouch && (
                  <button
                    type="button"
                    className={cn(inputVariants(), 'w-auto items-center cursor-pointer')}
                    onClick={() => setTimeDlgOpen(true)}
                  >
                    {endTime ? fmtEndTime(endTime, hour12) : '—'}
                  </button>
                )}
                {hasTime && !isTouch && (
                  <Input
                    type="time"
                    aria-label="End time"
                    step={300}
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="bg-background appearance-none [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
                  />
                )}
              </div>
              {!computedDuration && endDate && (
                <p className="text-[0.8125rem] text-destructive-text">End must be after start</p>
              )}
            </div>
          )}
        </div>

        <ResponsiveModalActions
          onRemove={value ? () => { onRemove(); onClose() } : undefined}
          onCancel={onClose}
          onSet={handleSet}
          setDisabled={tab === 'endDate' ? !computedDuration : n < 1}
        />
      </ResponsiveModalContent>
    </ResponsiveModal>
    <DatePickerDialog
      open={dateDlgOpen}
      initialDate={endDate || scheduled?.date || ''}
      onConfirm={(d) => setEndDate(d)}
      onRemove={value ? () => setEndDate('') : undefined}
      onClose={() => setDateDlgOpen(false)}
      forceDialog
    />
    <TimePickerDialog
      open={timeDlgOpen}
      value={endTime || '09:00'}
      onConfirm={(t) => setEndTime(t)}
      onRemove={value ? () => setEndTime('') : undefined}
      onClose={() => setTimeDlgOpen(false)}
    />
    </>
  )
}
