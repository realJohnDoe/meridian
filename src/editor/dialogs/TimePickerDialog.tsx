import { useState } from 'react'
import { useResetOnChange } from '@/hooks'
import { useIsTouchDevice } from '../use-touch-device'
import {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalTitle,
  ResponsiveModalDescription,
  ResponsiveModalActions,
} from '@/pickers'
import TimeWheels from './TimeWheels'
import { Input } from '@/components/primitives/input'

function normaliseTime(hhmm: string): string {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})/)
  if (!m) return '09:00'
  return `${String(parseInt(m[1]!, 10)).padStart(2, '0')}:${m[2]!.slice(0, 2)}`
}

interface Props {
  open: boolean
  value: string
  onConfirm: (hhmm: string) => void
  /** Omit when no time is saved: `value` may be only the wheels' default. */
  onRemove?: () => void
  onClose: () => void
}

export default function TimePickerDialog({ open, value, onConfirm, onRemove, onClose }: Props) {
  const [time, setTime] = useState('09:00')
  const isTouch = useIsTouchDevice()

  useResetOnChange([open, value], () => {
    if (open) setTime(normaliseTime(value || '09:00'))
  })

  return (
    <ResponsiveModal open={open} onOpenChange={(o) => !o && onClose()} forceDialog>
      <ResponsiveModalContent className="sm:max-w-xs">
        <ResponsiveModalTitle>Time</ResponsiveModalTitle>
        <ResponsiveModalDescription>Select a time</ResponsiveModalDescription>

        <div className="px-4 pt-4 pb-4">
          {isTouch ? (
            <div className="flex justify-center">
              <TimeWheels value={time} onChange={setTime} />
            </div>
          ) : (
            <Input
              type="time"
              aria-label="Time"
              step={300}
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="bg-background text-sm appearance-none [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
            />
          )}
        </div>

        <ResponsiveModalActions
          onRemove={onRemove && (() => { onRemove(); onClose() })}
          onCancel={onClose}
          onSet={() => { onConfirm(time); onClose() }}
        />
      </ResponsiveModalContent>
    </ResponsiveModal>
  )
}
