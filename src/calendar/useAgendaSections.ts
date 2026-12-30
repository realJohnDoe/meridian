import { useEffect, useState } from 'react'
import { useStore } from '@/store'
import { weekStartsOn } from '@/model'
import { agendaChunkRun } from './agendaChunks'
import { useAgendaChunks } from './useAgendaChunks'
import { useCalendarFilter } from './useCalendarFilter'
import { useOverdueCollapsed, useAgendaLoadedRun } from './viewState'
import {
  computeAgendaSections,
  type AgendaRow,
} from './agendaSections'
import { computeOverduePool, warmOverduePool, type OverdueGroup } from './overduePool'
import { SECTIONS_CACHE_KEY, sectionsCacheSlot, overduePoolSlot } from './expansionCaches'

/** The overdue groups while the cold-start pool is still pending — a stable
 * reference, so computeAgendaSections never mistakes it for a computed pool
 * (it reuses the built overdue section on `groups` identity). */
const POOL_PENDING: OverdueGroup[] = []

export type { AgendaRow } from './agendaSections'
export { estimateRow, type ExtraMetaProbe } from './agendaRowHeights'

// The agenda is a singleton view (only one instance mounted at a time), so a
// single cache slot each for the grouped/sorted sections and the overdue pool
// — unlike useExpandWithMultiday's per-window map, which has to serve several
// concurrent callers (month's three filled panes, day's carousel) — is enough here.
// Both slots now live in expansionCaches.ts, alongside every other
// module-level cache in calendar/, so vault-change reset is one call
// (resetAll) instead of one hand-wired reset per cache — see that file's own
// doc comment.
/**
 * The agenda's data pipeline: expand occurrences chunk by chunk over the
 * agenda's loaded run (agendaChunks.ts), then — per chunk — group by day,
 * filter, sort and flatten into virtualizable rows, and finally concatenate
 * the chunks into one ordered list carrying
 * month/week divider rows, each day's own occurrence rows (badged on the
 * first), and the overdue toggle spliced in at the today/future boundary.
 *
 * Both stages are chunked on the same absolute grid, which is what makes a
 * change cost work proportional to the chunks it touched rather than to the
 * whole loaded run — including the incremental load-more itself (AgendaView's
 * scroll-driven growth and its "Load earlier" control, see viewState.ts's
 * useAgendaLoadedRun), which costs exactly the one chunk it adds.
 *
 * Sections remain the *cache* unit inside a chunk — that's what makes a single
 * toggle rebuild one day instead of one chunk — but they aren't what
 * AgendaView virtualizes. It counts `rows`, so an unbounded section (notably
 * overdue) can't mount thousands of components at once.
 *
 * Pulled out of AgendaView so this derivation — pure of the virtualizer, the
 * scroll listener, and the scroll-to-today effect — can be cached normally.
 * AgendaView itself carries a `'use no memo'` opt-out because of its
 * useVirtualizer() usage; that opt-out no longer reaches this logic.
 *
 * The grouping/sorting cache lives in the module-level `sectionsCacheSlot`
 * above, not component state: computeAgendaSections returns `prev` by
 * reference whenever nothing changed, and storing that at module scope means
 * remounting AgendaView (leaving and returning to the agenda, or a cold
 * start) reuses the prior grouping/sort instead of paying for it again from
 * scratch — component state would otherwise reset to null on every remount.
 *
 * The calendar filter is applied per day inside computeAgendaSections rather
 * than up front via useFilteredOccs: filtering the whole array first would
 * re-derive every day's membership on each toggle, which is exactly what the
 * cache exists to avoid. What the caches key on is `filterKey`, a serializable
 * description of the filter's state — not the callback's identity; see
 * useCalendarFilter.
 *
 * `today` and `now` are passed in rather than read here via useToday/useNow,
 * since AgendaView needs both for its own scroll-to-today and per-row
 * live-repaint logic too — one ticking source shared by both, not two.
 *
 * `anchor` defaults to `today` and centers the loaded run — see
 * calendar/viewState.ts's agendaAnchor for why AgendaView passes something
 * else after a jump from Month/Day.
 *
 * The overdue block is *not* derived from that run: it runs its own expansion
 * over a filtered item set and the full overdue lookback (see overduePool.ts),
 * so the two are invalidated independently and the agenda's window no longer
 * has to reach a year back on the overdue section's behalf.
 */
export function useAgendaSections(
  today: Date,
  now: Date,
  anchor: Date = today,
): { rows: AgendaRow[]; goToRowIndex: number } {
  const items = useStore(s => s.items)
  const entries = useStore(s => s.entries)
  const roots = useStore(s => s.roots)
  const ws = weekStartsOn(useStore(s => s.localePrefs))

  // The loaded run: a small seed around `anchor` at first, then whatever
  // AgendaView's scroll/"Load earlier" growth has widened it to (see
  // viewState.ts's useAgendaLoadedRun). One run of chunk indices, expanded and
  // walked: the sectioning stage walks exactly the chunks handed to it, so
  // the old "the expansion window must cover the render walk" relationship
  // can't be got wrong any more.
  const loadedRun = useAgendaLoadedRun(anchor, ws)
  const chunkOccs = useAgendaChunks(items, roots, agendaChunkRun(loadedRun), ws)
  const { filterOccs, filterKey } = useCalendarFilter()

  // The pool's *first* computation — a cold start, or the first agenda mount
  // after a vault change — is one expansion of every undone task over the
  // whole overdue lookback, and nothing but the overdue block itself reads it.
  // So it waits until after first paint: the agenda paints its day rows with
  // no overdue block, and the block lands from an idle callback (measured
  // 1.7 s of a 4.5 s cold start at 10 000 files). Every later computation
  // reuses or rebuilds from a warm cache, so it stays synchronous.
  //
  // Landing late is safe for the scroll position: the block splices in
  // directly above today's first row, which is where the cold start rested,
  // and useAnchoredAgendaScroll keeps it in view rather than pushing it above
  // the viewport — see its own note on a block arriving above the anchor.
  //
  // State rather than a read of overduePoolSlot alone, so the re-render that
  // picks the pool up is React's to schedule (and the compiler's to see).
  const cachedPool = overduePoolSlot.get(SECTIONS_CACHE_KEY) ?? null
  const [poolPending, setPoolPending] = useState(cachedPool === null)
  useEffect(() => {
    if (!poolPending) return
    // Restarts on an edit mid-sweep (new entries/roots); the cleanup cancels
    // the old sweep so it can't write into a slot resetAll() has cleared.
    return warmOverduePool(overduePoolSlot.get(SECTIONS_CACHE_KEY) ?? null, entries, roots, today, cache => {
      overduePoolSlot.set(SECTIONS_CACHE_KEY, cache)
      setPoolPending(false)
    })
  }, [poolPending, entries, roots, today])

  const pool = poolPending ? null : computeOverduePool(cachedPool, entries, roots, today, filterOccs, filterKey)
  if (pool && pool !== cachedPool) {
    overduePoolSlot.set(SECTIONS_CACHE_KEY, pool)
  }
  const overdueGroups = pool?.groups ?? POOL_PENDING

  // Needs the group count for its count-based default, so this reads after
  // the pool above rather than alongside filterOccs/filterKey.
  const overdueCollapsed = useOverdueCollapsed(overdueGroups.length)

  // now ticks once a minute (see useNow), but a remounted AgendaView
  // allocates a fresh Date even within the same tick — bucket to that same
  // granularity before it reaches computeAgendaSections' exact-match check,
  // so a remount within the same minute still hits the fully-cached fast
  // path instead of missing on nowMs alone.
  const nowBucket = new Date(Math.floor(now.getTime() / 60_000) * 60_000)

  const cached = sectionsCacheSlot.get(SECTIONS_CACHE_KEY) ?? null
  const next = computeAgendaSections(cached, chunkOccs, overdueGroups, today, nowBucket, filterOccs, filterKey, anchor, overdueCollapsed, ws)
  if (next !== cached) {
    sectionsCacheSlot.set(SECTIONS_CACHE_KEY, next)
  }

  return { rows: next.rows, goToRowIndex: next.goToRowIndex }
}
