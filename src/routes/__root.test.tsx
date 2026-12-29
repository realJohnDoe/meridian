// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type * as ReactRouter from '@tanstack/react-router'
import { render, act, fireEvent } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { THEMES } from '@/settings'

const {
  restoreVaults, autoSyncTick, resetSyncBackoff, flushPendingPush, requestScrollToToday, setCurrentDate,
  getCurrentDate, resetCalendarOnVaultChange, onVaultChanged, triggerVaultChanged, startCrossTabSync, stopCrossTabSync,
  flushActiveAutoSave, flushPendingDelete, callOrder, navigateMock, routeIds, router,
} = vi.hoisted(() => {
  const listeners = new Set<(change: { contentReplaced: boolean }) => void>()
  const stopCrossTabSync = vi.fn()
  const callOrder: string[] = []
  return {
    restoreVaults: vi.fn(),
    autoSyncTick: vi.fn(),
    resetSyncBackoff: vi.fn(),
    flushPendingPush: vi.fn(() => { callOrder.push('flushPendingPush') }),
    flushActiveAutoSave: vi.fn(() => { callOrder.push('flushActiveAutoSave') }),
    flushPendingDelete: vi.fn(() => { callOrder.push('flushPendingDelete') }),
    callOrder,
    requestScrollToToday: vi.fn(),
    setCurrentDate: vi.fn(),
    getCurrentDate: vi.fn(() => ''),
    resetCalendarOnVaultChange: vi.fn(),
    startCrossTabSync: vi.fn(() => stopCrossTabSync),
    stopCrossTabSync,
    onVaultChanged: vi.fn((fn: (change: { contentReplaced: boolean }) => void) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    }),
    triggerVaultChanged: (change: { contentReplaced: boolean }) => { listeners.forEach(fn => fn(change)) },
    navigateMock: vi.fn(),
    // Mutable so tests can flip between "inside the app shell" and "outside
    // it" (e.g. /_entry, /settings) without re-mocking per test.
    routeIds: { current: ['/_app'] as string[] },
    router: {
      state: { location: { pathname: '/' } },
      navigate: vi.fn(),
      routesById: { '/_entry/entry/$vault/$slug': { id: '/_entry/entry/$vault/$slug' } },
      loadRouteChunk: vi.fn(),
      subscribe: vi.fn(() => () => {}),
    },
  }
})

vi.mock('@/occurrenceActions', () => ({ flushPendingDelete, onNavigationResolved: vi.fn() }))

// createFileRoute is mocked to hand back the component directly — the real
// root route is bound to the generated tree. Outlet needs router context it
// would not have here, so it is stubbed too. useNavigate/useRouterState are
// stubbed for the same reason (no RouterProvider here) and to drive the
// search-shortcut tests below without a real route tree.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouter>()
  return {
    ...actual,
    createRootRoute: (opts: Record<string, unknown>) => ({ ...opts }),
    Outlet: () => <div data-testid="outlet" />,
    useNavigate: () => navigateMock,
    useRouter: () => router,
    useRouterState: <T,>({ select }: { select: (s: { matches: { routeId: string }[] }) => T }) =>
      select({ matches: routeIds.current.map(routeId => ({ routeId })) }),
  }
})

vi.mock('@/storage', () => ({ restoreVaults, autoSyncTick, resetSyncBackoff, flushPendingPush, onVaultChanged, startCrossTabSync }))
vi.mock('@/calendar', () => ({ requestScrollToToday, getCurrentDate, setCurrentDate, resetCalendarOnVaultChange }))
vi.mock('@/autoSaveFlushPort', () => ({ flushActiveAutoSave }))
vi.mock('@/components/primitives/toaster', () => ({ Toaster: () => null }))

// The createRootRoute mock hands back the plain options object at runtime; the
// static type still describes the real RootRoute, which has no `component`.
const { Route, THEME_CLASS, THEME_IDS } = await import('./__root')
const { component: Root, notFoundComponent: NotFound } = Route as unknown as Record<'component' | 'notFoundComponent', () => React.ReactElement>

/** Drives document.visibilityState, which is a read-only getter in jsdom. */
function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
  act(() => { document.dispatchEvent(new Event('visibilitychange')) })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  setVisibility('visible')
  vi.clearAllMocks()
  callOrder.length = 0
  routeIds.current = ['/_app']
  router.state.location.pathname = '/'
})

afterEach(() => { vi.useRealTimers() })

describe('__root — startup', () => {
  it('restores saved vaults on mount', () => {
    render(<Root />)
    expect(restoreVaults).toHaveBeenCalledTimes(1)
  })

  it('warms the entry route chunk once idle, not during the first paint', () => {
    render(<Root />)
    expect(router.loadRouteChunk).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(router.loadRouteChunk).toHaveBeenCalledWith({ id: '/_entry/entry/$vault/$slug' })
  })

  it('swallows a failed entry chunk warm-up (a stale chunk is handled by vite:preloadError)', () => {
    router.loadRouteChunk.mockReturnValueOnce(Promise.reject(new Error('stale chunk')))
    render(<Root />)
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(router.loadRouteChunk).toHaveBeenCalledTimes(1)
  })

  it('renders the routed content', () => {
    const { getByTestId } = render(<Root />)
    expect(getByTestId('outlet')).toBeInTheDocument()
  })

  // A second tab shares this one's IndexedDB but not its store, and every
  // cross-view announcement is one-shot — a listener attached late simply never
  // hears what it missed. So it goes up with the app, and comes down with it.
  it('listens for other tabs\' cache writes for as long as it is mounted', () => {
    const { unmount } = render(<Root />)
    expect(startCrossTabSync).toHaveBeenCalledTimes(1)
    expect(stopCrossTabSync).not.toHaveBeenCalled()

    unmount()
    expect(stopCrossTabSync).toHaveBeenCalledTimes(1)
  })
})

describe('__root — background sync scheduling', () => {
  it('polls for sync every minute', () => {
    render(<Root />)
    expect(autoSyncTick).not.toHaveBeenCalled()

    act(() => { vi.advanceTimersByTime(60_000) })
    expect(autoSyncTick).toHaveBeenCalledTimes(1)

    act(() => { vi.advanceTimersByTime(120_000) })
    expect(autoSyncTick).toHaveBeenCalledTimes(3)
  })

  it('stops polling once unmounted', () => {
    const { unmount } = render(<Root />)
    unmount()

    act(() => { vi.advanceTimersByTime(300_000) })

    expect(autoSyncTick).not.toHaveBeenCalled()
  })

  // Coming back online clears the backoff first, so the immediate retry is not
  // swallowed by a delay accumulated while the network was down.
  it('clears the sync backoff and retries when the network returns', () => {
    render(<Root />)

    act(() => { window.dispatchEvent(new Event('online')) })

    expect(resetSyncBackoff).toHaveBeenCalledTimes(1)
    expect(autoSyncTick).toHaveBeenCalledTimes(1)
  })

  it('ignores online events after unmount', () => {
    const { unmount } = render(<Root />)
    unmount()

    act(() => { window.dispatchEvent(new Event('online')) })

    expect(resetSyncBackoff).not.toHaveBeenCalled()
  })
})

describe('__root — going away', () => {
  // Best-effort flush so a backgrounded tab does not sit on dirty state for up
  // to a minute waiting for the next tick.
  it('flushes pending writes when the tab is hidden, without syncing', () => {
    render(<Root />)

    setVisibility('hidden')

    expect(flushPendingPush).toHaveBeenCalledTimes(1)
    expect(autoSyncTick).not.toHaveBeenCalled()
  })

  // visibilitychange is unreliable on teardown (notably iOS Safari), so
  // pagehide backs it up.
  it('also flushes on pagehide', () => {
    render(<Root />)

    act(() => { window.dispatchEvent(new Event('pagehide')) })

    expect(flushPendingPush).toHaveBeenCalledTimes(1)
  })

  it('stops flushing after unmount', () => {
    const { unmount } = render(<Root />)
    unmount()

    act(() => { window.dispatchEvent(new Event('pagehide')) })
    setVisibility('hidden')

    expect(flushPendingPush).not.toHaveBeenCalled()
  })

  // data-integrity survey, finding #7: a still-pending debounced editor
  // autosave has to reach the cache before flushPendingPush scans it, on both
  // teardown signals — otherwise the push races the commit and misses the row.
  it('flushes a pending editor autosave before pushing, on hide', () => {
    render(<Root />)

    setVisibility('hidden')

    expect(flushActiveAutoSave).toHaveBeenCalledTimes(1)
    expect(callOrder).toEqual(['flushActiveAutoSave', 'flushPendingDelete', 'flushPendingPush'])
  })

  it('flushes a pending editor autosave before pushing, on pagehide', () => {
    render(<Root />)

    act(() => { window.dispatchEvent(new Event('pagehide')) })

    expect(flushActiveAutoSave).toHaveBeenCalledTimes(1)
    expect(callOrder).toEqual(['flushActiveAutoSave', 'flushPendingDelete', 'flushPendingPush'])
  })

  it('stops flushing the editor autosave after unmount', () => {
    const { unmount } = render(<Root />)
    unmount()

    act(() => { window.dispatchEvent(new Event('pagehide')) })
    setVisibility('hidden')

    expect(flushActiveAutoSave).not.toHaveBeenCalled()
  })
})

describe('__root — theme-color sync', () => {
  const BACKGROUND_DARK = '#0F131B'
  const BACKGROUND_LIGHT = '#F1F1F4'
  const PALETTE: Record<string, [number, number, number]> = {
    '#ff00ff':           [255, 0, 255],   // toHex's parse probe
    [BACKGROUND_DARK]:   [15, 19, 27],
    [BACKGROUND_LIGHT]:  [241, 241, 244],
  }

  /**
   * jsdom ships no canvas, so toHex()'s 1x1 readback needs a stand-in. Models
   * the two behaviours it leans on: an unparseable fillStyle is silently
   * ignored (the previous value survives), and the filled pixel reads back as
   * 8-bit sRGB.
   */
  function stubCanvas() {
    let fill = '#000000'
    const ctx = {
      get fillStyle() { return fill },
      set fillStyle(v: string) { if (v in PALETTE) fill = v },
      fillRect: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray([...(PALETTE[fill] ?? [0, 0, 0]), 255]) }),
    }
    return vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  }

  /** The static fallback tags index.html ships, in their shipped order. */
  function withStaticTags() {
    const specs = [
      { content: '#0F131B', media: '(prefers-color-scheme: dark)' },
      { content: '#F1F1F4', media: '(prefers-color-scheme: light)' },
      { content: '#0F131B', media: null },
    ]
    return specs.map(({ content, media }) => {
      const meta = document.createElement('meta')
      meta.setAttribute('name', 'theme-color')
      meta.setAttribute('content', content)
      if (media) meta.setAttribute('media', media)
      document.head.appendChild(meta)
      return meta
    })
  }

  const allTags = () => [...document.querySelectorAll('meta[name="theme-color"]')]
  const syncedTag = () => document.querySelector('meta[name="theme-color"][data-theme-synced]')

  let canvasSpy: ReturnType<typeof stubCanvas>
  beforeEach(() => { canvasSpy = stubCanvas() })
  afterEach(() => {
    canvasSpy.mockRestore()
    allTags().forEach(m => { m.remove() })
    document.documentElement.style.removeProperty('--background')
  })

  it('writes the active theme --background into a theme-color tag', () => {
    withStaticTags()
    document.documentElement.style.setProperty('--background', BACKGROUND_DARK)
    render(<Root />)

    act(() => { vi.advanceTimersByTime(32) })

    expect(syncedTag()?.getAttribute('content')).toBe('#0f131b')
  })

  // The invariant the whole approach rests on. The UA returns the FIRST
  // theme-color element in tree order whose media matches, so a synced tag
  // appended after the static ones would never be consulted whenever a
  // prefers-color-scheme query matches — i.e. precisely when the chosen theme
  // disagrees with the system appearance, the case this exists to handle.
  it('inserts its tag ahead of the static fallbacks in tree order', () => {
    const statics = withStaticTags()
    document.documentElement.style.setProperty('--background', BACKGROUND_LIGHT)
    render(<Root />)

    act(() => { vi.advanceTimersByTime(32) })

    const tags = allTags()
    expect(tags[0]).toBe(syncedTag())
    expect(tags.slice(1)).toEqual(statics)
    // and it must not carry a media attribute, or it could fail to match
    expect(syncedTag()?.hasAttribute('media')).toBe(false)
  })

  // The tag outlives any one mount, so a later run has to find and update it
  // rather than append a second — two synced tags would leave the stale one
  // first in tree order, and the UA would keep returning that.
  it('reuses its own tag on a later run instead of stacking up new ones', () => {
    withStaticTags()
    document.documentElement.style.setProperty('--background', BACKGROUND_DARK)
    const { unmount } = render(<Root />)
    act(() => { vi.advanceTimersByTime(32) })
    const first = syncedTag()
    unmount()

    document.documentElement.style.setProperty('--background', BACKGROUND_LIGHT)
    render(<Root />)
    act(() => { vi.advanceTimersByTime(32) })

    expect(document.querySelectorAll('meta[name="theme-color"][data-theme-synced]')).toHaveLength(1)
    expect(syncedTag()).toBe(first)
    expect(syncedTag()?.getAttribute('content')).toBe('#f1f1f4')
  })

  // The static tags are the fallback layer; a colour we cannot resolve must
  // leave them in charge rather than publish an accidental black.
  it('creates no tag at all when the colour does not parse', () => {
    const statics = withStaticTags()
    document.documentElement.style.setProperty('--background', 'not-a-color')
    render(<Root />)

    act(() => { vi.advanceTimersByTime(32) })

    expect(syncedTag()).toBeNull()
    expect(allTags()).toEqual(statics)
  })

  // getComputedStyle round-trips oklch() rather than downgrading it to rgb().
  // oklch() is a valid CSS <color> and so spec-legal in `content`, but hex is
  // what every engine can actually read.
  it('normalizes the oklch() token to hex rather than writing it raw', () => {
    withStaticTags()
    document.documentElement.style.setProperty('--background', BACKGROUND_DARK)
    render(<Root />)

    act(() => { vi.advanceTimersByTime(32) })

    const content = syncedTag()?.getAttribute('content')
    expect(content).not.toContain('oklch')
    expect(content).toMatch(/^#[0-9a-f]{6}$/)
  })

  // next-themes applies the theme class in its own effect on ThemeProvider,
  // which commits *after* this child effect, so a synchronous read would see
  // the previous theme.
  it('defers the read to the next frame rather than reading during the effect', () => {
    withStaticTags()
    document.documentElement.style.setProperty('--background', BACKGROUND_DARK)
    render(<Root />)

    expect(syncedTag()).toBeNull()

    act(() => { vi.advanceTimersByTime(32) })

    expect(syncedTag()?.getAttribute('content')).toBe('#0f131b')
  })

  it('cancels the pending frame on unmount instead of writing after teardown', () => {
    withStaticTags()
    document.documentElement.style.setProperty('--background', BACKGROUND_DARK)
    const { unmount } = render(<Root />)

    unmount()
    act(() => { vi.advanceTimersByTime(32) })

    expect(syncedTag()).toBeNull()
  })

  // The tag is created on demand, so a page shipping none of the static ones
  // still gets a synced one rather than throwing.
  it('still works on a page with no static theme-color tags', () => {
    document.documentElement.style.setProperty('--background', BACKGROUND_DARK)
    render(<Root />)

    act(() => { vi.advanceTimersByTime(32) })

    expect(syncedTag()?.getAttribute('content')).toBe('#0f131b')
  })
})

describe('__root — vault-changed subscription', () => {
  // The regression PR 2 of plans/entry-layout-route.md would otherwise
  // introduce: the entry routes unmount whatever previously hosted this
  // subscription while the editor is open, so it has to live on the root
  // route, which stays mounted across every route. Root's Outlet is stubbed
  // to a plain div rather than the real agenda, standing in for any
  // non-agenda route — this must fire regardless.
  it('resets calendar view state on a vault change while the rendered route is not the agenda', () => {
    render(<Root />)

    triggerVaultChanged({ contentReplaced: true })

    expect(resetCalendarOnVaultChange).toHaveBeenCalledTimes(1)
  })

  it('ignores a vault change that did not replace content', () => {
    render(<Root />)

    triggerVaultChanged({ contentReplaced: false })

    expect(resetCalendarOnVaultChange).not.toHaveBeenCalled()
  })

  it('stops listening after unmount', () => {
    const { unmount } = render(<Root />)
    unmount()

    triggerVaultChanged({ contentReplaced: true })

    expect(resetCalendarOnVaultChange).not.toHaveBeenCalled()
  })
})

describe('__root — resuming', () => {
  it('syncs when the tab becomes visible again', () => {
    render(<Root />)
    setVisibility('hidden')
    setVisibility('visible')

    expect(autoSyncTick).toHaveBeenCalledTimes(1)
  })

  it('does not re-scroll the agenda for an ordinary tab switch on the same day', () => {
    render(<Root />)

    setVisibility('hidden')
    setVisibility('visible')

    expect(requestScrollToToday).not.toHaveBeenCalled()
    expect(setCurrentDate).not.toHaveBeenCalled()
  })

  // Mobile PWAs freeze timers rather than reload, so a resume days later would
  // otherwise leave the calendar parked on a stale "today".
  it('moves the agenda to the new today when the selected day was today', () => {
    vi.setSystemTime(new Date('2026-06-15T09:00:00'))
    getCurrentDate.mockReturnValue('2026-06-15')
    render(<Root />)

    setVisibility('hidden')
    vi.setSystemTime(new Date('2026-06-18T09:00:00'))
    setVisibility('visible')

    expect(requestScrollToToday).toHaveBeenCalledTimes(1)
    expect(setCurrentDate).toHaveBeenCalledWith('2026-06-18')
    expect(router.navigate).not.toHaveBeenCalled()
  })

  // Day/Week/Month carry the selected day in the URL, so the move is a
  // navigation — otherwise the screen would stay on yesterday while the
  // sidebar targets today.
  it.each(['day', 'week', 'calendar'])('navigates /%s to the new today when the selected day was today', view => {
    vi.setSystemTime(new Date('2026-06-15T23:58:00'))
    getCurrentDate.mockReturnValue('2026-06-15')
    router.state.location.pathname = `/${view}/2026-06-15`
    render(<Root />)

    vi.setSystemTime(new Date('2026-06-16T00:02:00'))
    setVisibility('visible')

    expect(router.navigate).toHaveBeenCalledWith({ to: `/${view}/$date`, params: { date: '2026-06-16' }, replace: true })
    expect(setCurrentDate).not.toHaveBeenCalled()
  })

  it('leaves a day the user browsed to alone', () => {
    vi.setSystemTime(new Date('2026-06-15T09:00:00'))
    getCurrentDate.mockReturnValue('2026-06-20')
    router.state.location.pathname = '/day/2026-06-20'
    render(<Root />)

    vi.setSystemTime(new Date('2026-06-16T09:00:00'))
    setVisibility('visible')

    expect(router.navigate).not.toHaveBeenCalled()
    expect(requestScrollToToday).not.toHaveBeenCalled()
    expect(setCurrentDate).not.toHaveBeenCalled()
  })

  it('follows only once per day change, not on every subsequent resume', () => {
    vi.setSystemTime(new Date('2026-06-15T09:00:00'))
    getCurrentDate.mockReturnValue('2026-06-15')
    render(<Root />)

    vi.setSystemTime(new Date('2026-06-18T09:00:00'))
    setVisibility('visible')
    setVisibility('visible')

    expect(requestScrollToToday).toHaveBeenCalledTimes(1)
  })

  it('ignores a time change that stays inside the same day', () => {
    vi.setSystemTime(new Date('2026-06-15T09:00:00'))
    getCurrentDate.mockReturnValue('2026-06-15')
    render(<Root />)

    vi.setSystemTime(new Date('2026-06-15T23:00:00'))
    setVisibility('visible')

    expect(requestScrollToToday).not.toHaveBeenCalled()
    expect(setCurrentDate).not.toHaveBeenCalled()
  })
})

describe('__root — search shortcut', () => {
  /** Recovers the object a `useNavigate` call's functional `search` option would produce. */
  function searchResultOf(call: unknown, prev: Record<string, unknown> = {}) {
    const { search } = call as { search: (p: Record<string, unknown>) => unknown }
    return typeof search === 'function' ? search(prev) : search
  }

  it('opens search in place when Ctrl+K fires from inside the app shell', () => {
    render(<Root />)
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })

    expect(navigateMock).toHaveBeenCalledTimes(1)
    const call = navigateMock.mock.calls[0]![0] as { to: string }
    expect(call.to).toBe('.')
    expect(searchResultOf(call, { date: '2026-06-15' })).toEqual({ date: '2026-06-15', sq: '' })
  })

  it('opens search in place when Cmd+K (metaKey) fires', () => {
    render(<Root />)
    fireEvent.keyDown(document, { key: 'k', metaKey: true })

    expect(navigateMock).toHaveBeenCalledTimes(1)
  })

  it('brings focus back to the search field on top when search is already open', () => {
    render(<Root />)
    const fields = [document.createElement('input'), document.createElement('input')]
    for (const field of fields) { field.dataset.searchField = ''; document.body.appendChild(field) }

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })

    expect(fields[1]).toHaveFocus()
    for (const field of fields) field.remove()
  })

  it('preserves an in-progress query instead of resetting it', () => {
    render(<Root />)
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })

    const call = navigateMock.mock.calls[0]![0] as unknown
    expect(searchResultOf(call, { sq: 'groceries' })).toEqual({ sq: 'groceries' })
  })

  it('does nothing when the shortcut fires outside the app shell (e.g. the entry editor), where there is no search bar to open', () => {
    routeIds.current = ['/_entry', '/_entry/entry/$vault/$slug']
    render(<Root />)
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    fireEvent.keyDown(document, { key: '/' })

    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('does nothing outside the app shell even inside a text input, i.e. it never blocks "/" from being typed there', () => {
    routeIds.current = ['/settings']
    render(<Root />)
    const input = document.createElement('input')
    document.body.appendChild(input)

    fireEvent.keyDown(input, { key: '/' })

    expect(navigateMock).not.toHaveBeenCalled()
    document.body.removeChild(input)
  })

  it('opens search on a bare "/" outside of any text-editing surface', () => {
    render(<Root />)
    fireEvent.keyDown(document, { key: '/' })

    expect(navigateMock).toHaveBeenCalledTimes(1)
  })

  it('lets "/" type normally inside a text input instead of opening search', () => {
    render(<Root />)
    const input = document.createElement('input')
    document.body.appendChild(input)

    fireEvent.keyDown(input, { key: '/' })

    expect(navigateMock).not.toHaveBeenCalled()
    document.body.removeChild(input)
  })

  it('lets "/" type normally inside a contenteditable surface (the CodeMirror editor)', () => {
    render(<Root />)
    const editable = document.createElement('div')
    // jsdom doesn't implement the isContentEditable getter that
    // `contenteditable="true"` alone would set in a real browser, so it's
    // stubbed directly to exercise the same branch the production check reads.
    Object.defineProperty(editable, 'isContentEditable', { value: true })
    document.body.appendChild(editable)

    fireEvent.keyDown(editable, { key: '/' })

    expect(navigateMock).not.toHaveBeenCalled()
    document.body.removeChild(editable)
  })

  it('still opens search on Ctrl+K while typing in a text input', () => {
    render(<Root />)
    const input = document.createElement('input')
    document.body.appendChild(input)

    fireEvent.keyDown(input, { key: 'k', ctrlKey: true })

    expect(navigateMock).toHaveBeenCalledTimes(1)
    document.body.removeChild(input)
  })

  it('ignores a bare "k" without a modifier', () => {
    render(<Root />)
    fireEvent.keyDown(document, { key: 'k' })

    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('ignores Ctrl+Shift+K and Ctrl+/', () => {
    render(<Root />)
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true, shiftKey: true })
    fireEvent.keyDown(document, { key: '/', ctrlKey: true })

    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('stops listening after unmount', () => {
    const { unmount } = render(<Root />)
    unmount()
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })

    expect(navigateMock).not.toHaveBeenCalled()
  })
})

describe('__root — unknown URL', () => {
  it('says so and leads back to the agenda', () => {
    const { getByRole } = render(<NotFound />)
    expect(getByRole('heading', { name: "This page doesn't exist" })).toBeTruthy()

    fireEvent.click(getByRole('button', { name: 'Go to agenda' }))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/' })
  })
})

describe('THEME_CLASS', () => {
  // Read the stylesheet as text: jsdom does not evaluate @import or resolve
  // Tailwind, so asserting on computed styles here would prove nothing. The
  // failure this guards is a theme id whose class was never authored (or was
  // renamed in index.css alone) — which shows up as a theme that silently
  // falls back to :root instead of throwing.
  // Resolved from the project root (vitest's cwd) rather than import.meta.url,
  // which is an http: URL under the jsdom environment.
  const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')

  it.each(Object.entries(THEME_CLASS))('%s maps to a class defined in index.css', (_id, cls) => {
    expect(css).toContain(`.${cls} {`)
  })

  // index.html's inline pre-paint script can't import THEME_CLASS, so it
  // carries its own copy of the map; read it as text and pin the two together.
  it.each(Object.entries(THEME_CLASS))('%s is in the index.html pre-paint script map', (id, cls) => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')
    expect(html).toContain(`"${id}":"${cls}"`)
  })

  // The two themes of the restyle (#1754) were selectable as `-next` ids
  // before they became the Meridian pair; a stored one must still open in the
  // right theme, or no class is set and a light-theme user gets dark.
  it.each([
    ['meridian-next', 'meridian'],
    ['meridian-light-next', 'meridian-light'],
  ])('index.html migrates a stored %s to %s before paint', (stored, expected) => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ''
    localStorage.setItem('meridian_theme', stored)
    document.documentElement.className = ''
    // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call -- runs the shipped inline script as the browser would
    new Function(script)()
    expect(document.documentElement.classList.contains(expected)).toBe(true)
    expect(localStorage.getItem('meridian_theme')).toBe(expected)
    localStorage.clear()
    document.documentElement.className = ''
  })

  it('resolves prefers-color-scheme to the branded pair, not a borrowed palette', () => {
    expect(THEME_CLASS.light).toBe('meridian-light')
    expect(THEME_CLASS.dark).toBe('meridian')
  })

  it('exposes every theme except the two color-scheme aliases as selectable', () => {
    expect(THEME_IDS).not.toContain('light')
    expect(THEME_IDS).not.toContain('dark')
    expect(THEME_IDS).toContain('meridian')
    expect(THEME_IDS).toContain('meridian-light')
    expect(THEME_IDS).toHaveLength(Object.keys(THEME_CLASS).length - 2)
  })

  // The settings picker writes its own list — ids, labels and preview classes —
  // rather than deriving it from THEME_CLASS, because importing the root route
  // into the settings chunk would pull the entire app shell with it. These two
  // assertions are what keeps writing it twice honest: a theme added to one
  // side and not the other is either unreachable from the picker or a card
  // that selects an id next-themes will not resolve.
  it('offers exactly the selectable themes in the settings picker, plus System', () => {
    const offered = THEMES.map(t => t.id).filter(id => id !== 'system')
    expect([...offered].sort()).toEqual([...THEME_IDS].sort())
  })

  it('previews each theme with the same class the root route applies for it', () => {
    for (const { id, className } of THEMES) {
      if (id === 'system') {
        // No class of its own — it previews whichever branded theme the OS resolves to.
        expect(className).toBeUndefined()
        continue
      }
      expect(className).toBe(THEME_CLASS[id])
    }
  })
})
