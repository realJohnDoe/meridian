import { useState } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { startGitHubSignIn } from '@/storage'
import { Button } from '@/components/primitives/button'
import { useStore } from '@/store'
import { isSameRepo, type GitHubRepoName } from '@/vaultRef'
import { CenteredMessage } from './-centeredMessage'

export const Route = createFileRoute('/join/$owner/$repo')({
  component: JoinPage,
})

/** The characters GitHub allows in each name; the link is untrusted and ends up in github.com URLs. */
function isValidRepoName({ owner, repo }: GitHubRepoName): boolean {
  return /^[\w-]{1,39}$/.test(owner) && /^(?!\.{1,2}$)[\w.-]{1,100}$/.test(repo)
}

/**
 * Where an invite message (`settings/VaultInviteRow.tsx`) sends a
 * collaborator. Outside `_app`, so the first-run tour, which navigates to the
 * agenda, doesn't mount here. Opening the link connects nothing: that takes a
 * sign-in from this screen, finished by `auth/callback`.
 */
function JoinPage() {
  // Annotated for the same reason as `search` in auth.callback.tsx.
  const joinRepo: GitHubRepoName = Route.useParams()
  const navigate = useNavigate()
  const vaultLoading = useStore(s => s.vaultLoading)
  const connected = useStore(s => s.vaults.some(v => v.kind === 'github' && isSameRepo(v.github, joinRepo)))
  const [signingIn, setSigningIn] = useState(false)

  const openApp = () => void navigate({ to: '/' })

  async function handleSignIn() {
    setSigningIn(true)
    await startGitHubSignIn({ joinRepo }) // full-page redirect on success
    setSigningIn(false) // only reached if sign-in failed and notified instead
  }

  const slug = `${joinRepo.owner}/${joinRepo.repo}`
  return (
    <div data-flow-screen>
      {!isValidRepoName(joinRepo)
        ? (
          <CenteredMessage title="This invite link doesn't work" description="Ask the person who sent it to copy it again.">
            <Button onClick={openApp}>Open Meridian</Button>
          </CenteredMessage>
        )
        : connected
          ? (
            <CenteredMessage title={`You've already joined ${slug}`}>
              <Button onClick={openApp}>Open calendar</Button>
            </CenteredMessage>
          )
          : (
            <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
              <div className="flex items-center gap-2.5">
                <span aria-hidden className="size-8 bg-(image:--app-icon) bg-cover" />
                <span className="font-heading text-lg font-semibold">Meridian</span>
              </div>
              <h1 className="max-w-full font-heading text-lg font-semibold wrap-anywhere">{joinRepo.owner} shared a calendar with you</h1>
              <p className="max-w-sm text-sm text-muted-foreground">See its tasks and events on your phone or computer, and add your own.</p>
              <ExampleAgenda />
              <ol className="max-w-sm list-decimal pl-5 text-left text-sm">
                <li>
                  Accept GitHub's invitation. Check your email or{' '}
                  <a href={`https://github.com/${slug}/invitations`} target="_blank" rel="noreferrer" className="underline">open it on GitHub</a>.
                </li>
                <li>Sign in with GitHub. An account is free.</li>
              </ol>
              <Button onClick={() => void handleSignIn()} disabled={vaultLoading || signingIn}>
                {signingIn ? 'Redirecting to GitHub…' : 'Sign in with GitHub'}
              </Button>
              <p className="max-w-sm text-sm text-muted-foreground wrap-anywhere">GitHub is where the calendar is stored, in {slug}.</p>
            </main>
          )}
    </div>
  )
}

const EXAMPLE_ENTRIES = [
  { title: 'Take out the bins', when: 'To do', mark: 'rounded-sm border-2 text-mark-green' },
  { title: 'Dentist', when: '15:30', mark: 'rounded-full bg-current text-mark-event' },
  { title: 'Pizza night', when: '19:00', mark: 'rounded-full bg-current text-mark-orange' },
]

/** A drawing of an agenda with made-up entries, so the calendar's own code stays out of this chunk. */
function ExampleAgenda() {
  return (
    <figure className="w-full max-w-64">
      <div
        role="img"
        aria-label={`Example agenda: ${EXAMPLE_ENTRIES.map(e => `${e.title}, ${e.when}`).join('; ')}`}
        className="flex flex-col gap-1.5 text-left text-sm"
      >
        {EXAMPLE_ENTRIES.map(e => (
          <div key={e.title} className="flex items-center gap-2.5 rounded-lg border border-border-card bg-card px-3 py-2 shadow-(--shadow-card)">
            <span className={`size-3 shrink-0 ${e.mark}`} />
            <span className="flex-1 font-medium">{e.title}</span>
            <span className="text-xs text-muted-foreground">{e.when}</span>
          </div>
        ))}
      </div>
      <figcaption className="mt-1 text-xs text-muted-foreground">Example</figcaption>
    </figure>
  )
}
