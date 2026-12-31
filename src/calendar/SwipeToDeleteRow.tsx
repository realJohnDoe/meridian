import { useRef, useEffect, useEffectEvent, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import type { Occurrence } from '@/types'

interface Props {
  occ: Occurrence
  onSwipeDelete: (occ: Occurrence) => (() => void)
  /** View-only vaults (an iCal subscription) have no source to write back to — see hooks/useEntryAccess. */
  disabled?: boolean
  children: ReactNode
}

/**
 * The swipe-to-delete gesture, shared by every agenda row that offers it
 * (AgendaRow, AgendaOverdueGroupRow). Deletes whatever `occ` is passed —
 * callers decide what that occurrence represents; for a grouped overdue row
 * that's the oldest occurrence standing in for the series, and deleting it
 * has exactly the same effect the row's checkbox already has: the count
 * drops by one and the next-oldest becomes the representative.
 */
export default function SwipeToDeleteRow({ occ, onSwipeDelete, disabled, children }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const hintRef = useRef<HTMLDivElement>(null)
  const iconRef = useRef<SVGSVGElement>(null)

  // Always the latest props, though the touch listeners below attach only once.
  const beginDelete = useEffectEvent(() => onSwipeDelete(occ))

  // Swipe-to-delete: touchmove must call preventDefault() to block scroll while
  // the user is swiping horizontally. JSX onTouchMove cannot do that (passive by
  // default in modern browsers), so we use raw addEventListener with passive:false.
  useEffect(() => {
    // Guard: should never be null when mounted, but required for type safety.
    if (!wrapRef.current || !rowRef.current || !hintRef.current || !iconRef.current) return
    if (disabled) return
    // Non-null assertions: narrowing doesn't carry into nested closure functions,
    // so we re-bind as non-nullable types here.
    const wrap  = wrapRef.current
    const row   = rowRef.current
    const hintL = hintRef.current
    const icon  = iconRef.current

    // Commit distance is a fixed physical distance, not a fraction of the
    // row's width. iOS/Android swipe-action patterns (Mail, Gmail, Files)
    // commit once the action itself is comfortably exposed — a distance that
    // doesn't grow with the screen. A row-width fraction does grow with it,
    // which is exactly why the old 50%-of-row-width rule felt fine on a
    // phone (~150-200px) but made an iPad row (easily 700-1000px) require
    // dragging 350-500px to delete.
    const COMMIT_PX = 96
    let sx = 0, sy = 0, tracking = false, blocked = false, armed = false
    let deleteTimeout: ReturnType<typeof setTimeout> | undefined

    function onTouchStart(e: TouchEvent) {
      const t = e.touches[0]!  // a touch event always carries at least one touch
      sx = t.clientX
      sy = t.clientY
      tracking = false
      blocked = false
      armed = false
      row.style.animation = 'none'
      row.style.transition = 'none'
    }

    function onTouchMove(e: TouchEvent) {
      const t = e.touches[0]!
      const dx = t.clientX - sx
      const dy = t.clientY - sy
      if (!tracking) {
        if (Math.abs(dy) > Math.abs(dx)) { blocked = true; return }
        if (dx > 0) { blocked = true; return }
        tracking = true
      }
      if (blocked) return
      e.preventDefault()
      const rowW = wrap.offsetWidth || 320
      const clamped = Math.min(Math.max(dx, -rowW), 0)
      row.style.setProperty('--swipe-x', `${clamped}px`)
      hintL.classList.toggle('active', dx < -8)
      // Bump the icon the instant the drag crosses the commit threshold,
      // rather than growing it continuously with drag progress — a discrete
      // "you're past the point of no return" cue instead of a gradual one,
      // which reads more clearly as the moment the release action changes.
      const nowArmed = dx <= -COMMIT_PX
      if (nowArmed !== armed) {
        armed = nowArmed
        icon.style.setProperty('--icon-scale', armed ? '1.18' : '1')
      }
    }

    function springBack() {
      row.style.transition = 'transform .28s cubic-bezier(.4,0,.2,1)'
      row.style.setProperty('--swipe-x', '0px')
      hintL.classList.remove('active')
      icon.style.setProperty('--icon-scale', '1')
    }

    function onTouchEnd() {
      if (blocked || !tracking) {
        row.style.transition = ''
        row.style.setProperty('--swipe-x', '0px')
        hintL.classList.remove('active')
        return
      }
      const rowW = wrap.offsetWidth || 320
      hintL.classList.remove('active')
      icon.style.setProperty('--icon-scale', '1')
      if (armed) {
        // Phase 1: show toast immediately (before animation completes).
        // beginSwipeDelete() returns applyDelete — the function that actually
        // removes the item from the store once the exit animation is done.
        const applyDelete = beginDelete()
        // Kick off slide + collapse simultaneously.
        wrap.style.height = wrap.offsetHeight + 'px'
        wrap.style.overflow = 'hidden'
        wrap.getBoundingClientRect()  // force reflow so the fixed height is registered
        row.style.transition = 'transform .22s cubic-bezier(.4,0,.2,1)'
        row.style.setProperty('--swipe-x', `-${rowW}px`)
        wrap.style.transition = 'height .22s ease, opacity .22s ease'
        wrap.style.height = '0'
        wrap.style.opacity = '0'
        // Phase 2: remove from store after animation so React unmounts cleanly.
        deleteTimeout = setTimeout(() => applyDelete(), 230)
      } else {
        springBack()
      }
    }

    row.addEventListener('touchstart', onTouchStart, { passive: true })
    row.addEventListener('touchmove', onTouchMove, { passive: false })
    row.addEventListener('touchend', onTouchEnd, { passive: true })
    // An interrupted gesture (a call, a system swipe) never deletes, however far it got.
    row.addEventListener('touchcancel', springBack, { passive: true })
    return () => {
      row.removeEventListener('touchstart', onTouchStart)
      row.removeEventListener('touchmove', onTouchMove)
      row.removeEventListener('touchend', onTouchEnd)
      row.removeEventListener('touchcancel', springBack)
      clearTimeout(deleteTimeout)
    }
  }, [disabled]) // listeners are stable; they delete through the effect event

  return (
    // overflow-hidden clips the delete panel to the row's rounded corners and
    // the horizontal slide. Callers own any outer box whose
    // shadow (the flash on a new entry) would otherwise be clipped here.
    <div className="relative overflow-hidden rounded-sm" ref={wrapRef}>
      {/* Full-bleed red backdrop, same box as the row it sits behind — it
          doesn't fade or saturate in, it's simply uncovered as the row (and
          the card inside it) slides away. display and layout (flex) driven
          by CSS (.swipe-hint/.active) rather than an inline `flex` utility —
          see index.css for why display:none/flex, not opacity, gates this.
          rounded-sm here matches the row's own (see .swipe-row's rounding
          below) purely for belt-and-suspenders: wrap's clip already applies
          the same shape at rest. */}
      <div
        ref={hintRef}
        className="swipe-hint absolute inset-0 items-center justify-end gap-2.5 px-5 pointer-events-none z-0 bg-destructive rounded-sm"
      >
        <Trash2
          ref={iconRef}
          size={18}
          strokeWidth={2.5}
          className="shrink-0 stroke-primary-foreground fill-none [transform:scale(var(--icon-scale,1))] transition-transform duration-200 [transition-timing-function:cubic-bezier(.34,1.56,.64,1)]"
        />
        <span className="text-xs font-bold text-primary-foreground whitespace-nowrap">Delete</span>
      </div>

      {/* Main row — transform driven by CSS (.swipe-row). rounded-sm
          overflow-hidden here (not just on wrap) makes this box's own clip
          shape track the card it contains exactly, at every translateX
          offset while dragging — not just at rest. Without it, this row is a
          plain unrounded rectangle sitting behind the card's own rounded
          corners; as it slides, that rectangle's square corners peek out
          past the card's rounded ones, right at the seam with the red
          backdrop, reading as a sharp notch cut into the reveal. It has no fill
          of its own: the line is opaque, in the colour of its sheet. */}
      <div ref={rowRef} className="swipe-row relative z-10 touch-pan-y select-none rounded-sm overflow-hidden">
        {children}
      </div>
    </div>
  )
}
