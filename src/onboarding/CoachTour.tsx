import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useStore } from '@/store'
import { isTourDone, markTourDone } from './tourState'
import { Button } from '@/components/primitives/button'
import { useResetOnChange, useFocusTrap } from '@/hooks'

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

/**
 * Whether this page load was on the agenda. Read from the navigation entry, not
 * `location`: this module's chunk can load after the app has navigated.
 */
function openedOnAgenda(): boolean {
  const url = performance.getEntriesByType('navigation')[0]?.name
  return !url || new URL(url).pathname === import.meta.env.BASE_URL
}

interface Step {
  title: string
  body: string
  /** Side-effects to run before the step shows (navigation, sidebar). */
  before?: () => Promise<void> | void
}

interface Props {
  /** The sidebar is a sheet behind the topbar's menu button (below `lg`). */
  isMobile: boolean
  setSidebarOpen: (open: boolean) => void
  /** The Agenda root (closes editor, clears search params) or the add-vault wizard. */
  goTo: (to: '/' | '/settings/vault/new') => void
}

export default function CoachTour({ isMobile, setSidebarOpen, goTo }: Props) {
  // The tour is for someone who has not connected anything yet, so the two
  // vaults the app registers itself don't count.
  const hasRealVault = useStore(s => s.vaults.some(v => v.kind !== 'example' && v.kind !== 'device'))
  const vaultLoading = useStore(s => s.vaultLoading)

  const [active, setActive] = useState(false)
  const [stepIndex, setStepIndex] = useState(0)
  const cardRef = useRef<HTMLDivElement>(null)

  // The card sits at z-tour over an app that stays visible and clickable on
  // purpose — the tour points at the agenda, the search bar and the menu — so
  // it can't be a ResponsiveModal: radix's backdrop would black out the very
  // thing each step is pointing at. The tour never opens the phone's sidebar
  // sheet, which is modal and would hide the card from assistive tech, but a
  // tap on the menu button still can. The sheet sets `pointer-events: none` on
  // <body>, so the card opts back in with `pointer-events-auto`. It still
  // owes a keyboard user the other half of `role="dialog" aria-modal`, so the
  // trap is explicit. Skip/Done (and Escape, below) are the ways out.
  useFocusTrap(cardRef, active)

  // A short spatial orientation only — concepts are taught by the vault notes
  // themselves (open "Welcome to Meridian"). Purely Next/Back: nothing
  // auto-advances, so trying the app out never desyncs or kills the tour.
  const steps = useMemo<Step[]>(() => [
    {
      title: 'Welcome to Meridian',
      body: 'Meridian keeps your tasks, events, and notes as plain Markdown files in a folder that you own. Here\'s a quick look at where things live.',
      before: async () => {
        setSidebarOpen(false)
        goTo('/')
        await sleep(100)
      },
    },
    {
      title: 'Your Agenda',
      body: 'Dated tasks and events appear here, by day. Tap any card to open it — start with “Welcome to Meridian” to learn the ideas at your own pace.',
      before: async () => {
        setSidebarOpen(false)
        goTo('/')
        await sleep(200)
      },
    },
    {
      title: 'Search & create',
      body: `Type in the search bar to find any note, event, or task — including undated ones. Press Enter to add what you typed as a new entry, or ${isMobile ? 'tap More details' : 'tap +'} to fill in its details first.`,
      before: async () => {
        goTo('/')
        await sleep(150)
      },
    },
    {
      title: 'The menu',
      body: `${isMobile
        ? 'Tap the menu button at the top left to switch between Agenda, Month, Week, and Day.'
        : 'Use the sidebar to switch between Agenda, Month, Week, and Day, and manage or share folders and calendars in Settings.'
      } Edits to the Tutorial\'s notes reset when you reload; entries you add are kept on this device. Connect a folder to keep them as files you own.`,
      before: () => goTo('/'),
    },
  ], [isMobile, setSidebarOpen, goTo])

  // Auto-start once, before any real vault exists (never again after
  // Skip/Done). Gated on `vaultLoading` rather than `hasRealVault` alone:
  // `vaultLoading` starts `true` at store creation and flips to `false` once
  // the async restore settles, so that flip is a real change `useResetOnChange`
  // can catch on both a brand-new visit (nothing to restore) and a returning
  // one — checking `hasRealVault` alone would fire this on mount, before
  // restore has had a chance to populate `vaults`, misreading a returning
  // user as a newcomer. A deep link skips it without marking it done, so it
  // starts the next time the app opens on the agenda.
  useResetOnChange([vaultLoading, hasRealVault], () => {
    if (!vaultLoading && !hasRealVault && !isTourDone() && openedOnAgenda()) {
      setActive(true)
    }
  })

  const advance = useCallback(() => {
    setStepIndex(i => i + 1)
  }, [])

  const back = useCallback(() => {
    // Back is disabled on step 1, which would drop its focus to <body>, out of
    // reach of Escape.
    if (stepIndex === 1) cardRef.current?.focus()
    setStepIndex(i => Math.max(0, i - 1))
  }, [stepIndex])

  const finish = useCallback(() => {
    markTourDone()
    setActive(false)
    setSidebarOpen(false)
  }, [setSidebarOpen])

  const dismiss = useCallback(() => {
    finish()
    goTo('/')
  }, [finish, goTo])

  const connectFolder = useCallback(() => {
    finish()
    goTo('/settings/vault/new')
  }, [finish, goTo])

  // Escape dismisses, like Skip. Bound to the card rather than the document
  // because the app behind stays interactive: an Escape aimed at something the
  // user opened on top (the search overlay has its own document-level
  // listener) must not close the tour out from under it as well. Focus is
  // trapped in the card, so an Escape meant for the tour always originates
  // here.
  useEffect(() => {
    const card = cardRef.current
    if (!active || !card) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); dismiss() }
    }
    card.addEventListener('keydown', onKeyDown)
    return () => card.removeEventListener('keydown', onKeyDown)
  }, [active, dismiss])

  // Run each step's before() side-effects (navigation, sidebar) on change.
  useEffect(() => {
    if (!active) return
    void steps[stepIndex]?.before?.()
  }, [active, stepIndex, steps])

  if (!active) return null

  const step = steps[stepIndex]
  if (!step) return null
  const isLast = stepIndex === steps.length - 1

  return (
    <>
      {/* Popover card — pinned to a safe on-screen position via responsive
          utilities: near-full-width above the search bar on mobile, a fixed
          320px card bottom-centered from `sm` up. Always within the viewport. */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Tour: ${step.title}`}
        tabIndex={-1}
        className="pointer-events-auto fixed z-tour outline-none flex max-h-[70dvh] flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-card p-4 shadow-2xl
          inset-x-4 bottom-[calc(6rem_+_env(safe-area-inset-bottom,0px))]
          sm:inset-x-auto sm:left-1/2 sm:w-80 sm:-translate-x-1/2
          [:root:has([data-sonner-toast])_&]:bottom-[calc(var(--toast-bottom)_+_6rem)]"
      >
        {/* Header row */}
        <div className="flex items-center justify-between">
          <span className="text-2xs font-semibold text-muted-foreground uppercase tracking-wide">
            {stepIndex + 1} / {steps.length}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="-my-1.5 -mr-2 h-7 px-2 text-2xs text-muted-foreground"
            onClick={dismiss}
            aria-label="Skip tour"
          >
            Skip
          </Button>
        </div>

        {/* Content */}
        <div className="flex flex-col gap-1">
          <p className="font-heading text-lg font-semibold text-foreground leading-snug">{step.title}</p>
          <p className="text-sm text-muted-foreground leading-relaxed">{step.body}</p>
        </div>

        {/* Navigation */}
        <div className="flex items-center justify-between pt-0.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-sm text-muted-foreground"
            onClick={back}
            disabled={stepIndex === 0}
          >
            ← Back
          </Button>
          <div className="flex gap-2">
            {isLast && (
              <Button variant="outline" size="sm" className="h-8 px-3 text-sm" onClick={connectFolder}>
                Connect a folder
              </Button>
            )}
            <Button
              size="sm"
              className="h-8 px-4 text-sm"
              onClick={isLast ? dismiss : advance}
            >
              {isLast ? 'Done' : 'Next →'}
            </Button>
          </div>
        </div>
      </div>
    </>
  )
}
