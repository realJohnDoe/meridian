/** The sidebar's parts that differ from shadcn's; the rest comes from `components/ui/sidebar`. */
import { useEffect, type ComponentProps } from 'react'
import {
  SidebarMenuButton as ShadcnSidebarMenuButton,
  SidebarProvider as ShadcnSidebarProvider,
  SidebarSeparator as ShadcnSidebarSeparator,
} from '../ui/sidebar'
import { cn } from '@/lib/cn'

/** In a text field Ctrl/Cmd+B is bold. Upstream listens on `window`, one step after `document`. */
function keepShortcutInTextField(event: KeyboardEvent) {
  if (event.key === 'b' && (event.metaKey || event.ctrlKey)
    && event.target instanceof Element
    && event.target.closest('.cm-editor, input, textarea, [contenteditable]')) {
    event.stopPropagation()
  }
}

function SidebarProvider(props: ComponentProps<typeof ShadcnSidebarProvider>) {
  useEffect(() => {
    document.addEventListener('keydown', keepShortcutInTextField)
    return () => document.removeEventListener('keydown', keepShortcutInTextField)
  }, [])
  return <ShadcnSidebarProvider {...props} />
}

// Upstream's own `w-auto` loses to its Separator's orientation-scoped `w-full`,
// which pushes the line past the right margin.
function SidebarSeparator(props: ComponentProps<typeof ShadcnSidebarSeparator>) {
  return <ShadcnSidebarSeparator {...props} className={cn('data-[orientation=horizontal]:w-auto', props.className)} />
}

// Upstream fills the active row like a hovered one and tells screen readers nothing.
// Square: a row fills its column, like the calendar's event blocks.
function SidebarMenuButton({ className, ...props }: ComponentProps<typeof ShadcnSidebarMenuButton>) {
  return (
    <ShadcnSidebarMenuButton
      aria-current={props.isActive ? 'page' : undefined}
      {...props}
      className={cn('rounded-none data-[active=true]:bg-state-selected', className)}
    />
  )
}

export { SidebarMenuButton, SidebarProvider, SidebarSeparator }
