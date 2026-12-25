import { useMediaQuery } from './use-media-query'

/**
 * Whether the sidebar is a drawer rather than docked. shadcn's `ui/sidebar`
 * imports this file by name, and the CLI rewrites it along with the sidebar:
 * keep this version, which switches at Tailwind's lg instead of md.
 */
export function useIsMobile() {
  return useMediaQuery('(max-width: 1023px)')
}
