import { useEffect, useRef } from 'react'
import { usePageTitle } from './-usePageTitle'

/**
 * The entry page's heading and page title, and where focus lands when an existing entry opens
 * — at the start of the page, so Tab continues with the topbar. Visually hidden
 * because the editor shows the title in its own field, which can't take the
 * focus itself: on a phone that raises the keyboard.
 */
export function EntryHeading({ title }: { title: string }) {
  const name = title || 'Untitled entry'
  usePageTitle(name)
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => ref.current?.focus({ preventScroll: true }), [])
  return <h1 ref={ref} tabIndex={-1} className="sr-only">{name}</h1>
}
