import type { ConnectedVault } from '@/storage'

/** The one-line confirmation shown once a vault has connected. */
export function connectedMessage({ name, tutorialHidden }: ConnectedVault): string {
  const connected = `${name} connected.`
  return tutorialHidden ? `${connected} Tutorial hidden. You can restore it from Add folder or calendar.` : connected
}
