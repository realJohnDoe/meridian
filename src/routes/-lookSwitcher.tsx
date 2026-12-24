import { LOOK_IDS, setLook, useLook, type Look } from '@/lookPrototype'
import { cn } from '@/lib/cn'

const LABELS: Record<Look, string> = {
  today: 'Today', line: '1 Line', lists: '2 Lists', color: '3 Colour', best: 'Best',
}

/** PROTOTYPE for #1620, throwaway. Shown only after `?look=` was used. */
export function LookSwitcher() {
  const look = useLook()
  if (!look) return null
  return (
    <div
      data-look-switcher
      className="fixed bottom-24 left-1/2 z-critical flex -translate-x-1/2 gap-0.5 rounded-full bg-foreground p-1 text-xs font-medium whitespace-nowrap text-background shadow-lg"
    >
      {LOOK_IDS.map(id => (
        <button
          key={id}
          type="button"
          aria-pressed={id === look}
          onClick={() => setLook(id)}
          className={cn('rounded-full px-2.5 py-1.5', id === look && 'bg-background text-foreground')}
        >
          {LABELS[id]}
        </button>
      ))}
    </div>
  )
}
