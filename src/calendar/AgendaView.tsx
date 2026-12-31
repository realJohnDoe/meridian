import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { Occurrence, EditScope } from '@/types'

import { parseDateString } from '@/model'
import { useStore } from '@/store'
import { toggleOccDone, completeOverdueOccs, skipOverdueOccs, beginSwipeDelete } from '@/occurrenceActions'
import { VirtualRows } from '@/components/primitives/virtual-rows'
import AgendaHeaderRow from './AgendaHeaderRow'
import AgendaDividerRow from './AgendaDividerRow'
import AgendaDayHead from './AgendaDayHead'
import AgendaEmptyDayRow from './AgendaEmptyDayRow'
import AgendaRow from './AgendaRow'
import AgendaOverdueGroupRow from './AgendaOverdueGroupRow'
import AgendaLoadEarlierRow from './AgendaLoadEarlierRow'
import { computeAgendaScrollRestore, useSaveAgendaScroll, useAnchoredAgendaScroll } from './computeAgendaScrollRestore'
import { occRowKeyFor } from './agendaSections'
import { daySheets } from './agendaSheets'
import { useAgendaSections, estimateRow, type ExtraMetaProbe } from './useAgendaSections'
import { useVirtualFlip, FLIP_KEY_ATTR } from './useVirtualFlip'
import { useScrollabilityWarning } from './agendaScrollability'
import { cn } from '@/lib/cn'
import { useOverdueTickFocus } from './useOverdueTickFocus'
import { useToday, useOccPainter } from '@/hooks'
import { useNow } from './useNow'
import {
  useAgendaAnchor, useAgendaScrollTarget, setAgendaTopDate, markAgendaScrolled, toggleOverdueCollapsed,
  useAgendaLoadedChunks, growAgendaLoadedChunksForward, growAgendaLoadedChunksBackward,
} from './viewState'

// How close to the end of the loaded rows a scroll must come before it bumps
// the run forward by a chunk — "~1 viewport" in row-count terms, generous
// enough that overscan (8) and the newly-appended chunk's own rows land ahead
// of the user reaching the true end.
const GROW_FORWARD_ROWS = 12

// How many chunks growth nobody scrolled for may stretch the run to: ~16
// months of month headings overflows any screen. It stays short of
// MAX_LOADED_CHUNKS so that the scroll events a programmatic scroll fires still
// have room to grow without evicting the anchor.
const AUTO_LOAD_CHUNKS = 18

interface Props {
  onOpen: (occ: Occurrence, scope?: EditScope) => void
}

export default function AgendaView({ onOpen }: Props) {
  'use no memo' // TanStack Virtual's useVirtualizer() reads mutable internal
  // state (scroll offset, measured sizes) through imperative methods rather
  // than props/state the compiler can track — react-hooks/incompatible-library.
  // This component also drives a raw scroll listener off virtualizer.scrollOffset
  // directly (see updateTopDate below), which is exactly the pattern the rule
  // warns about. Opting out here only affects this function — AgendaRow,
  // useAgendaSections, and everything else still gets compiled/memoized normally.
  //
  // Note: the compiler already auto-skips memoizing this function because it
  // detects the incompatible library, so this directive doesn't change
  // compiled output — it just makes the opt-out explicit and future-proofs
  // against that auto-detection changing. The eslint warning itself is
  // silenced at its source below (see the disable comment on useVirtualizer).
  const today = useToday()
  // agendaAnchor centers the loaded run (see viewState.ts) — normally today,
  // but re-centered by a jump from Month/Day via the sidebar (a day outside
  // the loaded run otherwise wouldn't have a row at all).
  const anchorKey = useAgendaAnchor()
  const anchor = useMemo(() => parseDateString(anchorKey) ?? today, [anchorKey, today])
  const scrollTarget = useAgendaScrollTarget()

  // Today's occurrences (and any occurrence whose event-past/event-future
  // state is instant-sensitive, e.g. a cross-midnight timed duration) can
  // flip purely from the clock advancing, with no store change to trigger a
  // re-render — so useAgendaSections depends on this ticking value to stay
  // honestly sorted, at the cost of a full re-sort once a minute (measured
  // negligible even at ~455 sections; see occSort's decorate-sort-undecorate).
  const now = useNow(60_000)

  const { rows, goToRowIndex } = useAgendaSections(today, now, anchor)

  // The loaded run's current bounds (seeded by useAgendaSections' own call to
  // useAgendaLoadedRun above, so this is never null once rows exist). Backward
  // has no ceiling, so "Load earlier" stays available for as long as there is a
  // seeded run to extend.
  const loadedChunks = useAgendaLoadedChunks()
  const canLoadEarlier = loadedChunks !== null
  const handleLoadEarlier = useCallback(() => growAgendaLoadedChunksBackward(), [])

  // AgendaRow is memoized with React's default shallow compare, so these
  // handlers are genuinely part of its props comparison: an unstable reference
  // here would re-render every mounted row on every AgendaView render.
  // (Before row virtualization, DaySection's custom comparator ignored them
  // entirely, so instability was silently absorbed instead — the failure mode
  // has inverted, but useCallback is required either way.)
  // handleToggleDone is defined further down, once excludeFromAnchor exists.
  const handleSwipeDelete = useCallback((occ: Occurrence) => beginSwipeDelete(occ), [])

  // AgendaView owns its scroll container (scRef below), so the virtualizer reads
  // its own ref. The ref attaches during the layout phase before the
  // virtualizer's internal layout effect runs, so it connects synchronously on
  // first mount. Seed it with the prior scroll position (offset + measured
  // sizes), or with the target row's own offset when a scroll is pending — so
  // the first painted frame is already in the right place rather than at the
  // top of the list.
  const scRef = useRef<HTMLDivElement>(null)

  // The two things that decide whether a line carries a second line — and so
  // where its `meanwhile` lines sit — which the row list itself can't
  // carry: the painter's chip (a colorBy/vault-list preference) and the file's
  // backlinks. See agendaSections' ExtraMetaProbe for why this is a probe
  // rather than a field on the row, and estimateRow for what a miss costs.
  const painter = useOccPainter()
  const backlinks = useStore(s => s.backlinks)
  const extraMeta = useCallback<ExtraMetaProbe>(
    o => painter.hasChip(o) || (backlinks.get(o.entryKey)?.length ?? 0) > 0,
    [painter, backlinks],
  )

  const { initialOffset, initialMeasurementsCache } = computeAgendaScrollRestore(scrollTarget !== null, rows, goToRowIndex, extraMeta)

  // Counts *rows*, not sections. Section-granular virtualization mounted every
  // row a section owned the moment it entered the viewport, and the overdue
  // section pools every undone past task with no cap — on a large vault that
  // was thousands of AgendaRows (each with three touch listeners, two
  // store subscriptions and a backlink lookup) in one synchronous commit.
  // A row measuring differently from its estimate makes the virtualizer
  // rebuild its measurements from that row to the end of the loaded run, so
  // scroll cost tracks `count`, not the ~26 mounted rows (#1264). Two things
  // keep each rebuild cheap: getItemKey is stable (it is one of the
  // virtualizer's measurement deps, so a fresh closure made every render —
  // every scroll step — rebuild from row 0), and estimates are computed once
  // per row list rather than once per rebuild.
  const estimates = useMemo(() => rows.map(r => estimateRow(r, extraMeta)), [rows, extraMeta])
  const getItemKey = useCallback((i: number) => rows[i]!.key, [rows])

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's useVirtualizer() returns functions the compiler can't memoize safely; it correctly skips optimizing this component instead.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scRef.current,
    // `count` is rows.length, so the virtualizer only ever asks for i in range.
    estimateSize: i => estimates[i]!,
    getItemKey,
    overscan: 8,
    initialOffset,
    initialMeasurementsCache,
  })

  useSaveAgendaScroll(scRef, virtualizer)

  // Holds the day already on screen when `rows` is rebuilt by anything other
  // than a scroll — a vault's background sync landing, a filter toggle. See
  // the hook for why this corrects the offset rather than re-requesting a
  // scroll target.
  const { captureAnchor, anchorAt, excludeFromAnchor } = useAnchoredAgendaScroll(scRef, virtualizer, rows, scrollTarget !== null)

  // Checking a task off moves it from the active to the dimmed sort bucket
  // within its own day (occSort.ts), so its row lands lower in the same
  // section. Without excludeFromAnchor, useAnchoredAgendaScroll would find
  // that same row at its new position and re-pin the viewport there —
  // chasing the checked task down the screen instead of holding the day
  // section's top in place. See findAnchorIndex's own comment.
  const handleToggleDone = useCallback((occ: Occurrence) => {
    const key = occRowKeyFor(occ)
    if (key) excludeFromAnchor(key)
    toggleOccDone(occ)
  }, [excludeFromAnchor])

  const virtualItems = virtualizer.getVirtualItems()

  const noteOverdueTick = useOverdueTickFocus(scRef, rows, virtualizer, virtualItems)
  // `occ` is the row's own; `occs` are what the action covers.
  const leaveOverdue = useCallback((occ: Occurrence) => {
    const key = occRowKeyFor(occ)
    if (key) excludeFromAnchor(key)
    noteOverdueTick(occ)
  }, [excludeFromAnchor, noteOverdueTick])
  const handleOverdueDone = useCallback((occ: Occurrence, occs = [occ]) => {
    leaveOverdue(occ)
    completeOverdueOccs(occs)
  }, [leaveOverdue])
  const handleOverdueSkip = useCallback((occ: Occurrence, occs: Occurrence[]) => {
    leaveOverdue(occ)
    skipOverdueOccs(occs)
  }, [leaveOverdue])

  // The sheets glide with their rows, as whole boxes, so none tears.
  const sheets = daySheets(rows, virtualItems, virtualizer.measurementsCache)

  // Glide rows between positions when the list's contents change (a task
  // completed, deleted, re-sorted). Keyed on `rows` identity, so scrolling
  // — which shifts `start` as unmeasured rows get measured — doesn't animate.
  useVirtualFlip(scRef, [...virtualItems, ...sheets], rows, virtualizer.isScrolling)

  // Everything below — scrollToIndex, the seeded initial offset, the saved
  // offset, the scroll anchor — assumes scRef's element is the thing that
  // scrolls. When it isn't, all of them no-op silently against meaningless
  // numbers; see agendaScrollability.ts for why that assumption is stated here
  // rather than left implicit.
  useScrollabilityWarning(scRef, virtualizer.getTotalSize())

  // Feed the top-bar label: the date of the topmost visible row.
  // Derived from the virtualizer's range (platform-agnostic — works on mobile
  // where the old DOM scroll-query left the label stuck on "today").
  //
  // Reads virtualizer.scrollOffset/getVirtualItems() directly inside a raw
  // scroll listener rather than from the `virtualItems` returned by the last
  // render — that lagged the actual scroll position by a full render-hop,
  // stretched further under momentum (the same symptom traced on the month
  // carousel's swipe). The virtualizer updates those synchronously in its own
  // scroll handler, registered before this effect's listener (a layout effect
  // inside useVirtualizer runs before this passive effect in the same mount
  // commit), so by the time this listener runs on a later scroll event the
  // browser has already invoked the virtualizer's — same-target listeners
  // fire in registration order — and the values it reads are current.
  const lastTopRef = useRef<string | null>(null)
  const updateTopDate = useCallback(() => {
    const items = virtualizer.getVirtualItems()
    if (!items.length) return
    const offset = virtualizer.scrollOffset ?? 0
    const top = items.find(vi => vi.end > offset + 12) ?? items[0]!  // items.length checked above
    // `?? anchorKey` guards a stale `rows` capture: this listener closes over
    // the render's rows while the virtualizer's items may be newer. Overdue
    // rows carry todayKey (see agendaSections.ts), so the label reads "Today"
    // over that block without a special case here.
    const key = rows[top.index]?.dateKey ?? anchorKey
    if (key === lastTopRef.current) return
    lastTopRef.current = key
    setAgendaTopDate(key)
  }, [rows, anchorKey, virtualizer])

  // Forward growth: once the virtualizer's range comes within about a
  // viewport of the end of `rows`, widen the loaded run. Reads
  // getVirtualItems() fresh rather than closing over `virtualItems`, same
  // reasoning as updateTopDate above.
  //
  // `maxLast` is what stops it. An empty stretch adds only a month divider per
  // step, so the range can stay near the end however far the run reaches:
  // growth nobody scrolled for (the effect below) stops at AUTO_LOAD_CHUNKS. A
  // scroll toward the end has no bound — each one is the reader asking for
  // more.
  //
  // requestedFromRef guards against asking twice from the same run.
  const requestedFromRef = useRef<typeof loadedChunks>(null)
  const maybeGrowForward = useCallback((maxLast: number) => {
    if (!loadedChunks || requestedFromRef.current === loadedChunks || loadedChunks.last >= maxLast) return
    const items = virtualizer.getVirtualItems()
    if (!items.length) return
    const endIndex = items[items.length - 1]!.index
    if (endIndex < rows.length - GROW_FORWARD_ROWS) return
    requestedFromRef.current = loadedChunks
    growAgendaLoadedChunksForward(maxLast)
  }, [rows.length, loadedChunks, virtualizer])

  // A real scroll event is the authoritative moment to record where the
  // viewport is resting: virtualizer.scrollOffset is only current once the
  // browser has dispatched one, so capturing from a passive effect (which can
  // run before a programmatic scroll has been reflected) would bank a stale
  // position. Deliberately not folded into updateTopDate — that one also runs
  // from the mount/refresh effect below, where the offset isn't settled yet.
  const onScroll = useCallback(() => {
    updateTopDate()
    captureAnchor()
    // Forward only: trimming the past at the cap re-pins the viewport upward,
    // and that scroll must not load more in turn.
    if (virtualizer.scrollDirection === 'forward') maybeGrowForward(Infinity)
  }, [virtualizer, updateTopDate, captureAnchor, maybeGrowForward])

  useEffect(() => {
    const el = scRef.current
    if (!el) return
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [onScroll])

  // Covers what the scroll listener can't: the initial label on mount, and
  // keeping it correct if `today` flips at midnight (a PWA left open
  // overnight) or the top row shifts without a scroll (content edited). Also
  // covers forward growth for a loaded run that doesn't fill the viewport in
  // the first place (a sparse vault) — this re-runs whenever the run or `rows`
  // changes, including the changes growth itself causes.
  useEffect(() => {
    updateTopDate()
    if (loadedChunks) maybeGrowForward(loadedChunks.first + AUTO_LOAD_CHUNKS - 1)
  }, [updateTopDate, maybeGrowForward, loadedChunks])

  // Layout, not passive: a passive effect runs *after* the browser has painted
  // the committed frame, so the scroll was a visible correction — the agenda
  // showed wherever the list happened to start, then jumped. Running it in the
  // layout phase keeps it in the same frame as the commit.
  //
  // On mount this is now only a correction: computeAgendaScrollRestore already
  // seeded the virtualizer at the target row, and this fixes up the residual
  // error between the estimated row sizes it summed and the real measured
  // ones. The case it still carries on its own is the Today button (or a
  // sidebar jump) pressed while the agenda is already mounted, where there is
  // no new mount and therefore no initialOffset to seed.
  //
  // scrollToIndex, not a direct seeded scrollTop write: a version of this that
  // wrote scrollTop = offsetOfRow(...) directly (summing against either
  // calendarView.getState().agendaScrollMeasurements or
  // virtualizer.takeSnapshot()) shipped briefly and broke both the Today
  // button and the cold-start landing. Two distinct, compounding bugs, not
  // one:
  //   1. agendaScrollMeasurements is written only on unmount (see
  //      useSaveAgendaScroll below) — during a live session it is stale or
  //      empty, so the summed offset was reliably wrong. Repeated presses
  //      each summed against the same stale snapshot instead of converging,
  //      which read as drift that never settled.
  //   2. Even switched to virtualizer.takeSnapshot() (the virtualizer's own
  //      live cache — correct for *that* problem), a single bounded
  //      corrective rAF pass turned out not to be enough: if `rows` changes
  //      again before that frame (a background vault sync landing more
  //      content, which routinely happens within the first frame or two
  //      after a cold mount), this effect's own cleanup cancels the pending
  //      correction, and by then agendaScrollTarget has already cleared
  //      (markAgendaScrolled below), so nothing re-arms it.
  //      useAnchoredAgendaScroll's own "hold position" mechanism then takes
  //      over — from the *uncorrected* estimate this effect wrote, not the
  //      true target — landing on neither.
  // scrollToIndex sidesteps both: it drives virtual-core's own
  // reconcileScroll, which re-resolves the target from the index on every
  // frame until it is stable, so a `rows` change mid-reconciliation is
  // exactly the case it's built to survive. See
  // plans/agenda-quicknav-swipe.md's "PR 2 was reverted" note for the
  // measurement that made this not worth re-attempting: the direct-write
  // approach's own performance win, re-measured cleanly, was statistically
  // indistinguishable from this scrollToIndex baseline.
  useLayoutEffect(() => {
    if (!scrollTarget || goToRowIndex < 0 || !scRef.current) return
    // The anchor moves with every target (requestScrollToDate), so
    // goToRowIndex is the target's row — or the overdue block above today's.
    virtualizer.scrollToIndex(goToRowIndex, { align: 'start' })
    lastTopRef.current = scrollTarget
    // Record the landing spot directly rather than reading it back: the
    // scroll event this just triggered hasn't been dispatched yet, so
    // captureAnchor would still see the pre-scroll offset. This is also what
    // seeds the anchor on a cold start, before the user has scrolled at all —
    // which is exactly the case the startup drift showed up in.
    anchorAt(goToRowIndex, scrollTarget)
    markAgendaScrolled(scrollTarget)
  }, [scrollTarget, goToRowIndex, virtualizer, anchorAt])

  // Only while the scroller sits at its very top does "Load earlier" belong
  // on screen — otherwise, sitting above the scroll container (see
  // AgendaLoadEarlierRow's own note), it would stay pinned in view no matter
  // how far down the list the user has scrolled. virtualizer.scrollOffset is
  // read directly rather than cached in state: this component already
  // re-renders on every scroll (virtualItems above reads it fresh each time),
  // so there's nothing to gain from a second copy.
  const atTop = (virtualizer.scrollOffset ?? 0) <= 0

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      {canLoadEarlier && atTop && <AgendaLoadEarlierRow onClick={handleLoadEarlier} />}
      <div className="flex-1 min-h-0 overflow-y-auto [-webkit-overflow-scrolling:touch]" ref={scRef}>
        <VirtualRows
          className="px-2.5 pb-24 lg:max-w-3xl lg:mx-auto"
          virtualizer={virtualizer}
          rows={rows}
          underlay={sheets.map(s => (
            <div
              key={s.key}
              {...{ [FLIP_KEY_ATTR]: s.key }}
              className="absolute inset-x-0 top-0"
              style={{ height: s.size, translate: `0 ${s.start}px` }}
            >
              <div className={cn('absolute inset-x-0', s.isToday ? 'top-3 bottom-0.5 rounded-[min(1.625rem,8.4vw)] bg-card' : 'top-2 bottom-0 rounded-[min(1.25rem,6.4vw)] bg-day-sheet')} />
            </div>
          ))}
          renderRow={row => (
            // useVirtualFlip animates this inner element, never the positioned
            // one VirtualRows renders above: a WAAPI animation outranks inline
            // style, so gliding the outer div would override the virtualizer's
            // own translateY and stack every row at the top of the list.
            <div {...{ [FLIP_KEY_ATTR]: row.key }}>
              {row.kind === 'header' ? (
                <AgendaHeaderRow
                  label={row.label}
                  collapsed={row.collapsed}
                  count={row.count}
                  onToggle={() => toggleOverdueCollapsed(row.collapsed)}
                />
              ) : row.kind === 'month' || row.kind === 'week' ? (
                <AgendaDividerRow variant={row.kind} label={row.label} />
              ) : row.kind === 'day-head' ? (
                <AgendaDayHead date={row.date} isToday={row.isToday} />
              ) : row.kind === 'day-empty' ? (
                <AgendaEmptyDayRow isToday={row.isToday} hidden={row.hidden} />
              ) : row.kind === 'overdue-group' ? (
                // No `now`: an overdue group's representative is an undone task,
                // whose styling can't change from the clock alone.
                <AgendaOverdueGroupRow
                  occ={row.occ}
                  occs={row.occs}
                  oldest={row.oldest}
                  onOpen={onOpen}
                  onToggleDone={handleOverdueDone}
                  onSkipAll={handleOverdueSkip}
                  onSwipeDelete={handleSwipeDelete}
                />
              ) : (
                <AgendaRow
                  occ={row.occ}
                  // Only today's rows track the clock; every other row's
                  // event-past/event-future state can't change from the
                  // clock alone, and passing `now` would re-render them all
                  // once a minute for nothing.
                  now={row.isToday ? now : undefined}
                  showDate={row.showDate}
                  place={row.isToday ? 'today' : 'day'}
                  end={row.end}
                  onOpen={onOpen}
                  onToggleDone={handleToggleDone}
                  onSwipeDelete={handleSwipeDelete}
                />
              )}
            </div>
          )}
        />
      </div>
    </div>
  )
}
