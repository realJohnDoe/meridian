import { CornerDownLeft } from 'lucide-react'

/** Marks the row the Enter key acts on, at the row's right edge. */
export function EnterHint() {
  return <CornerDownLeft size={14} aria-hidden className="relative z-20 ml-auto shrink-0 self-center text-muted-foreground pointer-events-none" />
}
