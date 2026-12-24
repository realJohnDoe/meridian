/**
 * PROTOTYPE for #1620, throwaway: don't merge. Which look the app is drawn in.
 *
 * Off by default. Open `/?look=line` (or lists, color, best, today) once and a
 * switcher appears; the choice lasts for the tab. Styles: `lookPrototype.css`.
 */
import { useSyncExternalStore } from 'react'

const LOOKS = {
  today: [],
  line:  ['line'],
  lists: ['lists'],
  color: ['color'],
  best:  ['line', 'lists', 'color'],
} as const satisfies Record<string, readonly string[]>
export type Look = keyof typeof LOOKS
export const LOOK_IDS = Object.keys(LOOKS) as Look[]

const KEY = 'meridian.lookPrototype'
const listeners = new Set<() => void>()
const isLook = (v: string | null): v is Look => v !== null && v in LOOKS

let look: Look | null = null

export function setLook(next: Look) {
  look = next
  sessionStorage.setItem(KEY, next)
  // The stylesheet matches one word per motif: [data-look~="line"].
  document.documentElement.dataset.look = LOOKS[next].join(' ')
  listeners.forEach(l => l())
}

if (typeof window !== 'undefined') {
  const requested = new URLSearchParams(window.location.search).get('look') ?? sessionStorage.getItem(KEY)
  if (isLook(requested)) setLook(requested)
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** The chosen look, or null when the prototype was never switched on. */
export const useLook = () => useSyncExternalStore(subscribe, () => look)

/** Whether one motif is part of the chosen look. */
export function useMotif(motif: 'line' | 'lists' | 'color'): boolean {
  const current = useLook()
  return current !== null && (LOOKS[current] as readonly string[]).includes(motif)
}
