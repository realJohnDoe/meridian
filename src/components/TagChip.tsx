import { Plus, X, type LucideIcon } from 'lucide-react'
import { Badge, badgeVariants } from './primitives/badge'
import { cn } from '@/lib/cn'

interface TagChipProps {
  /** Display label shown on the chip. */
  label: string
  /** True when this chip represents a wikilink topic (indigo styling). */
  isTopic?: boolean
  /**
   * Interactive mode (entry editor):
   *  - Topics show an underline indicating they are clickable links.
   *  - Both tags and topics show an ✕ remove button.
   *  - Tags (the editor's participants) take the tint and border of a set property chip.
   */
  interactive?: boolean
  /** Called when the ✕ button is clicked (interactive mode only). */
  onRemove?: () => void
  /** Called when the chip label is clicked (interactive + topic only). */
  onNavigate?: () => void
  className?: string
}

/**
 * Unified chip for tags and topics.
 *
 * Display mode (cards, rows): non-interactive, no ✕, no underline.
 * Interactive mode (entry editor): underline on topics (nav link), ✕ on both.
 */
export default function TagChip({ label, isTopic, interactive, onRemove, onNavigate, className }: TagChipProps) {
  const removeButton = interactive && onRemove && (
    <button
      type="button"
      // Hit area extends right/vertically only: the topic button sits 2px to the left.
      className="relative p-0 flex items-center rounded-sm opacity-60 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring before:absolute before:-inset-y-3 before:-right-3 before:left-0 before:content-['']"
      onClick={e => { e.stopPropagation(); onRemove() }}
      aria-label={`Remove ${label}`}
    >
      <X size={9} />
    </button>
  )

  if (isTopic) {
    const canNavigate = interactive && onNavigate
    return (
      <Badge variant="link" className={className}>
        {canNavigate ? (
          // A sibling of removeButton, not a wrapper around it — Badge stays
          // a plain span so the two controls never nest (invalid HTML: a
          // <button> can't contain another <button>).
          <button
            type="button"
            className="relative cursor-pointer active:opacity-70 underline underline-offset-2 decoration-current-underline rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring before:absolute before:-inset-y-3 before:inset-x-0 before:content-['']"
            onClick={onNavigate}
          >
            {label}
          </button>
        ) : (
          label
        )}
        {removeButton}
      </Badge>
    )
  }

  return (
    <Badge variant="tag" className={cn(interactive && 'border-primary bg-primary-tint text-chip-tint-foreground', className)}>
      {label}
      {removeButton}
    </Badge>
  )
}

interface AddChipProps {
  /** Trigger label, e.g. "add to list" or "person". */
  label: string
  /** Instead of the plus, for a chip that changes a value rather than adding one. */
  icon?: LucideIcon
  /** Accessible name, where `label` alone doesn't say what the chip is for. */
  name?: string
  /** A value that is already set (e.g. the chosen date): tinted like a linked chip. Otherwise grey, like an unset property chip. */
  set?: boolean
  onClick: () => void
}

/**
 * "+ label" trigger button that opens an add-picker (participants, listed-on).
 * Grey like an unset property chip, so a button that adds something is not mistaken for
 * a value that is set; only `set` chips take the tint.
 * No min-height override: the pill look comes from the badge's fixed
 * border-radius being close to half its *natural* height — forcing a taller
 * box while keeping that radius fixed would flatten it into a rounded rect.
 */
export function AddChip({ label, icon, name, set, onClick }: AddChipProps) {
  const Icon = icon ?? Plus
  return (
    <button
      type="button"
      className={cn(badgeVariants({ variant: set ? 'link' : 'tag' }), !set && 'border-border', "relative cursor-pointer active:opacity-70 gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring before:absolute before:-inset-y-3 before:inset-x-0 before:content-['']")}
      aria-label={name}
      onClick={onClick}
    >
      <Icon size={9} />
      {label}
    </button>
  )
}
