import { afterEach, beforeEach, vi } from 'vitest'

// Every test sees this date unless it sets its own, so fixtures can't expire
// (#1904). With no fake timers installed, setSystemTime mocks the date but no
// timers, and a later bare `vi.useFakeTimers()` starts from it. The real date
// comes back for the rest of a test that calls `vi.useRealTimers()`, or that
// passes a `toFake` list without 'Date'. Set here too, for dates read while a
// test file loads.
const FIXED_NOW = new Date(2026, 5, 15, 12)
vi.setSystemTime(FIXED_NOW)
beforeEach(() => {
  // A file may install one clock in `beforeAll` that must never be rewound
  // (useFixedClock in twoClientHarness.ts).
  if (!vi.isFakeTimers()) vi.setSystemTime(FIXED_NOW)
})

// Stands in for the `define` in vite.config.ts (AboutSettings.tsx reads
// __APP_VERSION__ as a bare global, replaced at build time). This standalone
// vitest.config.ts doesn't go through that build step, so without this the
// identifier is simply undeclared and throws a ReferenceError at render time.
;(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = 'test'

// Runs for every test file. Guarded so node-env (non-DOM) tests, which are
// most of the suite, pay no cost here.
if (typeof window !== 'undefined') {
  // jsdom 29 implements neither of these. ResponsiveModal (and anything using
  // useMediaQuery) calls window.matchMedia directly, so any render throws
  // without a stub. Default to "matches" for min-width queries so
  // ResponsiveModal renders the Radix Dialog branch, not the Vaul drawer.
  // eslint-disable-next-line @typescript-eslint/unbound-method, @typescript-eslint/no-unnecessary-condition -- polyfill assignment; DOM lib types claim this is always defined, but jsdom 29 doesn't implement it, so the guard is load-bearing at runtime
  window.matchMedia ??= ((query: string) =>
    ({
      matches: query.includes('min-width'),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList) as typeof window.matchMedia

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- lib types claim this is always defined, but jsdom 29 doesn't implement it, so the guard is load-bearing at runtime
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  // jsdom 30 still doesn't implement this either — embla-carousel-react (the
  // day/week/month/mini-month swipe carousels) reads it on mount to track
  // which slides are in view, and throws without a stub. Cast through
  // unknown, like the matchMedia stub above — a full IntersectionObserver
  // shape isn't worth chasing for a polyfill nothing here inspects.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- lib types claim this is always defined, but jsdom doesn't implement it, so the guard is load-bearing at runtime
  globalThis.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] { return [] }
  } as unknown as typeof IntersectionObserver

  // eslint-disable-next-line @typescript-eslint/unbound-method, @typescript-eslint/no-unnecessary-condition -- polyfill assignment; DOM lib types claim this is always defined, but jsdom 29 doesn't implement it, so the guard is load-bearing at runtime
  Element.prototype.scrollIntoView ??= () => {}

  // eslint-disable-next-line @typescript-eslint/unbound-method, @typescript-eslint/no-unnecessary-condition -- polyfill assignment; DOM lib types claim this is always defined, but jsdom 29 doesn't implement it, so the guard is load-bearing at runtime
  Element.prototype.scrollTo ??= () => {}

  const { cleanup } = await import('@testing-library/react')
  afterEach(cleanup) // vitest globals are off, so RTL's auto-cleanup never registers

  await import('@testing-library/jest-dom/vitest') // registers toBeInTheDocument, toHaveClass, etc.
}
