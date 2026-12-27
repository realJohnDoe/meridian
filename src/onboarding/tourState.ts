const TOUR_KEY = 'meridian.tourDone'
const OFFER_KEY = 'meridian.tutorialOfferAnswered'

const listeners = new Set<() => void>()

/** Notifies when either flag below is set, for `useSyncExternalStore`. */
export function subscribeOnboarding(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

// Unreadable storage counts as set, so a broken localStorage never nags.
function isSet(key: string): boolean {
  try { return !!localStorage.getItem(key) } catch { return true }
}

function mark(key: string): void {
  try { localStorage.setItem(key, '1') } catch { /* ignore */ }
  listeners.forEach(fn => fn())
}

export const isTourDone = (): boolean => isSet(TOUR_KEY)
export const markTourDone = (): void => mark(TOUR_KEY)

/** Whether the question "hide the Tutorial?" may still be asked: after the tour, until answered. */
export const isTutorialOfferDue = (): boolean => isTourDone() && !isSet(OFFER_KEY)
export const markTutorialOfferAnswered = (): void => mark(OFFER_KEY)
