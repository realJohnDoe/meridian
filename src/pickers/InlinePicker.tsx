import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Command, CommandInput, CommandList } from '@/components/ui/command'
import { CommandItem } from '@/components/primitives/command-item'
import { useFloatingCombobox } from '@/hooks'
import { cn } from '@/lib/cn'
import { FloatingComboboxList } from './FloatingComboboxList'

interface Props {
  /** The closed state: a button that calls `open`. */
  trigger:          (open: () => void) => ReactNode
  /** The suggestions, only rendered while open. `close` is for after a pick. */
  children:         (query: string, close: () => void) => ReactNode
  placeholder:      string
  className?:       string
  inputClassName?:  string
  listClassName:    string
  onInputKeyDown?:  (e: KeyboardEvent<HTMLInputElement>, query: string, close: () => void) => void
  /** The picker closed. With this set, where the focus goes is up to the caller. */
  onClose?:         () => void
}

/**
 * The message for a list with nothing to pick. A disabled option, not
 * `CommandEmpty`: a listbox holding text but no option fails ARIA.
 */
export function NoSuggestions({ children }: { children: ReactNode }) {
  return <CommandItem disabled className="justify-center py-6 text-muted-foreground data-[disabled=true]:opacity-100">{children}</CommandItem>
}

/** A button that turns into a search input with a floating list of suggestions. */
export function InlinePicker({ trigger, children, placeholder, className, inputClassName, listClassName, onInputKeyDown, onClose }: Props) {
  const [state, setState] = useState<'closed' | 'open' | 'refocus'>('closed')
  const [query, setQuery] = useState('')
  const open = state === 'open'

  function close(refocus = true) {
    setState(refocus && !onClose ? 'refocus' : 'closed')
    setQuery('')
    onClose?.()
  }
  // A click elsewhere keeps the focus wherever it landed.
  const { anchorRef, listRef, placement } = useFloatingCombobox(open, reason => { close(reason === 'escape') })

  // The button only exists again once the input is gone.
  useEffect(() => {
    if (state === 'refocus') anchorRef.current?.querySelector('button')?.focus()
  }, [state, anchorRef])

  return (
    <div ref={anchorRef} className={className}>
      {open ? (
        <Command shouldFilter={false} className="contents">
          {/* CommandInput takes no className for the box around its input. */}
          <div
            className={cn(
              'border border-input bg-background',
              '**:data-[slot=command-input-wrapper]:h-auto **:data-[slot=command-input-wrapper]:border-b-0',
              inputClassName,
            )}
          >
            <CommandInput
              // text-base below sm: iOS Safari auto-zooms on focus of inputs under 16px
              className="text-base sm:text-sm"
              placeholder={placeholder}
              value={query}
              onValueChange={setQuery}
              onKeyDown={e => { onInputKeyDown?.(e, query, () => { close() }) }}
            />
          </div>
          <FloatingComboboxList placement={placement} listRef={listRef} className={listClassName}>
            <CommandList className="max-h-64">{children(query, () => { close() })}</CommandList>
          </FloatingComboboxList>
        </Command>
      ) : (
        // Outside <Command>, which would swallow the Enter that opens the picker.
        trigger(() => { setState('open') })
      )}
    </div>
  )
}
