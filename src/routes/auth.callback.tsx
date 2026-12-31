import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import {
  completeGitHubSignIn, pendingJoinRepo, pendingReconnectVaultId, startGitHubSignIn, fetchInstalledRepos, addGitHubVaultOAuth, reauthGitHubVault, setDefaultVault,
  OAuthCallbackError, GITHUB_APP_INSTALL_URL,
  type InstalledRepo, type OAuthTokens,
} from '@/storage'
import { Button } from '@/components/primitives/button'
import { offerDeviceMove } from '@/deviceMoveOfferPort'
import { RepoPicker, connectedMessage } from '@/settings'
import { useStore } from '@/store'
import { isSameRepo, type GitHubRepoName } from '@/vaultRef'
import { CenteredMessage } from './-centeredMessage'

/**
 * Resolves once `restoreVaults()` (kicked off by the root route on every page
 * load, this one included) has populated `store.vaults` — or immediately if
 * it already has. The reconnect branch below looks a vault up by id, and
 * landing back here from the GitHub redirect is itself a fresh page load, so
 * without this wait the lookup would race an empty, not-yet-restored list and
 * misread a real vault as "no longer registered".
 */
function waitForVaultsLoaded(): Promise<void> {
  if (!useStore.getState().vaultLoading) return Promise.resolve()
  return new Promise(resolve => {
    const unsubscribe = useStore.subscribe(state => {
      if (!state.vaultLoading) { unsubscribe(); resolve() }
    })
  })
}

export const Route = createFileRoute('/auth/callback')({
  component: AuthCallbackPage,
  validateSearch: (s: Record<string, unknown>): { code?: string; state?: string; error?: string } => ({
    code:  typeof s.code === 'string' ? s.code : undefined,
    state: typeof s.state === 'string' ? s.state : undefined,
    error: typeof s.error === 'string' ? s.error : undefined,
  }),
})

type Phase =
  | { kind: 'exchanging' }
  | { kind: 'connecting' }
  | { kind: 'picking'; tokens: OAuthTokens; repos: InstalledRepo[] }
  | { kind: 'reconnect-repo-missing'; owner: string; repo: string }
  | { kind: 'join-repo-missing'; joinRepo: GitHubRepoName }
  | { kind: 'error'; message: string }

function AuthCallbackPage() {
  // Explicit annotation (matches validateSearch above) rather than relying on
  // inference through the generated route tree: CI lints before the build
  // step regenerates routeTree.gen.ts, so Route.useSearch() would otherwise
  // resolve to an unregistered/unresolved type there.
  const search: { code?: string; state?: string; error?: string } = Route.useSearch()
  const navigate = useNavigate()
  const [phase, setPhase] = useState<Phase>({ kind: 'exchanging' })
  // Read during the first render, before the effect below clears them.
  const [joinRepo] = useState(pendingJoinRepo)
  const [reconnectVaultId] = useState(pendingReconnectVaultId)
  const loadProgress = useStore(s => s.vaultLoadProgress)

  // The OAuth exchange runs exactly once against the params this page was
  // loaded with; `reconnect` and `join` are hoisted declarations, so capturing them
  // here picks up the same closure the effect would have seen anyway. Written as a
  // mount ref rather than an exhaustive-deps suppression because such a
  // suppression makes the React Compiler skip optimizing the whole component.
  const startRef = useRef({ search, reconnect, joinRepo, join })

  useEffect(() => {
    const { search: mountSearch, reconnect: mountReconnect, joinRepo: mountJoinRepo, join: mountJoin } = startRef.current
    const params = new URLSearchParams()
    if (mountSearch.code) params.set('code', mountSearch.code)
    if (mountSearch.state) params.set('state', mountSearch.state)
    if (mountSearch.error) params.set('error', mountSearch.error)

    let cancelled = false
    completeGitHubSignIn(params)
      .then(async tokens => {
        if (tokens.reconnectVaultId) {
          await mountReconnect(tokens.reconnectVaultId, tokens)
          return
        }
        const repos = await fetchInstalledRepos(tokens.accessToken)
        if (cancelled) return
        if (mountJoinRepo) await mountJoin(mountJoinRepo, tokens, repos)
        else setPhase({ kind: 'picking', tokens, repos })
      })
      .catch((e: unknown) => {
        if (cancelled) return
        const message = e instanceof OAuthCallbackError ? e.message : 'Something went wrong finishing sign-in.'
        setPhase({ kind: 'error', message })
      })
    return () => { cancelled = true }
  }, [])

  /**
   * Re-authenticates an existing vault instead of adding a new one. Requires
   * the vault's own `owner/repo` to still be in the freshly signed-in
   * account's installed repos before saving anything — this is what stops a
   * sign-in as a *different* GitHub account from writing that account's
   * tokens onto this vault.
   */
  async function reconnect(vaultId: string, tokens: OAuthTokens) {
    await waitForVaultsLoaded()
    const vault = useStore.getState().vaults.find(v => v.id === vaultId)

    if (!vault || vault.kind !== 'github') {
      // The vault was removed (or is no longer GitHub-backed) between the
      // reconnect click and this redirect landing — fall through to the
      // ordinary add flow instead of dead-ending.
      const repos = await fetchInstalledRepos(tokens.accessToken)
      setPhase({ kind: 'picking', tokens, repos })
      return
    }

    const repos = await fetchInstalledRepos(tokens.accessToken)
    const stillInstalled = repos.some(r => r.owner === vault.github.owner && r.repo === vault.github.repo)
    if (!stillInstalled) {
      setPhase({ kind: 'reconnect-repo-missing', owner: vault.github.owner, repo: vault.github.repo })
      return
    }

    setPhase({ kind: 'connecting' })
    await reauthGitHubVault(vaultId, tokens)
    void navigate({ to: '/' })
  }

  /**
   * Connects the repository an invite link named, with no picker: the person
   * chose it by signing in from the join screen, which shows its name. The name
   * came from a link anyone can write, so what gets connected is the matching
   * entry of the account's own installed repos, never the link's copy.
   */
  async function join(invited: GitHubRepoName, tokens: OAuthTokens, repos: InstalledRepo[]) {
    const repo = repos.find(r => isSameRepo(r, invited))
    if (!repo) {
      setPhase({ kind: 'join-repo-missing', joinRepo: invited })
      return
    }
    await waitForVaultsLoaded()
    // Connected since the join screen checked, e.g. in another tab.
    if (useStore.getState().vaults.some(v => v.kind === 'github' && isSameRepo(v.github, repo))) {
      void navigate({ to: '/' })
      return
    }
    await connect(tokens, repo)
  }

  async function connect(tokens: OAuthTokens, repo: InstalledRepo) {
    setPhase({ kind: 'connecting' })
    const vault = await addGitHubVaultOAuth({
      owner:        repo.owner,
      repo:         repo.repo,
      branch:       repo.branch,
      accessToken:  tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt:    tokens.expiresAt,
    }, !!joinRepo)
    // A failure has already been toasted; the join screen is where to retry.
    void navigate(joinRepo && !vault ? { to: '/join/$owner/$repo', params: joinRepo } : { to: '/' })
    if (!vault) return
    await waitForVaultsLoaded()
    await offerDeviceMove(vault.id)
    if (joinRepo) {
      // New entries stay on this device unless the guest says otherwise.
      toast.success(connectedMessage(vault), {
        description: `New entries stay on this device. Share them with everyone who can see ${vault.name}?`,
        duration: 20000,
        action: { label: 'Share new entries', onClick: () => setDefaultVault(vault.id) },
        cancel: { label: 'Keep on this device', onClick: () => {} },
      })
      return // the prompt below is for the calendar's owner, not for a guest
    }
    // Sharing is taught once the user has something to share: right after
    // their first GitHub vault, the only kind another person can join. "Once"
    // falls out of the condition — any later GitHub vault isn't the only one.
    if (useStore.getState().vaults.filter(v => v.kind === 'github').length === 1) {
      // One toast carrying both the confirmation and the prompt, not two stacked.
      toast.success(connectedMessage(vault), {
        description: 'Invite someone to this calendar? Add a collaborator on GitHub and send them an invite message.',
        duration: 15000,
        action: { label: 'Invite', onClick: () => void navigate({ to: '/settings/vault/$vaultId', params: { vaultId: vault.id } }) },
        cancel: { label: 'Not now', onClick: () => {} },
      })
    } else {
      toast.success(connectedMessage(vault))
    }
  }

  if (phase.kind === 'exchanging') return <CenteredMessage title="Finishing sign-in…" />
  if (phase.kind === 'connecting') {
    return (
      <CenteredMessage
        title="Connecting…"
        description={loadProgress ? `Loaded ${loadProgress.loaded} of ${loadProgress.total} files` : undefined}
      />
    )
  }

  if (phase.kind === 'error') {
    return (
      <CenteredMessage title="Sign-in failed" description={phase.message}>
        <Button onClick={() => void (joinRepo
          ? navigate({ to: '/join/$owner/$repo', params: joinRepo })
          : startGitHubSignIn(reconnectVaultId ? { reconnectVaultId } : undefined))}>Try again</Button>
        <Button variant="ghost" onClick={() => void navigate({ to: '/' })}>Back to Meridian</Button>
      </CenteredMessage>
    )
  }

  if (phase.kind === 'reconnect-repo-missing') {
    return (
      <CenteredMessage
        title="Repository not available"
        description={`You're signed in, but Meridian's GitHub App can't reach ${phase.owner}/${phase.repo} anymore. Check the App's repository access, then come back and sign in again.`}
      >
        <Button asChild>
          <a href={GITHUB_APP_INSTALL_URL}>Configure on GitHub</a>
        </Button>
      </CenteredMessage>
    )
  }

  if (phase.kind === 'join-repo-missing') {
    const slug = `${phase.joinRepo.owner}/${phase.joinRepo.repo}`
    return (
      <CenteredMessage
        title={`Can't open ${slug} yet`}
        description="You're signed in, but this account can't reach it. Most likely you haven't accepted GitHub's invitation yet, or you were invited with a different GitHub account."
      >
        <Button asChild>
          <a href={`https://github.com/${slug}/invitations`} target="_blank" rel="noreferrer">See the invitation on GitHub</a>
        </Button>
        <Button variant="outline" onClick={() => void startGitHubSignIn({ joinRepo: phase.joinRepo })}>Sign in again</Button>
      </CenteredMessage>
    )
  }

  // A zero-length and a non-empty repo list are the same screen — an empty
  // list plus RepoPicker's out-links is a normal state, not a dead end — so
  // there is no separate "come back and sign in again" phase; only the title
  // differs.
  return (
    <CenteredMessage title={phase.repos.length === 0 ? "Meridian isn't installed on any repository yet" : 'Choose a repository'}>
      <div className="w-full max-w-sm">
        <RepoPicker repos={phase.repos} onPick={repo => connect(phase.tokens, repo)} />
      </div>
    </CenteredMessage>
  )
}
