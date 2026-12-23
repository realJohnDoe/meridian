import { useEffect } from 'react'

const APP_NAME = 'Meridian'

/** Names the tab and history entry after the screen that calls this, for as long as it is mounted. */
export function usePageTitle(title: string): void {
  useEffect(() => {
    document.title = title ? `${title} · ${APP_NAME}` : APP_NAME
    return () => { document.title = APP_NAME }
  }, [title])
}
