import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { Profiler } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { routeTree } from './routeTree.gen'
import { AppErrorFallback } from '@/components'
import { startPerfJournal, recordRender } from '@/lib/perfJournal'

startPerfJournal()

// iOS Safari only applies :active (the pressed styles) once some touch listener
// exists on the document; this no-op is the standard way to opt in.
document.addEventListener('touchstart', () => {}, { passive: true })

// After a PWA update the old chunk hashes are gone from the cache. Reload so
// the new SW serves the updated bundles instead of crashing on a stale import;
// routes' lazyChunk() keeps its Suspense fallback up meanwhile, rather than
// flashing the error boundary.
window.addEventListener('vite:preloadError', () => { window.location.reload() })

export const router = createRouter({
  routeTree,
  // PROTOTYPE (#1657): the single-page phone build is framed, where the URL isn't ours.
  ...(import.meta.env.MODE === 'phone' && { history: createMemoryHistory({ initialEntries: ['/?variant=A'] }) }),
  basepath: import.meta.env.BASE_URL.replace(/\/$/, '') || '/',
  // Every route match (including root) is wrapped in its own CatchBoundary,
  // so this single fallback catches render-time throws app-wide instead of
  // white-screening the PWA — see AppErrorFallback.
  defaultErrorComponent: AppErrorFallback,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

createRoot(document.getElementById('root')!).render(
  <Profiler id="root" onRender={recordRender}>
    <RouterProvider router={router} />
  </Profiler>
)
