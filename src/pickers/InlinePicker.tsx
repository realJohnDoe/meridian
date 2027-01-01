import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Command, CommandInput, CommandList } from '@/components/ui/command'
import { CommandItem } from '@/components/primitives/command-item'
import { useFloatingCombobox, useMediaQuery } from '@/hooks'
import { cn } from '@/lib/cn'
import { FloatingComboboxList } from './FloatingComboboxList'
import { ResponsiveModal, ResponsiveModalContent, ResponsiveModalDescription, ResponsiveModalTitle } from './responsive-modal'

interface Props {
  /** The closed state: a button that calls `open`. */
  trigger:          (open: () => void) => ReactNode
  /** The suggestions, only rendered while open. `close` is for after a pick. */
  children:         (query: string, close: () => void) => ReactNode
  placeholder:      string
  /** The sheet's heading. */
  title:            string
  /** A line under the heading, e.g. what a picker is for. Shown, and announced too. */
  hint?:            string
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

/**
 * A button that turns into a search input with a floating list of suggestions.
 * On a phone both are in a sheet instead: a list floating beside an inline input
 * jumps from below it to above when the keyboard opens.
 */
export function InlinePicker({ trigger, children, placeholder, title, hint, className, inputClassName, listClassName, onInputKeyDown, onClose }: Props) {
  const [state, setState] = useState<'closed' | 'open' | 'refocus'>('closed')
  const [query, setQuery] = useState('')
  const open = state === 'open'
  // The width at which ResponsiveModal turns into a drawer.
  const sheet = useMediaQuery('(max-width: 767px)')

  function close(refocus = true) {
    // Flushed, as an open sheet pulls the focus back from where `onClose` puts it.
    // The sheet returns the focus itself; only the inline input has to.
    // eslint-disable-next-line @eslint-react/dom-no-flush-sync
    flushSync(() => { setState(refocus && !onClose && !sheet ? 'refocus' : 'closed') })
    setQuery('')
    onClose?.()
  }
  // A click elsewhere keeps the focus wherever it landed.
  const { anchorRef, listRef, placement } = useFloatingCombobox(open && !sheet, reason => { close(reason === 'escape') })

  // The button only exists again once the input is gone.
  useEffect(() => {
    if (state === 'refocus') anchorRef.current?.querySelector('button')?.focus()
  }, [state, anchorRef])

  const input = (
    <CommandInput
      // text-base below sm: iOS Safari auto-zooms on focus of inputs under 16px
      className="text-base sm:text-sm"
      placeholder={placeholder}
      value={query}
      onValueChange={setQuery}
      onKeyDown={e => { onInputKeyDown?.(e, query, () => { close() }) }}
    />
  )
  const suggestions = () => children(query, () => { close() })
  // CommandInput takes no className for the box around its input.
  const inputBox = 'border border-input bg-background **:data-[slot=command-input-wrapper]:h-auto **:data-[slot=command-input-wrapper]:border-b-0'
  // Outside <Command>, which would swallow the Enter that opens the picker.
  const button = trigger(() => { setState('open') })

  return (
    <div ref={anchorRef} className={className}>
      {sheet ? (
        <>
          {button}
          <ResponsiveModal open={open} onOpenChange={next => { if (!next) close() }} autoFocusDrawer repositionInputs={false}>
            {/* A fixed height, so typing doesn't resize the sheet, taken from the
                viewport the keyboard leaves visible. */}
            <ResponsiveModalContent
              className={cn(
                'pb-0 [&>div:last-child]:flex [&>div:last-child]:flex-1 [&>div:last-child]:flex-col',
                'data-[vaul-drawer-direction=bottom]:top-[calc(var(--vv-top,0px)+var(--vv-height,100svh)*0.15)]',
                'data-[vaul-drawer-direction=bottom]:bottom-auto data-[vaul-drawer-direction=bottom]:mt-0',
                'data-[vaul-drawer-direction=bottom]:h-[calc(var(--vv-height,100svh)*0.85)]',
              )}
            >
              <ResponsiveModalTitle>{title}</ResponsiveModalTitle>
              {hint && <p className="mx-4 mt-1 text-sm text-muted-foreground">{hint}</p>}
              <ResponsiveModalDescription>{hint && `${hint} `}Type to search, then pick a suggestion.</ResponsiveModalDescription>
              <Command shouldFilter={false} className="min-h-0 flex-1 bg-transparent">
                <div className={cn(inputBox, 'mx-4 mt-4 mb-2 shrink-0 rounded-lg')}>{input}</div>
                {/* Rows as wide as the search box, their content under its magnifier. */}
                <CommandList className="max-h-none min-h-0 flex-1 px-4 **:data-[slot=command-group]:px-0 **:data-[slot=command-item]:px-3 **:data-[slot=command-item]:py-3 **:[[cmdk-group-heading]]:px-3!">{suggestions()}</CommandList>
              </Command>
            </ResponsiveModalContent>
          </ResponsiveModal>
        </>
      ) : open ? (
        <Command shouldFilter={false} className="contents">
          <div className={cn(inputBox, inputClassName)}>
            {input}
          </div>
          <FloatingComboboxList placement={placement} listRef={listRef} className={listClassName}>
            {/* Outside the listbox, which may only hold options. */}
            {hint && <p className="px-3 pt-2 text-sm text-muted-foreground">{hint}</p>}
            <CommandList className="max-h-64">{suggestions()}</CommandList>
          </FloatingComboboxList>
        </Command>
      ) : button}
    </div>
  )
}
