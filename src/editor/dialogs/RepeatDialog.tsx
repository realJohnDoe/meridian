import { useReducer, useState } from 'react'
import { Info } from 'lucide-react'
import type { Repeat, Scheduled } from '@/types'
import type { RepeatForm, RepeatFormContext, RepeatFormFreq, ScheduleFreq, MonthlyMode, RepeatEndType, DurationUnit } from '@/model'
import { parseDateString, weekStartsOn, monthlyWeekdaySpec, repeatToForm, formToRepeat, defaultMonths, repeatUntil } from '@/model'
import { useStore } from '@/store'
import { useResetOnChange } from '@/hooks'
import {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalTitle,
  ResponsiveModalDescription,
  ResponsiveModalActions,
} from '@/pickers'
import { Select, SelectValue } from '@/components/ui/select'
import { SelectContent, SelectItem, SelectTrigger } from '@/components/primitives/select'
import { badgeVariants } from '@/components/primitives/badge'
import { ToggleGroup, ToggleGroupItem } from '@/components/primitives/toggle-group'
import { Input, inputVariants } from '@/components/primitives/input'
import { cn } from '@/lib/cn'
import { NumberUnitInput } from './NumberUnitInput'
import { DatePickerDialog } from '@/pickers'
import { fmtEndDate } from '@/format'

// ── Types ─────────────────────────────────────────────────────────────────────

// The editable shape and its Repeat ⇄ form conversions live in `model/repeat.ts`
// — this dialog only renders them. Note the conversions are deliberately lossy;
// the contract comment there spells out which values don't survive a round trip.

type DialogAction =
  | { type: 'reset'; state: RepeatForm }
  | { type: 'set'; patch: Partial<RepeatForm> }

function dialogReducer(state: RepeatForm, action: DialogAction): RepeatForm {
  switch (action.type) {
    case 'reset': return action.state
    case 'set': return { ...state, ...action.patch }
  }
}

interface Props {
  open: boolean
  scheduled: Scheduled | null
  tracked: boolean
  itemType?: string
  repeat: Repeat | null
  onConfirm: (repeat: Repeat) => void
  onRemove: () => void
  onClose: () => void
}

// ── Constants ─────────────────────────────────────────────────────────────────

// Display labels for `RepeatForm.wdays` — same Monday-first index order.
// Localized via Intl (Jan 6 2025 is a Monday); sliced to 2 chars to match the
// toggle chips' narrow width — Intl's 'short' weekday is already 2 chars in
// some locales (e.g. German "Mo", "Di") and 3 in others (e.g. English "Mon",
// "Tue"), so slicing keeps a consistent width instead of an inconsistent one.
const WDAY_LABELS = Array.from({ length: 7 }, (_, i) =>
  new Date(2025, 0, 6 + i).toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2)
)

const FREQ_UNITS: readonly ScheduleFreq[] = ['daily', 'weekly', 'monthly', 'yearly']
const FREQ_UNIT_LABELS: Record<ScheduleFreq, string> = {
  daily: 'days', weekly: 'weeks', monthly: 'months', yearly: 'years',
}

// Display labels for `RepeatForm.months` — always January-first; unlike
// weekday order, no locale starts its calendar year somewhere else.
const MONTH_LABELS = Array.from({ length: 12 }, (_, i) =>
  new Date(2025, i, 1).toLocaleDateString(undefined, { month: 'short' })
)

const COMPLETION_UNITS: readonly DurationUnit[] = ['days', 'weeks', 'months', 'years']
function completionUnitLabel(unit: DurationUnit, n: number): string {
  return n === 1 ? unit.replace(/s$/, '') : unit
}

// ── Dropdown options and calculations ─────────────────────────────────────────

function getOrdinalSuffix(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]!);
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function RepeatDialog({
  open,
  scheduled,
  tracked,
  itemType,
  repeat,
  onConfirm,
  onRemove,
  onClose,
}: Props) {
  const localePrefs = useStore(s => s.localePrefs)
  // Display order for weekday toggle: rotate Mon-Sun array so first-day-of-week comes first.
  // wdays indices are always 0=Mon..6=Sun regardless of locale.
  const wdayDisplayOrder = (() => {
    const ws = weekStartsOn(localePrefs) // 0=Sun, 1=Mon, 6=Sat
    const startIdx = ws === 0 ? 6 : ws === 6 ? 5 : 0  // index in wdays array for first displayed day
    return Array.from({ length: 7 }, (_, i) => (startIdx + i) % 7)
  })()

  const hasSched = !!scheduled
  const hasTrk   = tracked && itemType !== 'event'
  const formCtx: RepeatFormContext = {
    scheduledDate: scheduled?.date, hasSchedule: hasSched, hasTracking: hasTrk,
    weekStart: (['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa'] as const)[weekStartsOn(localePrefs)],
  }

  const [state, dispatch] = useReducer(
    dialogReducer,
    { repeat, formCtx },
    ({ repeat, formCtx }) => repeatToForm(repeat, formCtx),
  )
  const { freq, wdays, monthly, months, endType, endVal, intervalNum, completionNum, completionUnit } = state
  const setFreq           = (freq: RepeatFormFreq) => dispatch({ type: 'set', patch: { freq } })
  // Switching the "repeats every" unit to yearly with no months picked yet
  // defaults the picker to the scheduled (or current) month, rather than
  // opening on an all-unselected Months row.
  const setScheduleFreq   = (freq: ScheduleFreq) => dispatch({
    type: 'set',
    patch: freq === 'yearly' && !months.some(Boolean)
      ? { freq, months: defaultMonths(scheduled?.date) }
      : { freq },
  })
  const setWdays          = (wdays: boolean[])    => dispatch({ type: 'set', patch: { wdays } })
  const setMonthly        = (monthly: MonthlyMode)=> dispatch({ type: 'set', patch: { monthly } })
  const setMonths         = (months: boolean[])   => dispatch({ type: 'set', patch: { months } })
  // "On date" and "After a number of times" share one `endVal`, so a date left behind parses as a
  // count (2026-12-31 → 2026). Clear it on a type change, unless returning to the
  // type this repeat was loaded with.
  const setEndType        = (endType: RepeatEndType) => {
    const loaded = repeatToForm(repeat, formCtx)
    dispatch({ type: 'set', patch: { endType, endVal: endType === loaded.endType ? loaded.endVal : '' } })
  }
  const setEndVal         = (endVal: string)      => dispatch({ type: 'set', patch: { endVal } })
  // Set stays disabled until an incomplete end condition is filled in. After
  // completion ignores the end fields, so it's never blocked by them.
  const endIncomplete = freq !== 'after_completion' && (
    endType === 'until' ? !endVal : endType === 'count' && !(parseInt(endVal, 10) >= 1)
  )
  const setIntervalNum    = (intervalNum: number) => dispatch({ type: 'set', patch: { intervalNum } })
  const setCompletionNum  = (completionNum: number) => dispatch({ type: 'set', patch: { completionNum } })
  const setCompletionUnit = (completionUnit: DurationUnit) => dispatch({ type: 'set', patch: { completionUnit } })

  const [endCalOpen, setEndCalOpen] = useState(false)

  // Re-initialise whenever the dialog opens (so stale state never leaks between opens)
  useResetOnChange([open], () => {
    if (!open) return
    dispatch({ type: 'reset', state: repeatToForm(repeat, formCtx) })
  })

  const hintText =
    hasSched && hasTrk
      ? 'Repeat on set days, or a while after you tick it off.'
      : hasTrk && !hasSched
      ? '"After it\'s done" repeats whenever you mark this done.'
      : 'Choose how often this scheduled item repeats.'

  function handleSet() {
    onConfirm(formToRepeat(state, scheduled?.date))
    onClose()
  }

  return (
    <ResponsiveModal open={open} onOpenChange={(o) => !o && onClose()}>
      <ResponsiveModalContent className="sm:max-w-md">
        <ResponsiveModalTitle>Repeat</ResponsiveModalTitle>
        <ResponsiveModalDescription>
          Configure repeat patterns for this entry
        </ResponsiveModalDescription>

        <div className="px-4 pt-4 pb-4 flex flex-col gap-4">
          {/* Hint */}
          <div className="flex gap-2 items-start bg-muted-subtle rounded-lg p-3 text-xs text-muted-foreground">
            <Info className="h-4 w-4 text-primary-text shrink-0 mt-0.5" />
            <span>{hintText}</span>
          </div>

          {/* Topmost Dropdown for Repeat Type */}
          <div className="flex flex-col gap-1.5">
            <div className="text-2xs font-bold tracking-wider uppercase text-muted-foreground">Repeat Type</div>
            <Select
              disabled={!hasSched || !hasTrk}
              value={freq === 'after_completion' ? 'after_completion' : 'schedule'}
              onValueChange={(val) => {
                if (val === 'after_completion') {
                  setFreq('after_completion')
                } else {
                  // Switch to schedule, defaulting to computed frequency or weekly
                  const { freq } = repeatToForm(repeat, formCtx)
                  setFreq(freq === 'after_completion' ? 'weekly' : freq)
                }
              }}
            >
              <SelectTrigger className="w-full" aria-label="Repeat Type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="schedule">On a schedule</SelectItem>
                <SelectItem value="after_completion">{"After it's done"}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Conditional Sections */}
          {freq !== 'after_completion' ? (
            <div className="flex flex-col gap-4">
              {/* Repeats every row */}
              <div className="flex flex-col gap-1.5">
                <div className="text-2xs font-bold tracking-wider uppercase text-muted-foreground">Repeats every</div>
                <NumberUnitInput
                  label="Repeats every"
                  n={intervalNum}
                  onNChange={setIntervalNum}
                  unit={freq}
                  units={FREQ_UNITS}
                  onUnitChange={setScheduleFreq}
                  unitLabel={(u) => FREQ_UNIT_LABELS[u]}
                />
              </div>

              {/* Weekly: day-of-week picker */}
              {freq === 'weekly' && (
                <ToggleGroup
                  type="multiple"
                  value={wdays.reduce<string[]>((acc, on, i) => on ? [...acc, String(i)] : acc, [])}
                  onValueChange={(vals) => {
                    const next = [false, false, false, false, false, false, false]
                    vals.forEach(v => { next[parseInt(v)] = true })
                    setWdays(next)
                  }}
                  className="my-1"
                >
                  {wdayDisplayOrder.map((i) => (
                    <ToggleGroupItem
                      key={WDAY_LABELS[i]}
                      value={String(i)}
                      className={cn(badgeVariants({ variant: 'chip' }), 'flex-1 justify-center')}
                    >
                      {WDAY_LABELS[i]}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              )}

              {/* Yearly: month picker (bymonth) */}
              {freq === 'yearly' && (
                <div className="flex flex-col gap-1.5 my-1">
                  <div className="text-2xs font-bold tracking-wider uppercase text-muted-foreground">Months</div>
                  <ToggleGroup
                    type="multiple"
                    value={months.reduce<string[]>((acc, on, i) => on ? [...acc, String(i)] : acc, [])}
                    onValueChange={(vals) => {
                      const next = MONTH_LABELS.map(() => false)
                      vals.forEach(v => { next[parseInt(v)] = true })
                      setMonths(next)
                    }}
                    className="flex-wrap"
                  >
                    {MONTH_LABELS.map((label, i) => (
                      <ToggleGroupItem
                        key={label}
                        value={String(i)}
                        className={cn(badgeVariants({ variant: 'chip' }), 'basis-[15%] grow justify-center')}
                      >
                        {label}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  <p className="text-2xs text-muted-foreground">
                    {months.some(Boolean)
                      ? 'Repeats in the selected months every year.'
                      : 'No months selected — repeats only in the scheduled month each year.'}
                  </p>
                </div>
              )}

              {/* Monthly/Yearly: pattern picker (Inferred Same-day and Inferred Weekday options) */}
              {(freq === 'monthly' || freq === 'yearly') && (
                <div className="flex flex-col gap-1.5 my-1">
                  {(() => {
                    const d = parseDateString(scheduled?.date ?? '')
                    const options: { id: MonthlyMode; label: string }[] = []
                    if (d) {
                      const mday = d.getDate()
                      const mdayStr = getOrdinalSuffix(mday)
                      const spec = monthlyWeekdaySpec(d)
                      if (freq === 'monthly') {
                        options.push({ id: 'same-day', label: `Every ${mdayStr} of the month` })
                        options.push({ id: 'weekday-pattern', label: spec.label })
                      } else {
                        options.push({ id: 'same-day', label: `Every ${mdayStr}` })
                        options.push({ id: 'weekday-pattern', label: spec.label.replace(' of the month', '') })
                      }
                    } else if (freq === 'monthly') {
                      options.push({ id: 'same-day', label: 'Same day of month' })
                      options.push({ id: 'weekday-pattern', label: 'First weekday of month' })
                    } else {
                      options.push({ id: 'same-day', label: 'Same day' })
                      options.push({ id: 'weekday-pattern', label: 'First weekday pattern' })
                    }

                    return options.map(o => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => setMonthly(o.id)}
                        aria-pressed={monthly === o.id}
                        className={cn(
                          "px-3 py-2.5 rounded-lg border text-xs text-left transition-all cursor-pointer",
                          monthly === o.id
                            ? "bg-state-selected border-primary text-primary-text font-semibold"
                            : "bg-secondary border-border text-muted-foreground hover:bg-secondary hover-layer"
                        )}
                      >
                        {o.label}
                      </button>
                    ))
                  })()}
                </div>
              )}

              {/* End section */}
              <div className="pt-3 border-t border-border">
                <div className="text-2xs font-bold tracking-wider uppercase text-muted-foreground mb-2">Ends</div>
                <ToggleGroup
                  type="single"
                  value={endType}
                  onValueChange={(v) => { if (v) setEndType(v as RepeatEndType) }}
                  className="justify-start gap-2 mb-2.5"
                >
                  {(['never', 'until', 'count'] as RepeatEndType[]).map(t => (
                    <ToggleGroupItem
                      key={t}
                      value={t}
                      className={badgeVariants({ variant: 'chip' })}
                    >
                      {t === 'never' ? 'Never' : t === 'until' ? 'On date' : 'After a number of times'}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>

                {endType === 'until' && (
                  <button
                    type="button"
                    onClick={() => setEndCalOpen(true)}
                    className={cn(inputVariants(), 'items-center justify-between gap-2 cursor-pointer')}
                  >
                    <span>On date</span>
                    <span className="font-mono text-muted-foreground">
                      {endVal ? fmtEndDate(endVal) : 'Select date'}
                    </span>
                  </button>
                )}
                {endType === 'count' && (
                  <Input
                    type="number"
                    placeholder="occurrences"
                    aria-label="Number of occurrences"
                    min={1}
                    value={endVal}
                    onChange={e => setEndVal(e.target.value)}
                  />
                )}
              </div>
            </div>
          ) : (
            /* After completion sub-form (inline number and unit select) */
            <div className="flex flex-col gap-1.5">
              <div className="text-2xs font-bold tracking-wider uppercase text-muted-foreground">Repeats every</div>
              <NumberUnitInput
                label="Repeats every"
                n={completionNum}
                onNChange={setCompletionNum}
                unit={completionUnit}
                units={COMPLETION_UNITS}
                onUnitChange={setCompletionUnit}
                unitLabel={completionUnitLabel}
              />
            </div>
          )}
        </div>

        <ResponsiveModalActions
          onRemove={repeat ? () => { onRemove(); onClose() } : undefined}
          onCancel={onClose}
          onSet={handleSet}
          setDisabled={endIncomplete}
        />

        {/* Forced to Dialog to avoid stacking a second drawer on top of
            RepeatDialog's own mobile drawer. */}
        <DatePickerDialog
          open={endCalOpen}
          initialDate={endVal}
          min={scheduled?.date}
          onConfirm={setEndVal}
          onRemove={repeatUntil(repeat) ? () => setEndVal('') : undefined}
          onClose={() => setEndCalOpen(false)}
          forceDialog
        />
      </ResponsiveModalContent>
    </ResponsiveModal>
  )
}
