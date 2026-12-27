// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { DAY_HEADING_FORMAT } from './calendarLocale'
import AgendaView from './AgendaView'
import { setupStore, installFakePersistence, seedStore, makeOcc, makeSeries, makeRoots, testKey, TEST_VAULT } from '@/test-utils'
import { fmtISO } from '@/model'
import { addDays } from '@/format'
import { useStore } from '@/store'
import { calendarView, resetCalendarOnVaultChange, requestScrollToToday, requestScrollToDate, MAX_LOADED_CHUNKS } from './viewState'
import { chunkIndexFor } from './agendaChunks'
import type { Occurrence } from '@/types'

setupStore()
installFakePersistence()

/**
 * Pin the clock (see FIXED_NOW below for what depended on it).
 *
 * **Registered here, first, on purpose.** Vitest runs `beforeEach` hooks in
 * registration order, and the DOM-measurement shims further down assume they
 * are installing over a component that will render against the pinned date —
 * moving this hook below them puts five tests back in the red. `today` is a
 * module constant rather than a live read for the same reason: it is evaluated
 * at import, long before any hook runs, so pinning only the fake clock would
 * leave the fixtures and the agenda disagreeing about what day it is.
 *
 * `shouldAdvanceTime` keeps the timer behaviour the tests below rely on; the
 * incremental-loading block advances timers itself and re-calls these
 * harmlessly for its own sake.
 */
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.setSystemTime(FIXED_NOW)
})
afterEach(() => { vi.useRealTimers() })

/**
 * The overdue section only ships expanded by default below
 * viewState.ts's OVERDUE_AUTO_COLLAPSE_THRESHOLD — most fixtures in this file
 * use far more than that to exercise scroll/virtualization behavior, so they
 * force it open explicitly rather than relying on the count-based default.
 */
const collapseOverdue = () => { calendarView.setState({ overdueCollapsed: true }) }
const expandOverdue = () => { calendarView.setState({ overdueCollapsed: false }) }

/**
 * A loaded-run seed wide enough to cover every fixture in this file (the
 * 500-occurrence overdue stress test back to -300 days, upcoming() out to
 * +79, pastEvents()/overdue() back to -121) regardless of the runtime's
 * locale week-start — most of these tests are about virtualization and
 * scroll-anchoring, predating incremental loading, and would otherwise need
 * to reason about exactly which chunks the small real first-paint seed
 * loads. Tests about the loaded run itself reset `agendaLoadedChunks` back to
 * null before rendering, to get the real seed.
 */
function wideLoadedRange(anchor: Date): { first: number; last: number } {
  const past = addDays(anchor, -400)
  const future = addDays(anchor, 300)
  const wsValues = [0, 1, 6] as const
  return {
    first: Math.min(...wsValues.map(ws => chunkIndexFor(past, ws))) - 1,
    last: Math.max(...wsValues.map(ws => chunkIndexFor(future, ws))) + 1,
  }
}

// The agenda's scroll offset/target and its cached row grouping are
// module-level state (see viewState.ts, useAgendaSections.ts), not reset by
// render() alone. Without clearing them, a later test can inherit an earlier
// test's post-scroll agendaScrollOffset (scrollTarget cleared to null on the
// first scroll) instead of getting its own fresh scroll-to-today — harmless
// with the old, tiny per-test row lists, but the agenda's row list used to
// span the full ~455-day window regardless, so landing on a carried-over
// offset would land nowhere near the row this test actually seeded. Now that
// first paint only loads three chunks (see viewState.ts's
// agendaLoadedChunks), this file also seeds a wide loaded run by default —
// see wideLoadedRange above — so the rest of it can keep reasoning about a
// single, full row list the way it did before PR 4.
beforeEach(() => {
  resetCalendarOnVaultChange()
  calendarView.setState({ agendaLoadedChunks: wideLoadedRange(new Date()) })
})

// @tanstack/react-virtual measures the scroll element once via offsetWidth/
// offsetHeight (see virtual-core's `getRect`), which jsdom leaves at 0 — with
// a zero-height viewport the virtualizer computes an empty visible range and
// renders nothing, no matter how many rows exist. Give the scroll container a
// real viewport-sized box so the visible range actually covers the rows under
// test.
//
// Individual rows get a plausible non-zero size too (not the container's
// 600), rather than jsdom's default 0: `measureElement` overwrites each row's
// *estimated* size with whatever it measures once mounted, and since the
// agenda's row list now always spans the full ~455-day window (dozens of
// month/week dividers ahead of any actual content — see agendaSections.ts),
// a mounted-but-measured-as-0 row makes the "fill the viewport" pass think it
// still has 600px left to cover no matter how many rows it adds, sweeping
// past the intended target all the way to the end of the list.
//
// Each row measures exactly what `estimateRow` predicts for its kind, read off
// the flip key's prefix. A single uniform size would also keep that pass
// converging, but it makes every row a 14–32px estimate miss, and a rebuild
// that inserts sixty rows then compounds those misses into hundreds of pixels
// of settling — churn a real build (where the estimates are tuned to the
// actual row heights) does not have. That noise swamps the scroll-anchoring
// assertions below, which are about *which row* the viewport holds.
//
// Unlike FileResultsList, AgendaView owns its own scroll container, so its ref
// is attached before its own virtualizer's layout effect runs — no
// mount-empty-then-rerender dance is needed here.
let offsetHeightDescriptor: PropertyDescriptor | undefined
let offsetWidthDescriptor: PropertyDescriptor | undefined
let animateDescriptor: PropertyDescriptor | undefined
let scrollTopDescriptor: PropertyDescriptor | undefined
let scrollToDescriptor: PropertyDescriptor | undefined

const isScrollContainer = (el: HTMLElement) => el.classList.contains('overflow-y-auto')

/**
 * What `estimateRow` predicts for the row this wrapper holds, keyed off the
 * flip key's prefix (see agendaSections.ts's row keys). Every occurrence row
 * these tests build carries a meta row — an overdue group row has `showDate`,
 * and every fixture occurrence carries a `time` — so they all take the
 * meta-height branch (ROW_H_META and OVERDUE_GROUP_H are the same 73).
 *
 * A day's *last* occurrence row has a larger bottom margin than the rest, and
 * the row list is what knows which one that is — so this reads it back off the
 * rendered classes.
 */
function estimatedRowHeight(el: HTMLElement): number {
  const key = el.querySelector('[data-flip-key]')?.getAttribute('data-flip-key') ?? ''
  if (key.startsWith('m|'))  return 68  // MONTH_H
  if (key.startsWith('w|'))  return 48  // WEEK_H
  if (key.startsWith('h|'))  return 52  // HEADER_H
  if (key.startsWith('d|'))  return el.querySelector('.h-5') ? 20 : 138 // DAY_HEAD_H, TODAY_HEAD_H
  if (key.startsWith('e|'))  return el.querySelector('.mb-3') ? 62 : 65 // TODAY_EMPTY_H, EMPTY_H
  if (key.startsWith('og|')) return 73  // OVERDUE_GROUP_H
  // ROW_H_META, less the 6px it ends in for TODAY_END_H or DAY_END_H.
  return el.querySelector('.mb-3') ? 79 : el.querySelector('.mb-2') ? 75 : 73
}

/**
 * jsdom does no layout, so nothing the virtualizer needs to track a scroll
 * exists: `scrollTo` is not implemented at all (virtual-core calls it as
 * `scrollElement?.scrollTo?.()`, so it silently no-ops), `scrollTop` is
 * permanently 0, and `scrollHeight`/`clientHeight` are 0 — which makes
 * `getMaxScrollOffset()` 0 and clamps *every* `scrollToIndex` to offset 0.
 *
 * The pre-existing tests never noticed: with no scroll events, the virtualizer
 * keeps rendering from the seeded `initialOffset`. Anything that asserts on
 * scroll *behaviour* needs a viewport that actually scrolls, so give it one.
 *
 * The scroll event is dispatched in a microtask rather than synchronously
 * inside the setter — a browser never re-enters `scrollTo` with its own scroll
 * event, and doing so here made the virtualizer clamp its mount scroll to 0.
 * Tests therefore drive this with `await act(...)`.
 */
const scrollTops = new WeakMap<HTMLElement, number>()
let clientHeightDescriptor: PropertyDescriptor | undefined
let scrollHeightDescriptor: PropertyDescriptor | undefined

function installScrollShim(): void {
  // These four live on Element.prototype, not HTMLElement.prototype — getting
  // that wrong makes the afterEach restore a silent no-op and leaks the shim
  // into every later test in the run.
  scrollTopDescriptor    = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
  scrollToDescriptor     = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTo')
  clientHeightDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')
  scrollHeightDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')

  Object.defineProperty(Element.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) { return isScrollContainer(this) ? 600 : 0 },
  })
  // The virtualizer sizes its own inner spacer to getTotalSize(), so reading
  // that back is exactly the scrollHeight a browser would report.
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      const sizer = this.querySelector<HTMLElement>('[style*="position: relative"]')
      return sizer ? Number.parseFloat(sizer.style.height) || 0 : 0
    },
  })
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) { return scrollTops.get(this) ?? 0 },
    set(this: HTMLElement, v: number) {
      scrollTops.set(this, Math.max(0, v))
      queueMicrotask(() => this.dispatchEvent(new Event('scroll')))
    },
  })
  Object.defineProperty(Element.prototype, 'scrollTo', {
    configurable: true, writable: true,
    value(this: HTMLElement, opts?: { top?: number }) {
      if (typeof opts?.top === 'number') this.scrollTop = opts.top
    },
  })
}

function restoreScrollShim(): void {
  const restore = (name: string, d: PropertyDescriptor | undefined) => {
    if (d) Object.defineProperty(Element.prototype, name, d)
    else Reflect.deleteProperty(Element.prototype, name)
  }
  restore('scrollTop', scrollTopDescriptor)
  restore('scrollTo', scrollToDescriptor)
  restore('clientHeight', clientHeightDescriptor)
  restore('scrollHeight', scrollHeightDescriptor)
}

/** The agenda's scroll container — the element the virtualizer drives. */
const scrollContainer = (): HTMLElement => {
  const el = document.querySelector<HTMLElement>('.overflow-y-auto')
  if (!el) throw new Error('agenda scroll container not found')
  return el
}

beforeEach(() => {
  installScrollShim()
  offsetHeightDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
  offsetWidthDescriptor  = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (isScrollContainer(this)) return 600
      return this.hasAttribute('data-index') ? estimatedRowHeight(this) : 50
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true, get(this: HTMLElement) { return isScrollContainer(this) ? 600 : 320 },
  })
  // jsdom has no Web Animations API. useVirtualFlip feature-detects and skips
  // without it, but stub it anyway so these tests exercise the real path
  // rather than passing only because the glide was skipped.
  animateDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'animate')
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true, writable: true, value: () => ({ cancel: () => {} }),
  })
})

afterEach(() => {
  if (offsetHeightDescriptor) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeightDescriptor)
  if (offsetWidthDescriptor) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offsetWidthDescriptor)
  if (animateDescriptor) Object.defineProperty(Element.prototype, 'animate', animateDescriptor)
  else delete (Element.prototype as { animate?: unknown }).animate
  restoreScrollShim()
})

/**
 * A Wednesday, pinned — the date every fixture here is built around, and the
 * one the hook at the top of the file makes the component see too.
 *
 * Two things in this file used to depend on what day it really was, and both
 * turned CI red on 2026-09-21 for every branch at once:
 *
 * - Several assertions match a **count** by its bare digits, which collides
 *   with a rendered day-of-month badge whenever the two coincide — 20 overdue
 *   tasks against yesterday's "20", on the 21st. One test already works around
 *   this by scoping the query to the Overdue header, with a comment saying it
 *   "reproduced against" the 2nd of a month; its siblings did not.
 * - The agenda's chunking is anchored on today's weekday, so a `today` landing
 *   on the first day of the week changes the initial run's row count, and with
 *   it two scroll-offset and chunk-growth assertions.
 *
 * Scoping each query would only fix the first kind. Pinning the clock fixes
 * both, and stops the file's verdict being a function of the calendar.
 */
const FIXED_NOW = new Date(2026, 8, 16, 12)
const today = FIXED_NOW

/**
 * An undone task N days in the past. It contributes two kinds of row now: one
 * on its own past day, and one grouped row in the overdue block (see
 * overduePool.ts) — before grouping, the day row did not exist at all.
 *
 * Timed so its day row takes the same meta-height branch the harness above
 * measures; an untimed one estimates 50 and would measure 73.
 */
function overdueTask(i: number): Occurrence {
  const date = fmtISO(addDays(today, -(1 + (i % 300))))
  return makeOcc({ id: `overdue-${i}`, date, time: '09:00', entryKey: testKey('note.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', title: `Overdue task ${i}`, done: false } })
}

/** Every rendered occurrence card — SurfaceButton carries aria-label={title}. */
const renderedCards = () => screen.getAllByRole('button').filter(el => el.getAttribute('aria-label'))

/**
 * The overdue block's grouped rows. Their flat-list keys are the only ones
 * prefixed `og|` (see overdueGroupRows in agendaSections.ts), and AgendaView
 * puts that key on each row's flip wrapper — so this distinguishes them from
 * the same task's row on its own past day, which renders an identical card.
 */
const overdueGroupRows = () => [...document.querySelectorAll<HTMLElement>('[data-flip-key^="og|"]')]

/**
 * Mount, then let the overdue pool's deferred first computation land — it
 * waits for an idle callback after first paint (see useAgendaSections), and
 * these tests are about the block itself, not its arrival.
 */
async function renderAgenda(onOpen = vi.fn()): Promise<void> {
  render(<AgendaView onOpen={onOpen} />)
  await act(async () => { vi.advanceTimersByTime(1); await Promise.resolve() })
}

describe('AgendaView', () => {
  it('mounts only a viewport-sized window of rows, not the whole overdue section', async () => {
    const occs = Array.from({ length: 500 }, (_, i) => overdueTask(i))
    seedStore(occs, makeRoots('note.md'))
    expandOverdue()

    await renderAgenda()

    // The overdue section holds all 500, but virtualization is row-granular:
    // only the 600px viewport plus overscan may mount (observed: 8). Under
    // the previous section-granular virtualizer all 500 mounted in a single
    // synchronous commit the moment the section entered the viewport — on a
    // real vault that was ~6,900 rows and a multi-second freeze.
    expect(screen.getByText('Overdue')).toBeInTheDocument()
    const mounted = renderedCards().length
    expect(mounted).toBeGreaterThan(0)
    expect(mounted).toBeLessThan(40)
  })

  it('renders the overdue header and its grouped task, and leaves the task on its own day', async () => {
    const task = makeOcc({ id: 'overdue-1', date: fmtISO(addDays(today, -3)), time: '09:00', metadata: { fileSlug: 'note', title: 'Pay the invoice', done: false } })
    seedStore([task], makeRoots('note.md'))

    await renderAgenda()

    expect(screen.getByText('Overdue')).toBeInTheDocument()
    // Twice: once summarised in the overdue block, once on 3 days ago — which
    // is where it can still be checked off or deleted individually.
    expect(screen.getAllByText('Pay the invoice')).toHaveLength(2)
    expect(overdueGroupRows()).toHaveLength(1)
    expect(within(overdueGroupRows()[0]!).getByText('Pay the invoice')).toBeInTheDocument()
  })

  it('shows a count on a group standing for more than one occurrence, and none on a single', async () => {
    // Weekly from a fortnight ago: two overdue slots (-14, -7) plus today's,
    // which is not overdue. One series, one row, ×2.
    const weekly = makeSeries({
      id: 'series-a',
      date: fmtISO(addDays(today, -14)),
      time: '09:00',
      entryKey: testKey('plants.md'),
      repeat: { type: 'schedule', freq: 'weekly' },
      metadata: { participants: [], done: false },
    })
    const once = makeOcc({ id: 'once-1', date: fmtISO(addDays(today, -2)), time: '09:00', metadata: { fileSlug: 'note', title: 'Pay the invoice', done: false } })
    seedStore([weekly, once], new Map([
      ...makeRoots('note.md'),
      ...makeRoots('plants.md', { title: 'Water the plants' }),
    ]))

    await renderAgenda()

    // One row per series; the standalone is its own group and carries no count.
    expect(overdueGroupRows()).toHaveLength(2)
    expect(screen.getByText('×2')).toBeInTheDocument()
    expect(screen.queryByText('×1')).not.toBeInTheDocument()
    // The header counts groups, not the three occurrences behind them. Scoped
    // to the "Overdue" toggle button itself (not a page-wide getByText('2')):
    // today's own day badge elsewhere in the agenda coincidentally renders the
    // same digit whenever the test happens to run on the 2nd of a month, which
    // this reproduced against — a page-wide query for a bare digit collides
    // with any day-of-month badge that happens to match the count.
    const overdueHeader = screen.getByText('Overdue').closest('button')!
    expect(within(overdueHeader).getByText('2')).toBeInTheDocument()
  })

  it('expands a small overdue backlog by default, mounting its rows', async () => {
    // Below OVERDUE_AUTO_COLLAPSE_THRESHOLD (viewState.ts) — the count-based
    // default should leave this expanded with no override needed.
    const occs = Array.from({ length: 2 }, (_, i) => overdueTask(i))
    seedStore(occs, makeRoots('note.md'))

    await renderAgenda()

    // The count rides beside the label rather than inside it, so the divider
    // still reads exactly "Overdue".
    expect(screen.getByText('Overdue')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
    expect(renderedCards().length).toBeGreaterThan(0)

    // …and one tap folds it away to just the bar. The tasks' own past-day rows
    // are untouched by that — only the summary block collapses.
    fireEvent.click(screen.getByRole('button', { expanded: true }))

    expect(overdueGroupRows()).toHaveLength(0)
  })

  // #1129: with a large backlog, scroll-to-today lands on the Overdue header
  // (preferOverdue in agendaSections.ts) — leaving it expanded by default
  // buried Today under the whole wall of unfinished work. Collapsing it by
  // default once it passes the threshold is what keeps the button's landing
  // spot small, without hiding the work: the header still carries the count
  // and a toggle.
  it('collapses a large overdue backlog by default, leaving only the header', async () => {
    const occs = Array.from({ length: 20 }, (_, i) => overdueTask(i))
    seedStore(occs, makeRoots('note.md'))

    await renderAgenda()

    expect(screen.getByText('Overdue')).toBeInTheDocument()
    expect(screen.getByText('20')).toBeInTheDocument()
    expect(overdueGroupRows()).toHaveLength(0)

    // Still reachable — the toggle overrides the default for the rest of the
    // session.
    fireEvent.click(screen.getByRole('button', { expanded: false }))

    expect(overdueGroupRows().length).toBeGreaterThan(0)
  })

  it('renders only the header once the user collapses the overdue section', async () => {
    // Below the auto-collapse threshold, so this is exercising the explicit
    // override winning over the count-based default, not the default itself.
    const occs = Array.from({ length: 2 }, (_, i) => overdueTask(i))
    seedStore(occs, makeRoots('note.md'))
    collapseOverdue()

    await renderAgenda()

    expect(screen.getByText('Overdue')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
    expect(overdueGroupRows()).toHaveLength(0)
  })

  it('calls onOpen with the representative occurrence when an overdue group row is clicked', async () => {
    const task = makeOcc({ id: 'overdue-1', date: fmtISO(addDays(today, -3)), time: '09:00', metadata: { fileSlug: 'note', title: 'Pay the invoice', done: false } })
    seedStore([task], makeRoots('note.md'))

    const onOpen = vi.fn()
    await renderAgenda(onOpen)

    fireEvent.click(within(overdueGroupRows()[0]!).getByLabelText('Pay the invoice'))

    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen.mock.calls[0]![0]).toMatchObject({ id: 'overdue-1' })
  })

  it("fills today's head, and no other day's, with the weekday's colour", () => {
    seedStore([makeOcc({ id: 'today-1', date: fmtISO(today), time: '09:00' })], makeRoots('note.md'))

    render(<AgendaView onOpen={vi.fn()} />)

    expect(screen.getByText('Standup')).toBeInTheDocument()
    const filled = screen.getAllByRole('heading', { level: 2 }).filter(el => el.className.includes('bg-weekday-'))
    expect(filled).toHaveLength(1)
    expect(filled[0]).toHaveTextContent(String(today.getDate()))
    expect(filled[0]).toHaveAccessibleName(DAY_HEADING_FORMAT.format(today))
  })
})

/**
 * The reported "opens on today but jumps back in time a few seconds after".
 *
 * The virtualizer holds a raw scroll *pixel* offset. When rows appear above the
 * viewport after the agenda has already settled, that offset lands on entirely
 * different content — the agenda slides, with no scroll from the user.
 *
 * The startup shape of this is a vault's background sync: `loadVaultContent`
 * deliberately does not await it when the Dexie cache already painted, so it
 * lands well after `markAgendaScrolled` cleared `agendaScrollTarget` and left
 * nothing to re-assert the position. A filter toggle drops a block of rows the
 * same way. Both are just "`rows` was rebuilt without a scroll".
 */
describe('AgendaView — a day the view filter empties', () => {
  const todayOcc = (metadata: Partial<Occurrence['metadata']> = {}) =>
    makeOcc({ id: 'today-1', date: fmtISO(today), metadata: { fileSlug: 'note.md', ...metadata } })

  function renderDay(occ: Occurrence, filter: { hiddenVaultIds?: string[]; showTasks?: boolean }) {
    useStore.setState({ hiddenVaultIds: [], hiddenParticipants: {}, showTasks: true, ...filter })
    seedStore([occ], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
  }

  it.each([
    ['a hidden calendar', todayOcc(), { hiddenVaultIds: [TEST_VAULT] }],
    ['tasks turned off', todayOcc({ done: false }), { showTasks: false }],
  ])('says so for %s, and Clear brings the entry back', (_, occ, filter) => {
    renderDay(occ, filter)
    expect(screen.getByText('Hidden by your filter')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))

    expect(screen.getByText('Standup')).toBeTruthy()
    expect(screen.queryByText('Hidden by your filter')).toBeNull()
  })

  it('does not blame the filter for an archived entry', () => {
    renderDay(todayOcc({ archived: true }), { hiddenVaultIds: [TEST_VAULT] })
    expect(screen.getByText('Nothing scheduled')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
  })
})

describe('AgendaView — holding the visible day across row-list changes', () => {
  const todayTask = () => makeOcc({ id: 'today-1', date: fmtISO(today), time: '09:00' })
  const overdue = (n: number) => Array.from({ length: n }, (_, i) => overdueTask(i))
  // Real content ahead of today, so the list is long enough that re-pinning a
  // row after a large insertion above it isn't clamped by the end of the
  // scroll range. Without this the future is bare week dividers and the whole
  // agenda is barely two screens tall.
  const upcoming = () => Array.from({ length: 40 }, (_, i) => makeOcc({ id: `up-${i}`, date: fmtISO(addDays(today, 1 + i * 2)), time: '14:00', entryKey: testKey('note.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', title: `Upcoming ${i}` } }))
  /** Past-dated events — no `done`, so `occKind` is 'event' and they stay on
   * their own past days instead of pooling into overdue the way tasks do.
   * This is the shape an iCal subscription's history has. */
  const pastEvents = (n: number) => Array.from({ length: n }, (_, i) => makeOcc({ id: `past-${i}`, date: fmtISO(addDays(today, -(1 + i * 2))), time: '10:00', entryKey: testKey('note.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', title: `Past ${i}` } }))

  // The virtualizer only clears `isScrolling` on a debounce timer
  // (isScrollingResetDelay, 150ms). Left ticking on real timers it never fires
  // inside a test, so the anchoring's "don't fight an in-flight gesture" guard
  // would swallow every correction and these tests would pass vacuously.
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // These tests are about scroll/row-list mechanics, not the overdue
    // collapse default — several seed overdue(20)/overdue(60), well past
    // OVERDUE_AUTO_COLLAPSE_THRESHOLD, and need those rows mounted for their
    // scroll-offset math. A no-op for the tests here that don't use overdue().
    expandOverdue()
  })
  afterEach(() => { vi.useRealTimers() })

  /** Flush the shim's microtask scroll dispatch and let the scroll settle. */
  const settle = async () => {
    await act(async () => { vi.advanceTimersByTime(300); await Promise.resolve() })
  }

  const scrollDownBy = async (px: number) => {
    await act(async () => { scrollContainer().scrollTop += px; await Promise.resolve() })
    await settle()
  }

  /** Flush pending microtasks without letting the isScrolling debounce fire. */
  const flush = async () => {
    await act(async () => { await Promise.resolve() })
  }

  // The startup shape, and the one the first fix missed. A vault whose content
  // needs no network — the synthesized Tutorial vault, or an iCal/GitHub vault
  // hydrating from Dexie — lands *milliseconds* after the first vault painted,
  // well inside virtual-core's 150ms isScrollingResetDelay. The mount's own
  // programmatic scroll is still marked `isScrolling`, so a correction gated on
  // that flag is skipped, and since nothing rebuilds `rows` again the agenda
  // stays parked wherever the insertion left it — permanently, not for 150ms.
  //
  // Reported as: GitHub vault alone is fine (its sync lands seconds later,
  // outside the window), GitHub + Tutorial lands half a screen off, and a
  // dense iCal vault lands about a month early.
  it('holds the visible day when a second vault lands right after the first paint', async () => {
    seedStore([todayTask(), ...upcoming()], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await flush()

    const before = calendarView.getState().agendaTopDate
    expect(before).toBe(fmtISO(today))

    // Past-dated *events*, not tasks — an iCal subscription's back catalogue.
    // They build real past-day sections above today rather than pooling into
    // the overdue section, so an uncorrected viewport lands on one of those
    // past days instead of on today. (Overdue rows all carry todayKey, which
    // is why a task-shaped fixture cannot tell the two outcomes apart.)
    //
    // Deliberately no settle() before this — that is the whole point.
    await act(async () => {
      seedStore([todayTask(), ...upcoming(), ...pastEvents(60)], makeRoots('note.md'))
      await Promise.resolve()
    })
    await settle()

    expect(calendarView.getState().agendaTopDate).toBe(before)
  })

  // #1254: the overdue pool's first computation waits until after first paint,
  // so on a cold start the block splices in above today's row a beat later.
  // Holding today's row there (the ordinary anchor correction) would push the
  // block out of view above — it has to land exactly where a warm mount's
  // scroll-to-today would have, on the Overdue header.
  it('shows the overdue block at the top when it arrives after first paint', async () => {
    seedStore([todayTask(), ...upcoming(), ...overdue(2)], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await settle()

    // The Overdue header's own row is the one the viewport rests on, exactly
    // where a warm mount's scroll-to-today would have landed.
    const header = document.querySelector('[data-flip-key="h|__overdue__"]')!.parentElement!
    expect(header.style.transform).toBe(`translateY(${scrollContainer().scrollTop}px)`)
  })

  it('holds the visible day when a vault sync lands past-dated content above it', async () => {
    seedStore([todayTask(), ...upcoming()], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await settle()
    // Read ahead a little, so the landing content is unambiguously above.
    await scrollDownBy(400)

    const before = calendarView.getState().agendaTopDate
    const offsetBefore = scrollContainer().scrollTop
    expect(before).not.toBeNull()
    expect(before).not.toBe(fmtISO(today))

    // 60 undone past tasks arrive — they pool into the overdue section, which
    // splices in *above* today. This is the store write mergeChangedIntoStore
    // makes seconds into a GitHub restore.
    await act(async () => {
      seedStore([todayTask(), ...upcoming(), ...overdue(60)], makeRoots('note.md'))
      await Promise.resolve()
    })
    await settle()

    // Both halves matter: the same day is still at the top, and the offset
    // moved to keep it there. An unchanged offset would mean the list slid
    // underneath a frozen scroll position — the bug.
    expect(calendarView.getState().agendaTopDate).toBe(before)
    expect(scrollContainer().scrollTop).toBeGreaterThan(offsetBefore)
  })

  it('holds the visible day when the filter drops rows above it', async () => {
    seedStore([todayTask(), ...upcoming(), ...overdue(60)], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await settle()
    await scrollDownBy(1200)

    const before = calendarView.getState().agendaTopDate
    const offsetBefore = scrollContainer().scrollTop
    expect(before).not.toBeNull()

    // Hiding tasks drops the whole overdue section from above the viewport.
    await act(async () => { useStore.getState().toggleShowTasks(); await Promise.resolve() })
    await settle()

    // The anchored row may itself have been one of the hidden tasks — the day
    // fallback (see findAnchorIndex) is what holds the position then.
    expect(calendarView.getState().agendaTopDate).toBe(before)
    expect(scrollContainer().scrollTop).toBeLessThan(offsetBefore)
  })

  // The bug this regresses: checking off today's topmost task sorts it from
  // the active to the dimmed bucket (occSort.ts), which moves its own row
  // down within today's section. Before excludeFromAnchor, the anchored-row
  // reconciliation found that same row at its new, lower index and re-pinned
  // the viewport there — chasing the just-checked task down the screen
  // instead of leaving today's section resting at the top.
  it('keeps the day pinned to the top when its own topmost task is checked off', async () => {
    const topTask = makeOcc({
      id: 'top-task', date: fmtISO(today), time: '08:00', entryKey: testKey('note.md'),
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', title: 'Top task', done: false },
    })
    const secondTask = makeOcc({
      id: 'second-task', date: fmtISO(today), time: '09:00', entryKey: testKey('note.md'),
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', title: 'Second task', done: false },
    })
    seedStore([topTask, secondTask, ...upcoming()], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await settle()

    expect(calendarView.getState().agendaTopDate).toBe(fmtISO(today))
    const offsetBefore = scrollContainer().scrollTop

    // Checking `topTask` (earlier time, so it sorts first while both are
    // open) moves it behind `secondTask` within today's section.
    const checkbox = within(scrollContainer()).getAllByRole('checkbox')[0]!
    await act(async () => { fireEvent.click(checkbox); await Promise.resolve() })
    await settle()

    expect(scrollContainer().scrollTop).toBe(offsetBefore)
    expect(calendarView.getState().agendaTopDate).toBe(fmtISO(today))
  })

  // Same shape as the check-off case, but the trigger is the clock: the top
  // event ends, the minute tick re-sorts it below the day's other items, and the
  // viewport must keep resting on the day's top instead of following it down.
  it('keeps the day pinned to the top when its topmost event ends', async () => {
    const at = (h: number) => new Date(2026, 8, 16, h)
    const ev = (id: string, h: number) => makeOcc({
      id, date: fmtISO(today), time: `${h}:00`, entryKey: testKey('note.md'),
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', title: id, jsTime: at(h), duration: '1h' },
    })
    seedStore([ev('ending', 12), ev('later', 15), ...upcoming()], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await settle()

    expect(calendarView.getState().agendaTopDate).toBe(fmtISO(today))
    const offsetBefore = scrollContainer().scrollTop

    // 12:00–13:00 event is over; useNow's 60s interval rebuilds the rows.
    await act(async () => { vi.setSystemTime(at(14)); vi.advanceTimersByTime(60_000); await Promise.resolve() })
    await settle()

    expect(scrollContainer().scrollTop).toBe(offsetBefore)
    expect(calendarView.getState().agendaTopDate).toBe(fmtISO(today))
  })

  // The guard the isScrolling flag was standing in for, now stated directly:
  // while a finger is actually down, re-pinning would drag content out from
  // under the gesture. Programmatic settling (the startup case above) is no
  // longer caught by it.
  it('does not re-pin while a finger is down on the list', async () => {
    seedStore([todayTask(), ...upcoming()], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await settle()
    await scrollDownBy(400)

    const offsetBefore = scrollContainer().scrollTop

    act(() => { scrollContainer().dispatchEvent(new Event('touchstart')) })
    await act(async () => {
      seedStore([todayTask(), ...upcoming(), ...pastEvents(60)], makeRoots('note.md'))
      await Promise.resolve()
    })
    await settle()

    // Untouched: the gesture owns the scroll position until the finger lifts.
    expect(scrollContainer().scrollTop).toBe(offsetBefore)
  })

  it('leaves the position alone when the rebuild moved nothing above the viewport', async () => {
    seedStore([todayTask(), ...upcoming(), ...overdue(20)], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await settle()
    await scrollDownBy(300)

    const before = calendarView.getState().agendaTopDate
    const offsetBefore = scrollContainer().scrollTop

    // A future-dated entry appears *below* the viewport. rows is rebuilt, but
    // nothing above moved — re-pinning here would snap a mid-row reading
    // position flush to the top for nothing. Same shape as the once-a-minute
    // `now` tick, which rebuilds rows wholesale without moving anything.
    await act(async () => {
      seedStore(
        [todayTask(), ...upcoming(), ...overdue(20),
          makeOcc({ id: 'later', date: fmtISO(addDays(today, 200)), time: '11:00' })],
        makeRoots('note.md'),
      )
      await Promise.resolve()
    })
    await settle()

    expect(calendarView.getState().agendaTopDate).toBe(before)
    expect(scrollContainer().scrollTop).toBe(offsetBefore)
  })

  it('lets an explicit jump win over holding the current position', async () => {
    seedStore([todayTask(), ...upcoming(), ...overdue(60)], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await settle()
    await scrollDownBy(1200)
    expect(calendarView.getState().agendaScrollTarget).toBeNull()

    const loadedBefore = calendarView.getState().agendaLoadedChunks
    // The Today button, pressed while the agenda is already mounted.
    await act(async () => { requestScrollToToday(); await Promise.resolve() })
    await settle()

    // Consumed, and landed on today's own target — the anchoring must not
    // hold the old position against an explicit request.
    expect(calendarView.getState().agendaScrollTarget).toBeNull()
    expect(calendarView.getState().agendaTopDate).toBe(fmtISO(today))
    // Today's chunk is inside the wide run this file's beforeEach primed, so
    // the run is kept rather than reseeded (see viewState.ts).
    expect(calendarView.getState().agendaLoadedChunks).toEqual(loadedBefore)
  })

  // Regression test for a real bug, not a hypothetical one: a version of the
  // scroll-to-target effect that seeded scrollTop directly by summing against
  // calendarView.getState().agendaScrollMeasurements shipped briefly and
  // broke the Today button (drifting further off with every repeated press)
  // and the cold-start landing. Root cause: agendaScrollMeasurements is
  // written only on unmount (see useSaveAgendaScroll below), so during a live
  // session it is stale — summing against it can land on the wrong row. See
  // AgendaView.tsx's own comment on this effect for the second, compounding
  // bug (a background sync racing the corrective pass) that only a
  // real-browser repro could find; this half reproduces in jsdom by forcing
  // the exact stale condition a live session can carry.
  //
  // agendaTopDate is deliberately not the assertion here: markAgendaScrolled
  // records the *intended* target unconditionally (see its own doc comment),
  // so it stays right even when the actual landing is wrong — this test
  // failed to catch the real bug on a first attempt for exactly that reason.
  // scrollContainer().scrollTop, compared against an unpoisoned reference
  // run, is what actually observes where the agenda landed.
  it('lands on the same offset regardless of what the store\'s scroll-measurement snapshot claims', async () => {
    seedStore([todayTask(), ...upcoming(), ...overdue(60)], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await settle()

    // The reference: an ordinary Today press with whatever the store
    // legitimately carries (empty, from this file's beforeEach reset).
    await act(async () => { requestScrollToToday(); await Promise.resolve() })
    await settle()
    const correctOffset = scrollContainer().scrollTop

    // Real row keys from the settled, correct view — these genuinely
    // identify rows this session's own row list contains — paired with sizes
    // an order of magnitude too large. A seeded-write implementation sums
    // measured-or-estimated sizes for every row above the target; feeding it
    // real keys with wrong sizes corrupts that sum outright, unlike keys
    // that don't exist at all (which merely fall back to the — in this
    // harness, exactly accurate, see estimatedRowHeight above — estimate,
    // silently not exercising the bug).
    const poisoned = [...document.querySelectorAll<HTMLElement>('[data-flip-key]')]
      .map((el, i) => ({
        index: i, start: i * 5000, end: i * 5000 + 5000, size: 5000,
        key: el.getAttribute('data-flip-key')!, lane: 0,
      }))
    calendarView.setState({ agendaScrollMeasurements: poisoned })

    await scrollDownBy(1200)
    await act(async () => { requestScrollToToday(); await Promise.resolve() })
    await settle()

    expect(scrollContainer().scrollTop).toBe(correctOffset)
  })

  // The scenario the scroll-to-target effect's seeded-offset rewrite targets:
  // a quick-nav browse (MiniMonth's onSelectDay/onBrowseMonth in _app.tsx,
  // via requestScrollToDate) landing on an arbitrary day while the agenda is
  // already mounted — not the Today button's own already-covered case above.
  it('lands on an arbitrary quick-nav-browsed day, not just today', async () => {
    seedStore([todayTask(), ...upcoming(), ...overdue(60)], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await settle()
    await scrollDownBy(200)

    const target = fmtISO(addDays(today, 21)) // one of upcoming()'s own dates
    await act(async () => { requestScrollToDate(target); await Promise.resolve() })
    await settle()

    expect(calendarView.getState().agendaScrollTarget).toBeNull()
    expect(calendarView.getState().agendaTopDate).toBe(target)
  })

  // ── Row glides (useVirtualFlip) ──────────────────────────────────────────
  //
  // jsdom never dispatches `scrollend`, and virtual-core skips its debounce
  // fallback whenever scrollend is supported — so `virtualizer.isScrolling`
  // latches true after the mount's own scroll-to-today and never clears.
  // Every glide would then be skipped for harness reasons alone, and an
  // assertion that a row moved continuously would pass while testing nothing.
  // Fire it by hand.
  const settleScroll = async () => {
    await settle()
    scrollContainer().dispatchEvent(new Event('scrollend'))
    await settle()
  }

  /**
   * The flip key of every row `Element.animate` is called on from here on, in
   * call order. The file-wide `afterEach` restores the stub this replaces.
   */
  const recordGlides = (): string[] => {
    const keys: string[] = []
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true, writable: true,
      value(this: HTMLElement) {
        keys.push(this.getAttribute('data-flip-key') ?? '(unkeyed)')
        return { cancel: () => {} }
      },
    })
    return keys
  }

  // A task with a priority sits at the top of its day's active bucket, so
  // checking it off sends it past every open item below it into the dimmed
  // bucket at the end of the day (occSort.ts). On a busy day that journey is
  // longer than the viewport — which useVirtualFlip used to read as "this can
  // only be a scroll-compensated shift" and refuse to animate. The one row the
  // user had just touched was then the only one that jumped, while every row
  // it displaced glided smoothly around it.
  it('glides a checked-off task across a day taller than the viewport', async () => {
    const prioritised = makeOcc({
      id: 'prioritised', date: fmtISO(today), time: '08:00', entryKey: testKey('note.md'),
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', title: 'Prioritised task', done: false, priority: 'high' },
    })
    // Enough open items below it that it has more than one 600px screen to
    // cross once it drops to the bottom of the day.
    const rest = Array.from({ length: 14 }, (_, i) => makeOcc({
      id: `rest-${i}`, date: fmtISO(today), time: `09:${String(i * 4).padStart(2, '0')}`,
      entryKey: testKey('note.md'),
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', title: `Task ${i}`, done: false },
    }))
    seedStore([prioritised, ...rest, ...upcoming()], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await settleScroll()

    // Read the row's flip key off the DOM rather than rebuilding it here: the
    // instant in it is derived during expansion, not carried on the fixture.
    const rowKey = screen.getByLabelText('Prioritised task')
      .closest('[data-flip-key]')!.getAttribute('data-flip-key')

    const glided = recordGlides()
    const checkbox = within(scrollContainer()).getAllByRole('checkbox')[0]!
    await act(async () => { fireEvent.click(checkbox); await Promise.resolve() })

    expect(glided).toContain(rowKey)
    // Not a lone glide that happens to include it: the rows it displaced move
    // too, and the point is that it travels *with* them rather than teleporting
    // past them.
    expect(glided.length).toBeGreaterThan(1)
  })

})

/**
 * Incremental loading: first paint seeds only three chunks around the
 * anchor, forward scrolling widens the run, and
 * "Load earlier" widens it backward on demand. Unlike every test above,
 * these reset `agendaLoadedChunks` back to null before rendering — this
 * file's beforeEach otherwise primes a wide run (see wideLoadedRange)
 * precisely so those tests don't have to reason about it.
 */
describe('AgendaView — incremental loading', () => {
  const todayTask = () => makeOcc({ id: 'today-1', date: fmtISO(today), time: '09:00' })
  // Dense enough (an occurrence every day, both directions) that the initial
  // three-chunk seed already fills more than a screenful — so the mount
  // effect's own "keep loading until full" pass (see AgendaView's
  // maybeGrowForward) has nothing to do, and the chunk count stays exactly
  // three.
  //
  // An occurrence *every other* day used to be "dense enough" here, but isn't:
  // a day with nothing scheduled gets no row at all unless it's the anchor
  // (see agendaSections.ts's buildBucket), so halving the density halves the
  // future side's row count too — which eats most of GROW_FORWARD_ROWS' margin
  // and makes maybeGrowForward legitimately fire once at first paint. That's a
  // real growth, not a bug, so a sparser fixture here tests that pass, not
  // first paint.
  const upcoming = () => Array.from({ length: 60 }, (_, i) => makeOcc({ id: `up-${i}`, date: fmtISO(addDays(today, 1 + i)), time: '14:00', entryKey: testKey('note.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', title: `Upcoming ${i}` } }))
  const pastEvents = (n: number) => Array.from({ length: n }, (_, i) => makeOcc({ id: `past-${i}`, date: fmtISO(addDays(today, -(1 + i * 2))), time: '10:00', entryKey: testKey('note.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', title: `Past ${i}` } }))

  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }) })
  afterEach(() => { vi.useRealTimers() })

  const settle = async () => {
    await act(async () => { vi.advanceTimersByTime(300); await Promise.resolve() })
  }
  const scrollDownBy = async (px: number) => {
    await act(async () => { scrollContainer().scrollTop += px; await Promise.resolve() })
    await settle()
  }
  const flush = async () => {
    await act(async () => { await Promise.resolve() })
  }

  it('loads just three chunks at first paint, not the whole loadable span', async () => {
    calendarView.setState({ agendaLoadedChunks: null })
    seedStore([todayTask(), ...upcoming(), ...pastEvents(200)], makeRoots('note.md'))

    render(<AgendaView onOpen={vi.fn()} />)
    await flush()

    const loaded = calendarView.getState().agendaLoadedChunks
    expect(loaded).not.toBeNull()
    expect(loaded!.last - loaded!.first + 1).toBe(3)
    // Well outside the three-chunk seed (-399 days) — never loaded, so it can
    // never appear no matter how far the test scrolled, which it hasn't.
    expect(screen.queryByText('Past 199')).not.toBeInTheDocument()
  })

  it('widens the loaded run forward as the user scrolls near the end, with no extra scroll jump from the growth itself', async () => {
    calendarView.setState({ agendaLoadedChunks: null })
    seedStore([todayTask(), ...upcoming()], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await flush()

    const before = calendarView.getState().agendaLoadedChunks!
    expect(before).not.toBeNull()

    await scrollDownBy(2000)
    const settledOffset = scrollContainer().scrollTop

    const after = calendarView.getState().agendaLoadedChunks!
    expect(after.last).toBeGreaterThan(before.last)
    expect(after.first).toBe(before.first)

    // One more settle pass with no further user action: if appending the new
    // chunk's rows had disturbed the scroll position, useAnchoredAgendaScroll
    // would correct it here, moving scrollTop again on its own. It doesn't —
    // appending below the viewport leaves the anchor's index unchanged (see
    // computeAgendaScrollRestore.ts's own note on this).
    await settle()
    expect(scrollContainer().scrollTop).toBe(settledOffset)
  })

  it('stops loading a nearly empty calendar, without evicting the start of the run', async () => {
    calendarView.setState({ agendaLoadedChunks: null })
    seedStore([todayTask()], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    const seeded = calendarView.getState().agendaLoadedChunks!
    for (let i = 0; i < 20; i++) await settle()

    const { first, last } = calendarView.getState().agendaLoadedChunks!
    expect(first).toBe(seeded.first)
    expect(last - first + 1).toBeLessThanOrEqual(MAX_LOADED_CHUNKS)
    expect(last).toBeGreaterThan(seeded.last)
  })

  // The cap only stops growth that no scroll drives. Applied to scrolling too,
  // the agenda would silently stop extending.
  it('keeps growing forward past the cap while the user keeps scrolling', async () => {
    calendarView.setState({ agendaLoadedChunks: null })
    seedStore([todayTask(), ...upcoming()], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await flush()

    const ceiling = calendarView.getState().agendaLoadedChunks!.first + MAX_LOADED_CHUNKS - 1
    const last = () => calendarView.getState().agendaLoadedChunks!.last
    for (let i = 0; i < 60 && last() <= ceiling; i++) await scrollDownBy(2000)

    expect(last()).toBeGreaterThan(ceiling)
  }, 30_000)

  it('"Load earlier" widens the loaded run backward and holds the visible day, needing no scroll-compensation code of its own', async () => {
    calendarView.setState({ agendaLoadedChunks: null })
    seedStore([todayTask(), ...upcoming(), ...pastEvents(60)], makeRoots('note.md'))
    render(<AgendaView onOpen={vi.fn()} />)
    await flush()

    // "Load earlier" only mounts once the viewport reaches the true top (see
    // AgendaView's own atTop gating), and clicking it from exactly there is
    // the scenario that used to relabel the topbar to the wrong month: the
    // seeded window's mid-month start leans on a synthetic leading divider
    // (assembleAgendaRows), and growing backward supersedes it with a
    // differently-dated one — see monthDividerRow's own note on why they now
    // carry different keys.
    await act(async () => { scrollContainer().scrollTop = 0; await Promise.resolve() })
    await settle()

    const before = calendarView.getState().agendaLoadedChunks!
    const topBefore = calendarView.getState().agendaTopDate
    const offsetBefore = scrollContainer().scrollTop

    await act(async () => {
      fireEvent.click(screen.getByText('Load earlier'))
      await Promise.resolve()
    })
    await settle()

    const after = calendarView.getState().agendaLoadedChunks!
    expect(after.first).toBe(before.first - 2)
    expect(after.last).toBe(before.last)
    // The same day is still on screen — the existing anchoring machinery
    // (built for a sync landing rows above the viewport) holds it, adjusting
    // the offset to compensate for what was just prepended.
    expect(calendarView.getState().agendaTopDate).toBe(topBefore)
    expect(scrollContainer().scrollTop).toBeGreaterThan(offsetBefore)
  })
})
