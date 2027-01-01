import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import type { ErrorComponentProps } from '@tanstack/react-router'
import { Button } from '@/components/primitives/button'
import { PageSkeleton } from '@/components/primitives/page-skeleton'

// Set by main.tsx when Vite reports a failed dynamic import after a deploy.
let reloadingForNewBuild = false
// A reload normally lands well inside this. If it hasn't, the page is stuck
// rather than reloading, so show the error and its "Reload app" button.
const RELOAD_WAIT_MS = 10_000

/**
 * Reload the page to pick up the new build. Vite fires `vite:preloadError`
 * before the failed import's rejection reaches React, so the boundary below
 * can already be showing the error — this flag lets it show a skeleton instead
 * until the reload lands. Route chunks (TanStack's own lazy components) reject
 * through the boundary, unlike `lazyChunk()` which waits; the browser's error
 * text varies, so the flag is the signal rather than the message.
 */
export function reloadForNewBuild() {
  reloadingForNewBuild = true
  window.location.reload()
}

// Router-level defaultErrorComponent (wired in main.tsx) — every route match,
// including root, is wrapped in its own CatchBoundary, so this is the single
// fallback for any render-time throw anywhere in the app. Without it a bad
// occurrence, frontmatter shape, or wikilink resolution white-screens the
// whole offline-first PWA with no recovery path.
export default function AppErrorFallback({ error, reset }: ErrorComponentProps) {
  const [reloadStalled, setReloadStalled] = useState(false)
  useEffect(() => {
    if (!reloadingForNewBuild) return
    const timer = setTimeout(() => {
      reloadingForNewBuild = false
      setReloadStalled(true)
    }, RELOAD_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])
  if (reloadingForNewBuild && !reloadStalled) return <PageSkeleton />
  console.error(error)
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <AlertTriangle className="text-destructive-text" size={32} />
      <div className="space-y-1">
        {reloadStalled ? (
          <>
            <p className="font-heading text-lg font-semibold text-foreground">Couldn't load the latest version</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Check your connection, then reload to get the update.
            </p>
          </>
        ) : (
          <>
            <p className="font-heading text-lg font-semibold text-foreground">Something went wrong</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              {error instanceof Error ? error.message : 'An unexpected error occurred.'}
            </p>
          </>
        )}
      </div>
      <div className="flex gap-2">
        <Button variant="outline" onClick={reset}>Try again</Button>
        <Button variant="outline" asChild>
          <Link to="/" onClick={reset}>Go to agenda</Link>
        </Button>
        <Button onClick={() => window.location.reload()}>Reload app</Button>
      </div>
    </div>
  )
}
