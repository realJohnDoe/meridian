import { Flag } from 'lucide-react'
import {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalTitle,
  ResponsiveModalActions,
} from '@/pickers'
import { badgeVariants } from '@/components/primitives/badge'
import { PRIORITY_CLASS } from '@/components/primitives/occurrence-variants'
import { cn } from '@/lib/cn'
import type { Priority } from '@/types'

const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'high',   label: 'High'   },
  { value: 'medium', label: 'Medium' },
  { value: 'low',    label: 'Low'    },
]

interface Props {
  open: boolean
  value: Priority | null
  onSelect: (p: Priority | null) => void
  onClose: () => void
}

export default function PriorityDrawer({ open, value, onSelect, onClose }: Props) {
  return (
    <ResponsiveModal open={open} onOpenChange={(o) => !o && onClose()}>
      <ResponsiveModalContent>

        <ResponsiveModalTitle>Priority</ResponsiveModalTitle>

        <div className="flex gap-2 px-4 pt-4 pb-4">
          {PRIORITIES.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => { if (value !== p.value) onSelect(p.value); onClose() }}
              aria-pressed={value === p.value}
              className={cn(badgeVariants({ variant: 'chip' }), 'flex-1 justify-center', PRIORITY_CLASS[p.value])}
            >
              <Flag size={13} />
              {p.label}
            </button>
          ))}
        </div>

        {value && <ResponsiveModalActions onRemove={() => { onSelect(null); onClose() }} />}

      </ResponsiveModalContent>
    </ResponsiveModal>
  )
}
