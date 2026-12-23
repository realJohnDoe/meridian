import { useMatch } from '@tanstack/react-router'
import type { ViewChrome } from './-viewChrome'

// Module constants: `newEntrySeed` feeds a useCallback in -searchBar.tsx whose
// identity has to stay stable.
const UNSCHEDULED = { label: 'Unscheduled Tasks', newEntrySeed: { itemType: 'task', date: null } } as const
const NOTES       = { label: 'Notes', newEntrySeed: { itemType: 'note' } } as const

/**
 * Unscheduled Tasks and Notes share one answer to `ViewChrome`: a fixed label,
 * what a new entry starts as, and nothing else. All three nulls are load-bearing — between them they are the
 * entire reason these two views get no prev/next chevrons, no Today button,
 * no quick-nav panel (neither the mobile inline card nor the desktop popover)
 * and no swipe-to-toggle gesture, without `_app.tsx` naming either route.
 */
export function useListChrome(): ViewChrome | null {
  const unscheduledMatch = useMatch({ from: '/_app/unscheduled', shouldThrow: false })
  const notesMatch = useMatch({ from: '/_app/notes', shouldThrow: false })

  const list = unscheduledMatch ? UNSCHEDULED : notesMatch ? NOTES : null
  if (list === null) return null

  return { kind: 'list', name: list.label, ...list, paging: null, onToday: null, quickNav: null }
}
