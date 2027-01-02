import { useState } from 'react'
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router'
import { toast } from 'sonner'
import { HardDrive, GitBranch, CalendarDays, BookOpen } from 'lucide-react'
import { Button } from '@/components/primitives/button'
import { cn } from '@/lib/cn'
import { useStore } from '@/store'
import { addLocalVault, addExampleVault, isFolderPickerSupported, type ConnectedVault } from '@/storage'
import { offerDeviceMove } from '@/deviceMoveOfferPort'
import { connectedMessage } from './connectedMessage'
import IcalStep from './IcalStep'
import GithubStep from './GithubStep'

type Source = 'local' | 'github' | 'ical' | 'example'

const SOURCE_CARDS: { id: Source; Icon: typeof HardDrive; title: string; desc: string }[] = [
  {
    id:    'github',
    Icon:  GitBranch,
    title: 'GitHub repository',
    desc:  'Sign in with GitHub. Works on any device and browser.',
  },
  {
    id:    'local',
    Icon:  HardDrive,
    title: 'Local folder',
    desc:  'Use a folder on this device. Works in Chrome or Edge, desktop or Android; not available in Safari or Firefox.',
  },
  {
    id:    'ical',
    Icon:  CalendarDays,
    title: 'Calendar subscription',
    desc:  'Paste an iCal address from Google, Outlook, Apple or anywhere else. Read-only — its events appear alongside your own, and you can move them into a folder later to edit them.',
  },
]

const TUTORIAL_CARD: { id: Source; Icon: typeof HardDrive; title: string; desc: string } = {
  id:    'example',
  Icon:  BookOpen,
  title: 'Tutorial',
  desc:  'Sample notes that show how Meridian works. Safe to remove once you have a folder of your own.',
}

/**
 * Adding a vault, on its own screen.
 *
 * It was previously a second `step` of the settings modal, which meant a
 * multi-step flow nested inside a surface already showing another one. As a
 * route it gets the room its source cards want and a real back button. The
 * second step is the `step` search param, so it has its own history entry and
 * the back gesture returns to the source cards instead of leaving the wizard.
 */
export default function AddVaultWizard() {
  const navigate = useNavigate()
  const router = useRouter()
  const step = useSearch({ strict: false }).step

  const [source, setSource] = useState<Source>('github')
  // Here rather than in the step, so they outlast going back. Never in the URL
  // or storage: the address works like a password.
  const [feedUrl,  setFeedUrl]  = useState('')
  const [feedName, setFeedName] = useState('')

  // Marked on the history entry, so it survives a reload and is absent when the
  // step was reached by its URL, with no source step behind it.
  const pushedStep = () => (router.history.location.state as { wizardStep?: boolean }).wizardStep
  const openStep = (step: 'github' | 'ical') =>
    void navigate({ to: '/settings/vault/new', search: { step }, state: { wizardStep: true } as Record<string, unknown> })
  const leaveStep = () => {
    if (pushedStep()) router.history.back()
    else void navigate({ to: '/settings/vault/new', replace: true })
  }

  // Read from the store rather than taken as a prop: the wizard is now reached
  // by URL, so there is no parent left to compute it.
  const offerTutorial = useStore(s => !s.vaults.some(v => v.kind === 'example'))

  // Probed here rather than at module scope: the settings barrel is imported by
  // tests that never mount this screen, and a top-level `window` probe makes
  // merely importing the module a side effect.
  const available = isFolderPickerSupported() ? SOURCE_CARDS : SOURCE_CARDS.filter(c => c.id !== 'local')
  const sourceCards = offerTutorial ? [...available, TUTORIAL_CARD] : available

  const done = async (vault: ConnectedVault) => {
    const toAgenda = () => void navigate({ to: '/', replace: true })
    // Pop the step's entry first, so Back from the agenda skips the wizard.
    if (pushedStep()) {
      const unsubscribe = router.history.subscribe(() => { unsubscribe(); toAgenda() })
      router.history.back()
    } else toAgenda()
    await offerDeviceMove(vault.id)
    toast.success(connectedMessage(vault))
  }

  async function handleNext() {
    if (source === 'local') {
      const vault = await addLocalVault()
      if (vault) await done(vault)
    } else if (source === 'example') {
      void navigate({ to: '/settings', replace: true })
      await addExampleVault()
    } else {
      openStep(source)
    }
  }

  if (step === 'ical') {
    return (
      <IcalStep
        url={feedUrl} setUrl={setFeedUrl} name={feedName} setName={setFeedName}
        onBack={leaveStep} onDone={vault => void done(vault)}
      />
    )
  }
  if (step === 'github') return <GithubStep onBack={leaveStep} onDone={vault => void done(vault)} />

    return (
      <div className="flex flex-col gap-5">
        <p className="px-1 text-sm text-muted-foreground">
          Pick where your entries live. You can add more later.
          Your entries are plain files. They stay yours, with or without Meridian.
        </p>

        <div className="flex flex-col gap-3">
          {sourceCards.map(({ id, Icon, title, desc }) => (
            <button
              key={id}
              type="button"
              aria-pressed={source === id}
              onClick={() => setSource(id)}
              className={cn(
                'flex items-start gap-3 rounded-xl border p-4 text-left transition-colors',
                source === id
                  ? 'border-ring bg-state-selected'
                  : 'border-border hover:bg-accent',
              )}
            >
              <Icon className="mt-0.5 size-4.5 shrink-0 stroke-[1.7]" />
              <div>
                <div className="text-[1.03125rem] font-medium leading-snug">{title}</div>
                <div className={cn('mt-1 text-sm leading-snug', source === id ? 'text-foreground' : 'text-muted-foreground')}>{desc}</div>
              </div>
            </button>
          ))}
        </div>

        <div className="flex justify-end">
          <Button onClick={handleNext}>
            {source === 'local' ? 'Choose folder' : source === 'example' ? 'Add' : 'Next'}
          </Button>
        </div>
      </div>
    )
}
