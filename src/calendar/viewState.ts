import { createStore } from 'zustand/vanilla'
import { useStore as useZustandStore } from 'zustand/react'
import { startOfToday, addDays, differenceInCalendarDays } from 'date-fns'
import type { VirtualItem } from '@tanstack/react-virtual'
import { fmtISO, parseDateString, weekStartsOn } from '@/model'
import { useStore } from '@/store'
import type { EntryKey } from '@/fileIO'
import { resetAll as resetExpansionCaches } from './expansionCaches'
import { weekStartFor } from './weekRange'
import { chunkIndexFor } from './agendaChunks'

interface CalendarViewState {
  /**
   * Scroll position snapshot so AgendaView restores it across remounts (e.g.
   * navigating to month/day and back) instead of resetting to the top. Written
   * on unmount, read to seed the virtualizer's initial* options on the next
   * mount — see computeAgendaScrollRestore/useSaveAgendaScroll and
   * resetCalendarOnVaultChange (cleared on vault change, since a snapshot from a
   * different vault's agenda is meaningless).
   */
  agendaScrollOffset: number
  agendaScrollMeasurements: VirtualItem[]
  /** The same for the undated lists (Unscheduled Tasks, Notes), plus whether their Done group was open. */
  undatedLists: Partial<Record<'task' | 'note', { offset: number; measurements: VirtualItem[]; doneOpen: boolean }>>
  /**
   * `YYYY-MM` of the month the swipe carousel is settling toward, set on
   * touchend so the topbar label updates immediately instead of waiting for
   * the gesture to fully settle and the route to commit. Null once the route
   * is authoritative again (see MonthView's month-change effect).
   */
  monthPreview: string | null
  /** `YYYY-MM-DD` of the date the day-view swipe carousel is settling toward — same shape as monthPreview. */
  dayPreview: string | null
  /** `YYYY-MM-DD` of the first day the week-view swipe carousel is settling toward — same shape as monthPreview/dayPreview. */
  weekPreview: string | null
  /**
   * ISO date (`YYYY-MM-DD`) AgendaView's expansion window is centered on —
   * `[agendaAnchor - 365d, agendaAnchor + 90d]`, see useAgendaSections.
   * Defaults to today and only moves on an explicit jump (requestScrollToDate),
   * so an ordinary scroll or remount never shifts it — the window has to stay
   * stable while mounted, or rows would shuffle out from under the scroll
   * position. Read by AgendaView on every render, unlike agendaScrollTarget
   * below, which is consumed once.
   */
  agendaAnchor: string
  /**
   * ISO date (`YYYY-MM-DD`) AgendaView should scroll to on its next render,
   * then clear back to null. Always set together with agendaAnchor (see
   * requestScrollToDate) so the target's row exists in the freshly-centered
   * window by the time the scroll fires.
   *
   * **Starts at today, not null.** Landing on today is what the agenda should
   * do the first time it mounts in a session; null meant "no target", which
   * sent computeAgendaScrollRestore down its `agendaScrollOffset` branch — and that
   * is 0 on a cold start, i.e. the top of the ~455-day window, about ten
   * screens above today. The correct target used to arrive only when
   * `onVaultChanged` fired, which on a GitHub vault is behind an OAuth token
   * refresh and two API round trips: the reported "up to a second before it
   * scrolls to today". Defaulting it here makes the first painted frame right
   * without waiting to be told.
   *
   * Offset 0 is not a restored scroll position, it is the *absence* of one —
   * nothing is lost by preferring today for that case. Within a session
   * `markAgendaScrolled` clears this back to null on the first scroll, so
   * ordinary remounts still restore the saved offset exactly as before.
   */
  agendaScrollTarget: string | null
  /** ISO date string of the topmost visible day in the agenda view. */
  agendaTopDate: string | null
  /**
   * The agenda's currently loaded chunk-index range (see
   * `calendar/agendaChunks.ts`'s `CHUNK_DAYS`/`chunkIndexFor`) — first paint
   * loads only three chunks around `agendaAnchor`, and the run then grows
   * incrementally: forward as the user scrolls near the end of the loaded
   * rows, backward on the explicit "Load earlier" action. See
   * `useAgendaLoadedRun`, `growAgendaLoadedChunksForward/Backward` below.
   *
   * `null` means "not yet seeded" — the state a fresh session starts in and
   * the state `requestScrollToDate` resets it back to (the anchor moved, so
   * the old run is centered on the wrong day). `useAgendaLoadedRun` is the
   * only thing that turns a null back into a real range, seeding it around
   * whatever anchor it is next called with.
   */
  agendaLoadedChunks: { first: number; last: number } | null
  /**
   * Whether the agenda's overdue section is collapsed to just its header row.
   * `null` means "no explicit choice yet" — see `useOverdueCollapsed` below
   * for how that resolves to a default.
   *
   * Scroll-to-today already targets the overdue section when there is one
   * (see agendaSections.ts's `preferOverdue`), so "scroll to today" means
   * "scroll to overdue, with Today directly below it" — and with a small
   * backlog, showing that work is the point of opening the app. Past
   * `OVERDUE_AUTO_COLLAPSE_THRESHOLD` groups, though, that same default would
   * bury Today under a wall of unfinished tasks (row-level virtualization
   * keeps that cheap to *render*, but not to *scroll past*), so the default
   * flips to collapsed instead — the header still carries a count and a
   * toggle for anyone who wants the detail back.
   *
   * An explicit tap of that toggle (`toggleOverdueCollapsed`) always wins over
   * the count-based default, for the rest of the session, whichever way it
   * goes — this is view-ephemeral like the rest of this store, so a reload
   * starts back at `null`.
   */
  overdueCollapsed: boolean | null
  /**
   * ISO date (`YYYY-MM-DD`) of the day last focused across the calendar
   * views. Day/Week/Month carry the selected day in their own `$date` route
   * param — the URL owns it there, and each route only mirrors it here on
   * change. Agenda has no such param (its selected day is the top of its
   * scroll position, too live to route), so there the store owns it, via
   * `setAgendaTopDate`/`markAgendaScrolled`. Only one calendar view is
   * mounted at a time, so the two never race. Read by the sidebar so
   * switching between Agenda/Month/Week/Day lands on this day instead of
   * resetting to today.
   */
  currentDate: string
  /**
   * Whether the topbar's quick-nav panel (the month strip on month view, a
   * dotted mini month grid on day/week/agenda) is open. One flag for every
   * view rather than one per view: only one calendar view is ever mounted at
   * a time, and `_app.tsx` closes this on a view change so a panel opened on
   * one view never reappears already-open on another.
   */
  quickNavOpen: boolean
  /**
   * `YYYY-MM-DD` the day/week route should show *instead of* its own route
   * param, while the quick-nav mini month grid (`MiniMonth`) is being swiped
   * — set on preview (the swipe's target locking in, mid-gesture), read by
   * `_app.day.$date.tsx`/`_app.week.$date.tsx` in place of their `date`
   * route param, and cleared once the real navigation (fired on commit, see
   * `MiniMonth`'s `onBrowseMonth`) lands and the route param catches up to
   * match it.
   *
   * This exists so browsing months in the quick-nav panel can still make the
   * day/week view behind it track the gesture live, *without* paying for a
   * real route navigation (TanStack Router matching, a full `_app` re-render)
   * on every swipe frame — mid-drag work is exactly what routing that eagerly
   * used to freeze. `DayPane`/`WeekPane` mounting a fresh centre pane here is
   * cheap regardless of *why* the date prop changed (see their own `live`
   * prop), so overriding it this way costs nothing extra once the route
   * genuinely commits.
   *
   * Already the final value each route wants — the day route uses it as-is,
   * the week route's own view-specific transform (`WeekSpan.landingInMonth`)
   * is applied by whoever writes this (see `_app.tsx`'s `onBrowseMonthPreview`
   * wiring), not by the reader, so day and week never have to agree on one
   * shared interpretation of "the browsed date."
   */
  quickNavBrowsePreview: string | null
  /** The entry whose cards light up for a moment — see `flashEntry`. */
  flashKey: EntryKey | null
}

/** Calendar-view-local ephemeral state — scroll position, carousel previews.
 * Not persisted; meaningless outside the calendar views, so it lives here
 * rather than in the app-global store (src/store.ts). */
export const calendarView = createStore<CalendarViewState>(() => ({
  agendaScrollOffset: 0,
  agendaScrollMeasurements: [],
  undatedLists: {},
  monthPreview: null,
  dayPreview: null,
  weekPreview: null,
  agendaAnchor: fmtISO(startOfToday()),
  agendaScrollTarget: fmtISO(startOfToday()),
  agendaTopDate: null,
  agendaLoadedChunks: null,
  overdueCollapsed: null,
  currentDate: fmtISO(startOfToday()),
  quickNavOpen: false,
  quickNavBrowsePreview: null,
  flashKey: null,
}))

export function resetCalendarViewState(): void {
  // currentDate/agendaAnchor/agendaScrollTarget are recomputed rather than
  // taken from the frozen initial snapshot — getInitialState() captured "today"
  // at module load, which can be stale by the time a long-lived tab switches
  // vaults.
  const today = fmtISO(startOfToday())
  calendarView.setState(
    { ...calendarView.getInitialState(), currentDate: today, agendaAnchor: today, agendaScrollTarget: today },
    true,
  )
}

/**
 * Drops every piece of calendar-view state that belongs to the vault that
 * just deactivated — cached occurrence expansions, cached agenda sections,
 * and the view-local scroll/preview state. Call once on vault change; nothing
 * else needs to hand-enumerate these.
 *
 * Call this only when the vault's *content* was actually replaced — see
 * `VaultChange.contentReplaced` in storage/vaultRegistry.ts. The cache-first
 * restore path re-activates the vault already on screen, where these caches are
 * still valid and rebuilding them costs a full re-expansion on the critical
 * path to the agenda's first frame.
 *
 * No separate requestScrollToToday() call is needed after this: agendaScrollTarget
 * resets to today along with everything else (see resetCalendarViewState), which
 * is exactly what a vault change wants.
 */
export function resetCalendarOnVaultChange(): void {
  resetExpansionCaches()
  resetCalendarViewState()
}

export function useMonthPreview(): string | null {
  return useZustandStore(calendarView, s => s.monthPreview)
}

export function useDayPreview(): string | null {
  return useZustandStore(calendarView, s => s.dayPreview)
}

export function useWeekPreview(): string | null {
  return useZustandStore(calendarView, s => s.weekPreview)
}

export function setMonthPreview(key: string | null): void {
  calendarView.setState({ monthPreview: key })
}

export function setDayPreview(key: string | null): void {
  calendarView.setState({ dayPreview: key })
}

export function setWeekPreview(key: string | null): void {
  calendarView.setState({ weekPreview: key })
}

export function useAgendaAnchor(): string {
  return useZustandStore(calendarView, s => s.agendaAnchor)
}

export function useAgendaScrollTarget(): string | null {
  return useZustandStore(calendarView, s => s.agendaScrollTarget)
}

export function useAgendaTopDate(): string | null {
  return useZustandStore(calendarView, s => s.agendaTopDate)
}

/** The cap on the agenda's loaded run, ≈ 21 months of chunks. Chunks scrolled
 * past are kept (re-expanding and the scrollbar jump that would follow are
 * both worse than holding them), so this is what keeps a very long session
 * from accumulating an unbounded number of them — grow past it and the
 * opposite end is trimmed by the same amount. See
 * growAgendaLoadedChunksForward/Backward below. */
export const MAX_LOADED_CHUNKS = 24

export function useAgendaLoadedChunks(): { first: number; last: number } | null {
  return useZustandStore(calendarView, s => s.agendaLoadedChunks)
}

/**
 * The agenda's loaded chunk-index range, seeding it around `anchor` the first
 * time this is called after it was reset to null (a fresh session, or the
 * reseed `requestScrollToDate`/`resetCalendarViewState` trigger) — the chunk
 * containing `anchor` plus one on each side, three chunks in all.
 *
 * A render-phase read+write, same reasoning as useAgendaChunks.ts's own
 * render-phase cache writes: `calendarView`'s state only ever transitions
 * null → a range once per reseed, so repeating this call (StrictMode's double
 * render) or skipping a redundant one (memoization) can't produce a wrong
 * value. Must run before `agendaChunkRun` — see useAgendaSections.ts.
 */
export function useAgendaLoadedRun(anchor: Date, ws: 0 | 1 | 6): { first: number; last: number } {
  const current = useZustandStore(calendarView, s => s.agendaLoadedChunks)
  if (current) return current
  const anchorChunk = chunkIndexFor(anchor, ws)
  const seeded = { first: anchorChunk - 1, last: anchorChunk + 1 }
  calendarView.setState({ agendaLoadedChunks: seeded })
  return seeded
}

/**
 * Bumps the loaded run's forward edge by one chunk — AgendaView calls this as
 * the virtualizer's range nears the end of `rows`. No-ops once `last` reaches
 * `maxLast` (see agendaChunks.ts's `maxLoadableChunk`) or before the run has
 * been seeded at all.
 *
 * Growing past MAX_LOADED_CHUNKS trims the *opposite* (past) edge by the same
 * amount — never the edge that just grew, which is the one the user is
 * scrolled toward.
 */
export function growAgendaLoadedChunksForward(maxLast: number): void {
  const current = calendarView.getState().agendaLoadedChunks
  if (!current || current.last >= maxLast) return
  let { first, last } = current
  last += 1
  const span = last - first + 1
  if (span > MAX_LOADED_CHUNKS) first += span - MAX_LOADED_CHUNKS
  calendarView.setState({ agendaLoadedChunks: { first, last } })
}

/**
 * Bumps the loaded run's backward edge by one chunk — the "Load earlier"
 * control's click handler. No-ops only before the run has been seeded.
 * Mirrors growAgendaLoadedChunksForward, trimming the future edge instead
 * when the cap is exceeded.
 *
 * Takes no floor, unlike its forward twin: the past is reachable without
 * limit, one press at a time. See agendaChunks.ts's EXPAND_FUTURE_DAYS for why
 * only the automatic direction needs a stop.
 *
 * Needs no scroll compensation of its own: prepending a chunk changes
 * `rows`' identity, which useAnchoredAgendaScroll (computeAgendaScrollRestore.ts)
 * already reacts to for the same reason a background sync landing rows above
 * the viewport does — nothing here has to know that.
 */
export function growAgendaLoadedChunksBackward(): void {
  const current = calendarView.getState().agendaLoadedChunks
  if (!current) return
  let { first, last } = current
  first -= 1
  const span = last - first + 1
  if (span > MAX_LOADED_CHUNKS) last -= span - MAX_LOADED_CHUNKS
  calendarView.setState({ agendaLoadedChunks: { first, last } })
}

export function useCurrentDate(): string {
  return useZustandStore(calendarView, s => s.currentDate)
}

export function getCurrentDate(): string {
  return calendarView.getState().currentDate
}

/**
 * Small backlogs are worth seeing on open; past this many overdue groups the
 * unstated default flips to collapsed instead — see `overdueCollapsed`'s own
 * doc comment above. Not exported: nothing outside `useOverdueCollapsed`
 * needs the number itself, just the behavior it produces.
 */
const OVERDUE_AUTO_COLLAPSE_THRESHOLD = 3

/**
 * The overdue section's effective collapsed state: the user's own toggle if
 * they've made one this session, else the count-based default. `groupCount`
 * is `pool.groups.length` — the number of overdue *series*, matching what the
 * header's own count badge shows (see useAgendaSections.ts).
 */
export function useOverdueCollapsed(groupCount: number): boolean {
  const override = useZustandStore(calendarView, s => s.overdueCollapsed)
  return override ?? groupCount > OVERDUE_AUTO_COLLAPSE_THRESHOLD
}

/** `collapsed` is the section's current *effective* state (AgendaRow's own
 * `collapsed`, as rendered) — this records the flip as an explicit override,
 * regardless of whether that state came from the user or the count-based
 * default. */
export function toggleOverdueCollapsed(collapsed: boolean): void {
  calendarView.setState({ overdueCollapsed: !collapsed })
}

export function useQuickNavOpen(): boolean {
  return useZustandStore(calendarView, s => s.quickNavOpen)
}

export function toggleQuickNav(): void {
  calendarView.setState(s => ({ quickNavOpen: !s.quickNavOpen }))
}

/**
 * Idempotent — safe to call on every view change whether or not the panel is
 * open. Also clears quickNavBrowsePreview: `_app.tsx` already calls this on
 * every `viewKind` change (not just an explicit close), which is what makes
 * it the one safe place to guarantee a preview from the panel on the
 * *previous* view can never leak into the next one's route file.
 */
export function closeQuickNav(): void {
  calendarView.setState({ quickNavOpen: false, quickNavBrowsePreview: null })
}

export function useQuickNavBrowsePreview(): string | null {
  return useZustandStore(calendarView, s => s.quickNavBrowsePreview)
}

export function setQuickNavBrowsePreview(key: string | null): void {
  calendarView.setState({ quickNavBrowsePreview: key })
}

/**
 * Flags AgendaView to re-center its window on `dateKey` and scroll there on
 * its next render, then clear the pending target — used for jumps to a day
 * that may fall outside the default window (e.g. arriving from a Month/Day
 * view that had paged far from today; see Sidebar's Agenda nav item).
 *
 * When the target's chunk lies outside the loaded run, clears
 * `agendaLoadedChunks` back to null along with the anchor: the run is centered
 * on the *old* anchor, and a jump needs it reseeded around the new one rather
 * than widened to cover both — see `useAgendaLoadedRun`. When the target is
 * already inside the run its row exists, so only the scroll target is set:
 * leaving the anchor and run alone keeps the chunk and sections caches valid
 * (a reseed would re-expand and re-section with no data change). Consequence:
 * the anchor's forced empty-day section isn't moved to such a target, matching
 * what scrolling there by hand shows.
 */
export function requestScrollToDate(dateKey: string): void {
  const { agendaLoadedChunks: run } = calendarView.getState()
  if (run) {
    const date = parseDateString(dateKey)
    const chunk = date && chunkIndexFor(date, weekStartsOn(useStore.getState().localePrefs))
    if (chunk !== null && chunk >= run.first && chunk <= run.last) {
      calendarView.setState({ agendaScrollTarget: dateKey })
      return
    }
  }
  calendarView.setState({ agendaAnchor: dateKey, agendaScrollTarget: dateKey, agendaLoadedChunks: null })
}

/** Flags AgendaView to scroll to today on its next render. */
export function requestScrollToToday(): void {
  requestScrollToDate(fmtISO(startOfToday()))
}

export function setAgendaTopDate(key: string): void {
  calendarView.setState({ agendaTopDate: key, currentDate: key })
}

/** Mirrors a calendar route's `$date` param — see `currentDate`'s doc comment. */
export function setCurrentDate(dateKey: string): void {
  calendarView.setState({ currentDate: dateKey })
}

/**
 * The date in `monthKey`'s month (any `YYYY-MM…` key) with `reference`'s
 * day-of-month, clamped to that month's last day — paging from Sep 8 to
 * October lands on Oct 8; Jan 31 to February lands on Feb 28.
 */
export function monthDayKeptDate(monthKey: string, reference: string): string {
  const [y = NaN, m = NaN] = monthKey.split('-').map(Number)
  const day = Math.min(Number(reference.slice(8, 10)), new Date(y, m, 0).getDate())
  return `${monthKey.slice(0, 7)}-${String(day).padStart(2, '0')}`
}

/**
 * The date, within the week containing `dateKey`, that falls on the same
 * weekday as `reference` — paging from Wed Aug 12 to the next week lands on
 * Wed Aug 19. `dateKey` is any date within the target week, not necessarily
 * its start; normalization happens here via `ws`.
 */
export function weekdayKeptDate(dateKey: string, reference: string, ws: 0 | 1 | 6): string {
  const [ny = NaN, nm = NaN, nd = NaN] = dateKey.split('-').map(Number)
  const newWeekStart = weekStartFor(new Date(ny, nm - 1, nd), ws)

  const [cy = NaN, cm = NaN, cd = NaN] = reference.split('-').map(Number)
  const referenceDateObj = new Date(cy, cm - 1, cd)
  const offsetDays = differenceInCalendarDays(referenceDateObj, weekStartFor(referenceDateObj, ws))

  return fmtISO(addDays(newWeekStart, offsetDays))
}

/** Clears the pending scroll target and records the date scrolled to, in one
 * write — splitting this into two setState calls would notify subscribers
 * twice, flashing the stale top date before it settles. Does not touch
 * agendaAnchor: it was already set to this date by whatever requested the
 * scroll (requestScrollToDate/requestScrollToToday). */
export function markAgendaScrolled(topDate: string): void {
  calendarView.setState({ agendaScrollTarget: null, agendaTopDate: topDate, currentDate: topDate })
}

const FLASH_MS = 2000
let _flashTimer: ReturnType<typeof setTimeout> | undefined

/** Light up an entry's cards for a moment, so one that just appeared is easy to spot. */
export function flashEntry(key: EntryKey): void {
  clearTimeout(_flashTimer)
  calendarView.setState({ flashKey: key })
  _flashTimer = setTimeout(() => { calendarView.setState({ flashKey: null }) }, FLASH_MS)
}

/** The class that lights up a card of `key` while `flashEntry` asks for it. */
export function useFlashClass(key: EntryKey): string | undefined {
  // Lasts FLASH_MS; `flash` is in index.css.
  return useZustandStore(calendarView, s => s.flashKey === key) ? 'animate-[flash_2s_ease-in]' : undefined
}
