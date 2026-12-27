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
            <CenteredMessage
              title={`${joinRepo.owner} shared a calendar with you`}
              description={`Meridian shows shared tasks and events. The files stay in ${joinRepo.owner}'s GitHub repository, ${slug}.`}
            >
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
            </CenteredMessage>
          )}
    </div>
  )
}
