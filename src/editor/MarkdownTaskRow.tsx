import { useLayoutEffect, useRef } from 'react'
import { CircleFadingArrowUp } from 'lucide-react'
import { Checkbox } from '@/components/primitives/checkbox'
import { IconButton } from '@/components/primitives/icon-button'
import { Input } from '@/components/primitives/input'
import { cn } from '@/lib/cn'
import { caretOffsetFromPoint } from '@/lib/caret'
import { useScrollIntoViewAboveKeyboard } from '@/hooks'

interface MarkdownTaskRowProps {
  text:            string
  done:            boolean
  onToggle:        () => void
  onPromote:       () => void
  // Inline editing — when editValue is provided the text becomes an input
  onClickText?:    () => void
  editValue?:      string
  onEditChange?:   (value: string) => void
  onEditCommit?:   () => void
  onEditCancel?:   () => void
}

export default function MarkdownTaskRow({
  text, done, onToggle, onPromote,
  onClickText, editValue, onEditChange, onEditCommit, onEditCancel,
}: MarkdownTaskRowProps) {
  const isEditing = editValue !== undefined
  const inputRef = useRef<HTMLInputElement>(null)
  const caretOffsetRef = useRef<number | null>(null)
  useScrollIntoViewAboveKeyboard(isEditing, inputRef)

  // Runs once per edit-session entry (not on every keystroke) so the caret
  // lands where the user tapped, overriding the input's own autofocus
  // placement, without fighting the user's cursor as they type afterward.
  useLayoutEffect(() => {
    if (!isEditing || !inputRef.current) return
    const len = inputRef.current.value.length
    const offset = caretOffsetRef.current == null ? len : Math.min(caretOffsetRef.current, len)
    inputRef.current.setSelectionRange(offset, offset)
  }, [isEditing])

  return (
    // --row-bg is opaque so a dragged row covers the ones it passes (SortableRow).
    <div className="flex items-center gap-2.5 min-h-13.5 px-2 py-1.5 rounded-sm bg-(--row-bg) transition-colors hover:bg-accent">
      <Checkbox
        className="size-5.5 border-[2.5px]"
        aria-label={`Mark ${text || 'task'} done`}
        checked={done}
        onCheckedChange={onToggle}
        onPointerDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
      />
      {isEditing ? (
        <Input
          ref={inputRef}
          // eslint-disable-next-line jsx-a11y/no-autofocus -- opens in response to a user click (promote to inline edit), not on page load
          autoFocus
          variant="ghost"
          aria-label="Task text"
          // The line-height is in rem (not em) so the row doesn't grow when the
          // font bumps to 16px on mobile — see text-base comment below.
          className={cn('flex-1 text-base sm:text-[1.03125rem] leading-[1.375rem] font-medium', done && 'text-muted-foreground')}
          value={editValue}
          onChange={e => onEditChange?.(e.target.value)}
          onBlur={onEditCommit}
          onKeyDown={e => {
            if (e.key === 'Enter')  { e.preventDefault(); onEditCommit?.() }
            if (e.key === 'Escape') { onEditCancel?.() }
          }}
        />
      ) : onClickText ? (
        <button
          type="button"
          className={cn('flex-1 min-w-0 text-left text-[1.03125rem] leading-[1.375rem] font-medium truncate cursor-text', done ? 'line-through text-muted-foreground' : 'text-foreground')}
          onClick={e => {
            caretOffsetRef.current = caretOffsetFromPoint(e.clientX, e.clientY)
            onClickText()
          }}
        >
          {text}
        </button>
      ) : (
        <span className={cn('flex-1 text-[1.03125rem] leading-[1.375rem] font-medium truncate', done ? 'line-through text-muted-foreground' : 'text-foreground')}>
          {text}
        </span>
      )}
      <IconButton
        label="Convert to item"
        title="Convert to item"
        className="text-muted-foreground hover:text-foreground"
        onMouseDown={e => { e.preventDefault(); e.stopPropagation(); onPromote() }}
      >
        <CircleFadingArrowUp size={15} />
      </IconButton>
    </div>
  )
}
