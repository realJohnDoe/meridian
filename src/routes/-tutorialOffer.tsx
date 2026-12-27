import { useSyncExternalStore } from 'react'
import { Button } from '@/components/primitives/button'
import { subscribeOnboarding, isTutorialOfferDue, markTutorialOfferAnswered } from '@/onboarding'
import { removeVault } from '@/storage'
import { useStore, vaultLayer } from '@/store'
import { DEVICE_REF } from '@/vaultRef'

/**
 * Asks, once, whether to hide the Tutorial from someone whose own entries are
 * now mixed in with its samples. Connecting a folder hides it without asking.
 */
export default function TutorialOffer() {
  const due = useSyncExternalStore(subscribeOnboarding, isTutorialOfferDue)
  const tutorialId = useStore(s => s.vaults.find(v => v.kind === 'example')?.id)
  const hasOwnEntry = useStore(s => vaultLayer(s.entries, DEVICE_REF.id).size > 0)

  if (!due || !tutorialId || !hasOwnEntry) return null

  return (
    <section aria-label="Hide the Tutorial" className="flex w-full shrink-0 flex-wrap items-center justify-end gap-2 border-b border-border px-3.5 py-2 lg:max-w-3xl lg:mx-auto">
      <p className="min-w-60 flex-1 text-sm text-muted-foreground">
        Ready to hide the Tutorial's sample entries? You can add them back in Settings.
      </p>
      <div className="flex gap-2">
        <Button variant="ghost" size="sm" onClick={markTutorialOfferAnswered}>Keep</Button>
        <Button size="sm" onClick={() => { markTutorialOfferAnswered(); void removeVault(tutorialId) }}>Hide</Button>
      </div>
    </section>
  )
}
