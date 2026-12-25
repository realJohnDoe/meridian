import { createRootRoute, retainSearchParams, Outlet, useNavigate, useRouter, useRouterState } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { startOfToday } from 'date-fns'
import { ThemeProvider, useTheme } from 'next-themes'
import { fmtISO } from '@/model'
import { useVisibleViewportCssVars } from '@/hooks'
import { restoreVaults, autoSyncTick, resetSyncBackoff, flushPendingPush, onVaultChanged, startCrossTabSync } from '@/storage'
import { requestScrollToToday, getCurrentDate, setCurrentDate, resetCalendarOnVaultChange } from '@/calendar'
import { flushActiveAutoSave } from '@/autoSaveFlushPort'
import { flushPendingDelete, onNavigationResolved } from '@/occurrenceActions'
import { onIdle } from '@/lib/idle'
import { Toaster } from '@/components/ui/sonner'
import { Button } from '@/components/primitives/button'
import { PrototypeBar } from '@/prototypeMeanwhile/PrototypeBar'
import { isVariant, type Variant } from '@/prototypeMeanwhile/model'
import { DeviceMoveOffer } from './-deviceMoveOffer'
import { CenteredMessage } from './-centeredMessage'

export const Route = createRootRoute({
  // PROTOTYPE (#1657): `?variant=` survives navigation.
  validateSearch: (s: Record<string, unknown>): { variant?: Variant } => ({ variant: isVariant(s.variant) ? s.variant : undefined }),
  search: { middlewares: [retainSearchParams(['variant'])] },
  component: Root,
  notFoundComponent: NotFound,
})

function NotFound() {
  const navigate = useNavigate()
  return (
    <CenteredMessage title="This page doesn't exist">
      <Button onClick={() => void navigate({ to: '/' })}>Go to agenda</Button>
    </CenteredMessage>
  )
}

/**
 * Maps each theme id to the class applied on <html>.
 *
 * next-themes resolves the `system` theme to the literal names `light` and
 * `dark`, so those two keys are what point `prefers-color-scheme` at our own
 * branded pair rather than at one of the borrowed editor palettes. Every
 * other entry maps an explicit theme id to its own class — including
 * `meridian`, so a `meridian_theme` already in localStorage keeps resolving
 * across this change.
 */
export const THEME_CLASS: Record<string, string> = {
  light:              'meridian-light',
  dark:               'meridian',
  meridian:           'meridian',
  'meridian-light':   'meridian-light',
  'tokyo-night':      'tokyo-night',
  'catppuccin-latte': 'catppuccin-latte',
  'catppuccin-mocha': 'catppuccin-mocha',
  'rose-pine-dawn':   'rose-pine-dawn',
  'solarized-light':  'solarized-light',
  'solarized-dark':   'solarized-dark',
  dracula:            'dracula',
}

/**
 * Selectable theme ids — every THEME_CLASS key except the two
 * `prefers-color-scheme` aliases, which are resolution targets rather than
 * themes a user picks. Derived rather than written out so the list and the
 * class map cannot drift apart.
 */
export const THEME_IDS = Object.keys(THEME_CLASS).filter(id => id !== 'light' && id !== 'dark')

/** Marks the one theme-color tag this module owns, so it is never confused
 *  with the static tags index.html ships. */
const SYNCED_ATTR = 'data-theme-synced'

/** Probe for detecting a color canvas refused to parse — see toHex(). Any
 *  value works as long as no theme would plausibly resolve to it. */
const PARSE_PROBE = '#ff00ff'

/**
 * Normalizes any CSS <color> to "#rrggbb", or null when it does not parse.
 *
 * Hex is not required by the spec — `content` takes any CSS <color>, oklch()
 * included — but it is the form every engine can read, so normalizing costs
 * nothing in compliance and buys compatibility. It also gamut-clamps: our
 * darkest surfaces sit fractionally outside sRGB, and the computed value for
 * those serializes with negative channels (`color(srgb -0.0006 …)`), which is
 * valid CSS but a poor thing to hand a status bar.
 *
 * Canvas rejects an unparseable fillStyle *silently*, keeping the previous
 * value, so the assignment is probed rather than trusted — otherwise a colour
 * that failed to parse would come back as an accidental #000000.
 */
function toHex(cssColor: string): string | null {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = PARSE_PROBE
  ctx.fillStyle = cssColor
  if (ctx.fillStyle === PARSE_PROBE && cssColor.trim().toLowerCase() !== PARSE_PROBE) return null
  ctx.fillRect(0, 0, 1, 1)
  const data = ctx.getImageData(0, 0, 1, 1).data
  return `#${Array.from(data.subarray(0, 3), v => v.toString(16).padStart(2, '0')).join('')}`
}

/**
 * The tag ThemeColorSync drives, created on first use.
 *
 * Placement is load-bearing, not cosmetic. To obtain a page's theme colour the
 * UA walks the theme-color elements *in tree order* and returns the first one
 * whose media matches, so this tag has to precede the static tags in
 * index.html: appended after them it would be dead weight, because their
 * prefers-color-scheme queries already match whenever the JS value differs
 * from the system appearance — exactly the case this exists to cover. It
 * carries no media attribute of its own, so once present it always wins.
 *
 * The static tags stay useful behind it: they paint the first frame before
 * React mounts, cover JS being unavailable, and — since a *parse failure* also
 * advances the algorithm to the next candidate — catch a value this hands over
 * that the UA cannot read.
 */
function syncedThemeColorMeta(): HTMLMetaElement {
  const existing = document.querySelector<HTMLMetaElement>(`meta[${SYNCED_ATTR}]`)
  if (existing) return existing

  const meta = document.createElement('meta')
  meta.setAttribute('name', 'theme-color')
  meta.setAttribute(SYNCED_ATTR, '')

  const first = document.querySelector('meta[name="theme-color"]')
  if (first?.parentNode) first.parentNode.insertBefore(meta, first)
  else document.head.appendChild(meta)
  return meta
}

/**
 * Points the OS status bar at the active theme's surface colour.
 *
 * A progressive enhancement, deliberately: rewriting a theme-color tag's
 * content is what the HTML standard prescribes — UAs must re-run the theme
 * colour algorithm when a theme-color element's content attribute changes — so
 * this is correct wherever that is implemented, and simply inert where it is
 * not. Firefox for Android is currently in the latter camp
 * (https://bugzil.la/1464696); it needs no special-casing here and will start
 * working on its own once that is fixed.
 */
function ThemeColorSync() {
  // `resolvedTheme` is the dependency that matters, not `theme`: on the
  // system setting `theme` stays the constant 'system' while the OS flipping
  // light/dark moves only `resolvedTheme`, and keying off `theme` alone would
  // leave the status bar painted for the previous appearance.
  const { theme, resolvedTheme } = useTheme()
  useEffect(() => {
    // next-themes applies the new theme's class in its own effect on
    // ThemeProvider, which — being our parent — commits *after* this effect
    // (React fires effects child-first). Reading the computed style here
    // would therefore always see the previous theme. Deferring to the next
    // frame lets that effect land first.
    const raf = requestAnimationFrame(() => {
      // --background is the app column and topbar; the topbar is what extends
      // up under the status bar via safe-area-inset-top. html itself paints
      // --backdrop, the letterbox behind the 430px column, which a phone never
      // shows — matching the bar to that reads as near-black.
      const hex = toHex(getComputedStyle(document.documentElement).getPropertyValue('--background'))
      if (hex) syncedThemeColorMeta().setAttribute('content', hex)
    })
    return () => cancelAnimationFrame(raf)
  }, [theme, resolvedTheme])
  return null
}

/**
 * Publishes --vv-top/--vv-height/--kb-inset on <html>, once for the whole app.
 * Mounted here rather than per-consumer so every keyboard-aware surface reads
 * one measurement taken by one subscriber; see hooks/use-visual-viewport.ts.
 */
function VisibleViewportVars() {
  useVisibleViewportCssVars()
  return null
}

/**
 * Global "open search" shortcut: Cmd/Ctrl+K, plus a bare "/" outside
 * text-editing surfaces (the GitHub/Slack convention — a bare "/" still has
 * to type as a literal slash inside inputs, textareas and CodeMirror's
 * contenteditable).
 *
 * Mounted once at the root rather than in `_app.tsx` (where the search bar
 * itself lives) because Root is the one component mounted across all three
 * route shells, and a document-level keydown listener has to sit somewhere
 * that's always around to catch it. It only acts under `/_app` though — the
 * search bar is `_app` furniture (see -searchBar.tsx), so on `_entry.*` or
 * `settings.*` there is nothing on screen for the shortcut to open, and it
 * no-ops rather than jumping the user off the page they're on.
 */
function SearchShortcut() {
  const navigate = useNavigate()
  const inAppShell = useRouterState({ select: s => s.matches.some(m => m.routeId === '/_app') })

  useEffect(() => {
    if (!inAppShell) return
    function onKeyDown(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey
      const isModK = mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k'
      const isSlash = e.key === '/' && !mod && !e.shiftKey && !e.altKey
      if (!isModK && !isSlash) return

      const target = e.target as HTMLElement | null
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (isSlash && typing) return

      e.preventDefault()
      void navigate({ to: '.' as const, search: (prev: Record<string, unknown>) => ({ ...prev, sq: (prev.sq as string | undefined) ?? '' }) })
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [navigate, inAppShell])

  return null
}

function Root() {
  // Tracks the calendar day the app was last known to be on, so a resume
  // after a multi-day background suspend (mobile PWAs freeze timers rather
  // than reload) can tell "today changed while we were away" from an
  // ordinary tab switch and move the calendar to the new today accordingly.
  const lastActiveDayRef = useRef(startOfToday().getTime())
  const router = useRouter()

  // Warm the entry route's chunk once the app is idle. Entries are opened by
  // imperative navigate() calls, not <Link>, so defaultPreload never fires for
  // them; without this the first tap on an entry also parses CodeMirror.
  // Code only: no route has a loader, so this has no data side effects.
  useEffect(() => onIdle(() => {
    router.loadRouteChunk(router.routesById['/_entry/entry/$vault/$slug'])?.catch(() => {})
  }, 5_000), [router])

  useEffect(() => {
    void restoreVaults()
    // Before the first sync, not after: a second tab (or the installed PWA)
    // shares this one's IndexedDB but not its store, and whatever it writes
    // while this one is restoring is only ever announced once. See
    // startCrossTabSync.
    const stopCrossTabSync = startCrossTabSync()
    const intervalId = setInterval(autoSyncTick, 60_000)
    const onOnline = () => { resetSyncBackoff(); autoSyncTick() }
    // Commits a still-pending debounced editor autosave, if one exists,
    // before pushing whatever is now in the cache — in that order, so the
    // push sees the row it just committed rather than scanning a cache that
    // is still one edit behind. Both calls happen in this one handler rather
    // than as two separately registered listeners so the ordering does not
    // depend on addEventListener's registration order.
    // The pending delete is persisted before the push, for the same reason.
    const flushAll = () => { flushActiveAutoSave(); flushPendingDelete(); flushPendingPush() }
    const stopNavWatch = router.subscribe('onResolved', onNavigationResolved)
    const onVisible = () => {
      if (document.visibilityState !== 'visible') {
        // Best-effort: push anything dirty before the tab is backgrounded (or
        // closed) instead of waiting up to 60s for the next autoSyncTick.
        // The next activation's own syncOnActivate() is the guarantee (its
        // pushDirty leg rescues whatever this missed) — this just narrows the
        // window in the common case.
        flushAll()
        return
      }
      autoSyncTick()
      const day = startOfToday().getTime()
      if (day === lastActiveDayRef.current) return
      // Follow the day change only if the selected day *was* today: a day
      // the user deliberately browsed to stays put, as in other calendars.
      const wasToday = getCurrentDate() === fmtISO(new Date(lastActiveDayRef.current))
      lastActiveDayRef.current = day
      if (!wasToday) return
      const todayKey = fmtISO(new Date(day))
      // Day/Week/Month: the URL owns the selected day, so move it there and
      // let the route mirror it. Elsewhere there is no route param to move.
      const view = /^\/(day|week|calendar)\//.exec(router.state.location.pathname)?.[1]
      if (view) {
        void router.navigate({ to: `/${view}/$date` as '/day/$date', params: { date: todayKey }, replace: true })
      } else {
        requestScrollToToday()
        setCurrentDate(todayKey)
      }
    }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)
    // visibilitychange doesn't always fire reliably before a tab/PWA is
    // actually torn down (notably iOS Safari) — pagehide is the more reliable
    // "about to go away" signal, so back it up here too.
    window.addEventListener('pagehide', flushAll)
    return () => {
      clearInterval(intervalId)
      stopCrossTabSync()
      stopNavWatch()
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pagehide', flushAll)
    }
  }, [router])

  // When a vault activates with *different* content, discard the previous
  // vault's calendar-view state (saved agenda scroll, cached occurrence
  // expansions, cached agenda sections — see resetCalendarOnVaultChange). That
  // reset also re-targets the agenda at today, so nothing further is needed.
  //
  // Registered here — not in AgendaPage — because the root route stays
  // mounted across every route, including auth callbacks: a vault switch made
  // while in the editor, month, day, or a list view would otherwise be
  // missed (AgendaPage is unmounted then), leaving the next agenda visit to
  // restore a stale, cross-vault offset near the top.
  //
  // `contentReplaced` is false on the cache-first restore, where the vault
  // being activated is the one already painted from Dexie. Resetting there
  // threw away the expansion and grouping the first paint had just built — and
  // since that emission is gated on an OAuth refresh plus two GitHub round
  // trips, it landed as a visible correction up to a second in. The agenda
  // seeds itself at today from viewState's default now, so there is genuinely
  // nothing to do on that path.
  useEffect(() => onVaultChanged(({ contentReplaced }) => {
    if (!contentReplaced) return
    resetCalendarOnVaultChange()
  }), [])

  return (
    <ThemeProvider
      attribute="class"
      themes={THEME_IDS}
      value={THEME_CLASS}
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      storageKey="meridian_theme"
      // next-themes' own pre-paint <script> never runs client-side (React
      // skips it and logs an error); index.html carries the real one.
      scriptProps={{ type: 'application/json' }}
    >
      <ThemeColorSync />
      <VisibleViewportVars />
      <SearchShortcut />
      <div id="app" className="flex flex-col">
        <Outlet />
      </div>
      <PrototypeBar />
      <DeviceMoveOffer />
      <Toaster duration={10_000} />
    </ThemeProvider>
  )
}
