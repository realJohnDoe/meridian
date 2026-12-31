// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type * as ReactRouter from '@tanstack/react-router'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { useStore } from '@/store'
import { setupStore } from '@/test-utils'

const { navigateMock, completeGitHubSignIn, fetchInstalledRepos, addGitHubVaultOAuth, reauthGitHubVault, setDefaultVault, pendingJoinRepo, pendingReconnectVaultId, startGitHubSignIn, searchMock, OAuthCallbackError } =
  vi.hoisted(() => ({
    navigateMock: vi.fn(),
    completeGitHubSignIn: vi.fn(),
    fetchInstalledRepos: vi.fn(),
    addGitHubVaultOAuth: vi.fn(),
    reauthGitHubVault: vi.fn(),
    setDefaultVault: vi.fn(),
    pendingJoinRepo: vi.fn<() => { owner: string; repo: string } | undefined>(),
    pendingReconnectVaultId: vi.fn<() => string | undefined>(),
    startGitHubSignIn: vi.fn(),
    // Typed so the createFileRoute mock's useSearch does not return `any`.
    searchMock: vi.fn<() => { code?: string; state?: string; error?: string }>(),
    // Must be the same class the component checks with `instanceof`, so it is
    // defined here and re-exported by the mock rather than imported.
    OAuthCallbackError: class OAuthCallbackError extends Error {},
  }))

// createFileRoute is mocked so the page component and validateSearch are
// reachable without standing up a router: the real Route is bound to the
// generated route tree, and Route.useSearch() needs router context.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouter>()
  return {
    ...actual,
    useNavigate: () => navigateMock,
    createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, useSearch: () => searchMock() }),
  }
})

vi.mock('@/storage', () => ({
  completeGitHubSignIn,
  fetchInstalledRepos,
  addGitHubVaultOAuth,
  reauthGitHubVault,
  setDefaultVault,
  pendingJoinRepo,
  pendingReconnectVaultId,
  startGitHubSignIn,
  OAuthCallbackError,
  GITHUB_APP_INSTALL_URL: 'https://github.com/apps/test-app/installations/new',
}))

// The createFileRoute mock hands back the plain options object at runtime, but
// the static type still describes the real Route, which exposes neither
// `component` nor `validateSearch`. Re-describe it for the type checker.
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn() }) }))

const { Route } = await import('./auth.callback')
const routeOptions = Route as unknown as {
  component: () => React.ReactElement
  validateSearch: (s: Record<string, unknown>) => { code?: string; state?: string; error?: string }
}
const AuthCallbackPage = routeOptions.component

const TOKENS = { accessToken: 'at', refreshToken: 'rt', expiresAt: 1_800_000 }
const repo = (name: string) => ({ owner: 'acme', repo: name, branch: 'main' })

// Never resolves — holds the page in whichever phase precedes it.
const pending = () => new Promise<never>(() => {})

setupStore()

beforeEach(() => {
  vi.clearAllMocks()
  searchMock.mockReturnValue({ code: 'abc', state: 'xyz' })
  addGitHubVaultOAuth.mockResolvedValue(undefined)
  reauthGitHubVault.mockResolvedValue(undefined)
  pendingJoinRepo.mockReturnValue(undefined)
  pendingReconnectVaultId.mockReturnValue(undefined)
})

describe('auth.callback — validateSearch', () => {
  const validate = routeOptions.validateSearch

  it('passes through string code, state and error', () => {
    expect(validate({ code: 'c', state: 's', error: 'e' })).toEqual({ code: 'c', state: 's', error: 'e' })
  })

  it('drops non-string values rather than forwarding them to the token exchange', () => {
    expect(validate({ code: 42, state: null, error: { nested: true } })).toEqual({
      code: undefined, state: undefined, error: undefined,
    })
  })

  it('yields all-undefined for an empty search', () => {
    expect(validate({})).toEqual({ code: undefined, state: undefined, error: undefined })
  })
})

describe('auth.callback — exchanging', () => {
  it('shows progress while the code is being exchanged', () => {
    completeGitHubSignIn.mockReturnValue(pending())
    render(<AuthCallbackPage />)
    expect(screen.getByText('Finishing sign-in…')).toBeInTheDocument()
  })

  it('forwards code, state and error from the URL to the exchange', async () => {
    searchMock.mockReturnValue({ code: 'the-code', state: 'the-state', error: 'the-error' })
    completeGitHubSignIn.mockReturnValue(pending())
    render(<AuthCallbackPage />)

    await waitFor(() => expect(completeGitHubSignIn).toHaveBeenCalled())
    const params = completeGitHubSignIn.mock.calls[0]![0] as URLSearchParams
    expect(params.get('code')).toBe('the-code')
    expect(params.get('state')).toBe('the-state')
    expect(params.get('error')).toBe('the-error')
  })

  it('omits absent search keys entirely instead of sending empty values', async () => {
    searchMock.mockReturnValue({ code: 'the-code' })
    completeGitHubSignIn.mockReturnValue(pending())
    render(<AuthCallbackPage />)

    await waitFor(() => expect(completeGitHubSignIn).toHaveBeenCalled())
    const params = completeGitHubSignIn.mock.calls[0]![0] as URLSearchParams
    expect(params.has('state')).toBe(false)
    expect(params.has('error')).toBe(false)
  })
})

describe('auth.callback — repository fan-out', () => {
  // Regression coverage: a single installed repo used to auto-connect
  // without asking, which was also the bug behind "adding a second vault
  // silently reconnects the first". The picker is now the single
  // destination for every non-reconnect sign-in, whatever the repo count.
  it('offers the picker rather than auto-connecting when exactly one repo is installed', async () => {
    completeGitHubSignIn.mockResolvedValue(TOKENS)
    fetchInstalledRepos.mockResolvedValue([repo('notes')])
    render(<AuthCallbackPage />)

    expect(await screen.findByText('Choose a repository')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'acme/notes' })).toBeInTheDocument()
    expect(addGitHubVaultOAuth).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'acme/notes' }))

    await waitFor(() => expect(addGitHubVaultOAuth).toHaveBeenCalledWith({
      owner: 'acme', repo: 'notes', branch: 'main',
      accessToken: 'at', refreshToken: 'rt', expiresAt: 1_800_000,
    }, false))
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/' }))
  })

  it('offers a picker without connecting anything when several repos are installed', async () => {
    completeGitHubSignIn.mockResolvedValue(TOKENS)
    fetchInstalledRepos.mockResolvedValue([repo('notes'), repo('journal')])
    render(<AuthCallbackPage />)

    expect(await screen.findByText('Choose a repository')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'acme/notes' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'acme/journal' })).toBeInTheDocument()
    expect(addGitHubVaultOAuth).not.toHaveBeenCalled()
  })

  it('connects the repo picked from the list', async () => {
    completeGitHubSignIn.mockResolvedValue(TOKENS)
    fetchInstalledRepos.mockResolvedValue([repo('notes'), repo('journal')])
    render(<AuthCallbackPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'acme/journal' }))

    await waitFor(() => expect(addGitHubVaultOAuth).toHaveBeenCalledWith(
      expect.objectContaining({ repo: 'journal', accessToken: 'at' }), false,
    ))
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/' }))
  })

  describe('invite prompt', () => {
    const ghVault = (id: string) => ({
      id, name: `acme/${id}`, kind: 'github' as const,
      github: { owner: 'acme', repo: id, branch: 'main' },
    })

    async function connectNotes() {
      completeGitHubSignIn.mockResolvedValue(TOKENS)
      fetchInstalledRepos.mockResolvedValue([repo('notes')])
      render(<AuthCallbackPage />)
      fireEvent.click(await screen.findByRole('button', { name: 'acme/notes' }))
      await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/' }))
      await new Promise(r => setTimeout(r, 0)) // let the post-navigate check settle
    }

    it('offers to invite someone after the first GitHub vault, leading to its settings', async () => {
      addGitHubVaultOAuth.mockImplementation(() => {
        useStore.setState({ vaultLoading: false, vaults: [ghVault('notes')] })
        return Promise.resolve({ id: 'notes', name: 'acme/notes', tutorialHidden: false })
      })
      await connectNotes()

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('acme/notes connected.', expect.anything()))
      expect(toast.success).toHaveBeenCalledTimes(1)
      const { action, description } = vi.mocked(toast.success).mock.calls[0]![1]!
      expect(description).toContain('Invite someone to this calendar?')
      if (action && typeof action === 'object' && 'onClick' in action) action.onClick({} as React.MouseEvent<HTMLButtonElement>)
      expect(navigateMock).toHaveBeenCalledWith({ to: '/settings/vault/$vaultId', params: { vaultId: 'notes' } })
    })

    it('only confirms the connection when a GitHub vault already existed', async () => {
      addGitHubVaultOAuth.mockImplementation(() => {
        useStore.setState({ vaultLoading: false, vaults: [ghVault('journal'), ghVault('notes')] })
        return Promise.resolve({ id: 'notes', name: 'acme/notes', tutorialHidden: false })
      })
      await connectNotes()
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('acme/notes connected.'))
    })

    it('stays quiet when connecting failed', async () => {
      useStore.setState({ vaultLoading: false, vaults: [] })
      await connectNotes()
      expect(toast.success).not.toHaveBeenCalled()
    })
  })

  // Signed in but the GitHub App isn't installed anywhere — this is the
  // zero-length case of the same picker screen, not a distinct dead end, so
  // it must offer both out-links rather than send the user away to sign in
  // again later.
  it('renders the picker with both out-links and no repos when none are installed', async () => {
    completeGitHubSignIn.mockResolvedValue(TOKENS)
    fetchInstalledRepos.mockResolvedValue([])
    render(<AuthCallbackPage />)

    expect(await screen.findByText("Meridian isn't installed on any repository yet")).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Create a new repository on GitHub/ }))
      .toHaveAttribute('href', 'https://github.com/new?name=meridian-notes')
    expect(screen.getByRole('link', { name: /Add another repository/ }))
      .toHaveAttribute('href', 'https://github.com/apps/test-app/installations/new')
    expect(addGitHubVaultOAuth).not.toHaveBeenCalled()
  })

  it('also offers both out-links alongside a non-empty repo list', async () => {
    completeGitHubSignIn.mockResolvedValue(TOKENS)
    fetchInstalledRepos.mockResolvedValue([repo('notes')])
    render(<AuthCallbackPage />)

    expect(await screen.findByRole('link', { name: /Create a new repository on GitHub/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Add another repository/ })).toBeInTheDocument()
  })

  // The PKCE verifier for a fresh sign-in lives in sessionStorage and does not
  // survive a new tab, but by this point in the flow the exchange is already
  // done — these out-links must open in a new tab so a user who goes off to
  // create a repo or install the App doesn't lose this screen.
  it('opens both out-links in a new tab', async () => {
    completeGitHubSignIn.mockResolvedValue(TOKENS)
    fetchInstalledRepos.mockResolvedValue([])
    render(<AuthCallbackPage />)

    for (const name of [/Create a new repository on GitHub/, /Add another repository/]) {
      const link = await screen.findByRole('link', { name })
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noreferrer')
    }
  })

  it('fetches the repo list with the freshly exchanged access token', async () => {
    completeGitHubSignIn.mockResolvedValue(TOKENS)
    fetchInstalledRepos.mockResolvedValue([])
    render(<AuthCallbackPage />)

    await waitFor(() => expect(fetchInstalledRepos).toHaveBeenCalledWith('at'))
  })
})

describe('auth.callback — connecting', () => {
  it('reports vault load progress while connecting', async () => {
    completeGitHubSignIn.mockResolvedValue(TOKENS)
    fetchInstalledRepos.mockResolvedValue([repo('notes')])
    addGitHubVaultOAuth.mockReturnValue(pending())
    useStore.setState({ vaultLoadProgress: { loaded: 12, total: 40 } })
    render(<AuthCallbackPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'acme/notes' }))

    expect(await screen.findByText('Connecting…')).toBeInTheDocument()
    expect(await screen.findByText('Loaded 12 of 40 files')).toBeInTheDocument()
  })

  it('omits the progress line until the first count arrives', async () => {
    completeGitHubSignIn.mockResolvedValue(TOKENS)
    fetchInstalledRepos.mockResolvedValue([repo('notes')])
    addGitHubVaultOAuth.mockReturnValue(pending())
    render(<AuthCallbackPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'acme/notes' }))

    expect(await screen.findByText('Connecting…')).toBeInTheDocument()
    expect(screen.queryByText(/Loaded/)).not.toBeInTheDocument()
  })
})

describe('auth.callback — failure', () => {
  // OAuthCallbackError carries a message written for the user (bad state,
  // expired code, …); anything else is an internal failure whose message
  // should not be surfaced verbatim.
  it('surfaces an OAuthCallbackError message as-is', async () => {
    completeGitHubSignIn.mockRejectedValue(new OAuthCallbackError('That sign-in link has expired.'))
    render(<AuthCallbackPage />)

    expect(await screen.findByText('Sign-in failed')).toBeInTheDocument()
    expect(screen.getByText('That sign-in link has expired.')).toBeInTheDocument()
  })

  it('replaces an unexpected error with a generic message', async () => {
    completeGitHubSignIn.mockRejectedValue(new TypeError('fetch failed: ECONNREFUSED 10.0.0.1'))
    render(<AuthCallbackPage />)

    expect(await screen.findByText('Sign-in failed')).toBeInTheDocument()
    expect(screen.getByText('Something went wrong finishing sign-in.')).toBeInTheDocument()
    expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument()
  })

  it('also fails cleanly when the repo fetch is what rejected', async () => {
    completeGitHubSignIn.mockResolvedValue(TOKENS)
    fetchInstalledRepos.mockRejectedValue(new OAuthCallbackError('Could not list repositories.'))
    render(<AuthCallbackPage />)

    expect(await screen.findByText('Could not list repositories.')).toBeInTheDocument()
  })

  it('offers a way back to the app', async () => {
    completeGitHubSignIn.mockRejectedValue(new OAuthCallbackError('nope'))
    render(<AuthCallbackPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Back to Meridian' }))

    expect(navigateMock).toHaveBeenCalledWith({ to: '/' })
  })

  it('retries a sign-in by starting a new one', async () => {
    completeGitHubSignIn.mockRejectedValue(new OAuthCallbackError('nope'))
    render(<AuthCallbackPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))

    expect(startGitHubSignIn).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  // Without the id the retry would add a new folder instead.
  it('retries a reconnect as a reconnect', async () => {
    pendingReconnectVaultId.mockReturnValue('v1')
    completeGitHubSignIn.mockRejectedValue(new OAuthCallbackError('nope'))
    render(<AuthCallbackPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))

    expect(startGitHubSignIn).toHaveBeenCalledExactlyOnceWith({ reconnectVaultId: 'v1' })
  })

  // The effect's `cancelled` guard. Deliberately uses the single-repo case:
  // that is the one path where an unguarded continuation would go on to
  // connect a vault and navigate after the page is gone. With zero repos the
  // assertion would hold whether or not the guard existed.
  it('abandons the flow when unmounted mid-exchange', async () => {
    let resolve!: (v: typeof TOKENS) => void
    completeGitHubSignIn.mockReturnValue(new Promise(r => { resolve = r }))
    fetchInstalledRepos.mockResolvedValue([repo('notes')])
    const { unmount } = render(<AuthCallbackPage />)

    unmount()
    resolve(TOKENS)

    // The chain still runs as far as the repo fetch — the guard sits after it —
    // so waiting on that call is what proves the continuation was reached and
    // stopped, rather than simply never having started.
    await waitFor(() => expect(fetchInstalledRepos).toHaveBeenCalled())
    expect(addGitHubVaultOAuth).not.toHaveBeenCalled()
    expect(navigateMock).not.toHaveBeenCalled()
  })
})

describe('auth.callback — reconnect', () => {
  const githubVault = {
    id: 'v1', name: 'acme/notes', kind: 'github' as const,
    github: { owner: 'acme', repo: 'notes', branch: 'main' },
  }

  it('reauthenticates the vault when its repo is still installed, without adding a new one', async () => {
    completeGitHubSignIn.mockResolvedValue({ ...TOKENS, reconnectVaultId: 'v1' })
    fetchInstalledRepos.mockResolvedValue([repo('notes')])
    useStore.setState({ vaultLoading: false, vaults: [githubVault] })

    render(<AuthCallbackPage />)

    await waitFor(() => expect(reauthGitHubVault).toHaveBeenCalledWith(
      'v1', expect.objectContaining({ accessToken: 'at', reconnectVaultId: 'v1' }),
    ))
    expect(addGitHubVaultOAuth).not.toHaveBeenCalled()
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/' }))
  })

  it('sends the user to the App configure screen when the repo is no longer installed, without saving anything', async () => {
    completeGitHubSignIn.mockResolvedValue({ ...TOKENS, reconnectVaultId: 'v1' })
    fetchInstalledRepos.mockResolvedValue([repo('some-other-repo')])
    useStore.setState({ vaultLoading: false, vaults: [githubVault] })

    render(<AuthCallbackPage />)

    expect(await screen.findByText('Repository not available')).toBeInTheDocument()
    expect(screen.getByText(/acme\/notes/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Configure on GitHub' }))
      .toHaveAttribute('href', 'https://github.com/apps/test-app/installations/new')
    expect(reauthGitHubVault).not.toHaveBeenCalled()
    expect(addGitHubVaultOAuth).not.toHaveBeenCalled()
  })

  it('falls through to the picker, not an auto-connect, when the vault is no longer registered', async () => {
    completeGitHubSignIn.mockResolvedValue({ ...TOKENS, reconnectVaultId: 'gone' })
    fetchInstalledRepos.mockResolvedValue([repo('notes')])
    useStore.setState({ vaultLoading: false, vaults: [] })

    render(<AuthCallbackPage />)

    expect(await screen.findByRole('button', { name: 'acme/notes' })).toBeInTheDocument()
    expect(addGitHubVaultOAuth).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'acme/notes' }))

    await waitFor(() => expect(addGitHubVaultOAuth).toHaveBeenCalledTimes(1))
    expect(reauthGitHubVault).not.toHaveBeenCalled()
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/' }))
  })

  // The reconnect redirect lands on a fresh page load, so `store.vaults` is
  // only populated once restoreVaults() (kicked off by the root route) has
  // run — this proves the vault lookup waits for that instead of reading an
  // empty list and wrongly falling through to the add flow.
  it('waits for vault restore to finish before deciding the vault is unregistered', async () => {
    completeGitHubSignIn.mockResolvedValue({ ...TOKENS, reconnectVaultId: 'v1' })
    fetchInstalledRepos.mockResolvedValue([repo('notes')])
    useStore.setState({ vaultLoading: true, vaults: [] })

    render(<AuthCallbackPage />)

    await new Promise(r => setTimeout(r, 0))
    expect(reauthGitHubVault).not.toHaveBeenCalled()
    expect(addGitHubVaultOAuth).not.toHaveBeenCalled()

    useStore.setState({ vaultLoading: false, vaults: [githubVault] })

    await waitFor(() => expect(reauthGitHubVault).toHaveBeenCalledWith(
      'v1', expect.objectContaining({ accessToken: 'at' }),
    ))
  })

  it('does not consult reconnect vaults when no reconnect id is present', async () => {
    completeGitHubSignIn.mockResolvedValue(TOKENS)
    fetchInstalledRepos.mockResolvedValue([repo('notes')])
    useStore.setState({ vaultLoading: true, vaults: [] })

    render(<AuthCallbackPage />)

    expect(await screen.findByRole('button', { name: 'acme/notes' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'acme/notes' }))

    await waitFor(() => expect(addGitHubVaultOAuth).toHaveBeenCalledTimes(1))
    expect(reauthGitHubVault).not.toHaveBeenCalled()
  })
})

describe('auth.callback — join', () => {
  const invited = { owner: 'Acme', repo: 'Notes' }
  const joinRoute = { to: '/join/$owner/$repo', params: invited }
  const githubVault = {
    id: 'v1', name: 'acme/notes', kind: 'github' as const,
    github: { owner: 'acme', repo: 'notes', branch: 'main' },
  }

  beforeEach(() => {
    pendingJoinRepo.mockReturnValue(invited)
    completeGitHubSignIn.mockResolvedValue(TOKENS)
    fetchInstalledRepos.mockResolvedValue([repo('journal'), repo('notes')])
    useStore.setState({ vaultLoading: false, vaults: [] })
  })

  it("connects the account's own copy of the invited repo, with no picker and no invite prompt", async () => {
    addGitHubVaultOAuth.mockImplementation(() => {
      useStore.setState({ vaults: [githubVault] })
      return Promise.resolve({ id: 'v1', name: 'acme/notes', tutorialHidden: false })
    })
    render(<AuthCallbackPage />)

    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/' }))
    expect(addGitHubVaultOAuth).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ owner: 'acme', repo: 'notes' }), true)
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('acme/notes connected.', expect.objectContaining({
      description: expect.stringContaining('New entries stay on this device') as unknown,
    }))
  })

  it('shares new entries with the repo only when the guest says so', async () => {
    addGitHubVaultOAuth.mockResolvedValue({ id: 'v1', name: 'acme/notes', tutorialHidden: false })
    render(<AuthCallbackPage />)
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(setDefaultVault).not.toHaveBeenCalled()
    const { action, cancel } = vi.mocked(toast.success).mock.calls[0]![1]!
    if (cancel && typeof cancel === 'object' && 'onClick' in cancel) cancel.onClick({} as React.MouseEvent<HTMLButtonElement>)
    expect(setDefaultVault).not.toHaveBeenCalled()
    if (action && typeof action === 'object' && 'onClick' in action) action.onClick({} as React.MouseEvent<HTMLButtonElement>)
    expect(setDefaultVault).toHaveBeenCalledWith('v1')
  })

  it('explains an unreachable repo and connects nothing', async () => {
    fetchInstalledRepos.mockResolvedValue([repo('journal')])
    render(<AuthCallbackPage />)

    expect(await screen.findByText("Can't open Acme/Notes yet")).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'See the invitation on GitHub' }))
      .toHaveAttribute('href', 'https://github.com/Acme/Notes/invitations')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }))
    expect(startGitHubSignIn).toHaveBeenCalledWith({ joinRepo: invited })
    expect(addGitHubVaultOAuth).not.toHaveBeenCalled()
  })

  it('opens the app instead of adding a repo that is already connected', async () => {
    useStore.setState({ vaults: [githubVault] })
    render(<AuthCallbackPage />)

    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/' }))
    expect(addGitHubVaultOAuth).not.toHaveBeenCalled()
  })

  it('returns to the join screen when connecting failed', async () => {
    render(<AuthCallbackPage />)
    await waitFor(() => expect(navigateMock).toHaveBeenCalledExactlyOnceWith(joinRoute))
  })

  it('leads back to the join screen when sign-in failed', async () => {
    completeGitHubSignIn.mockRejectedValue(new OAuthCallbackError('nope'))
    render(<AuthCallbackPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(navigateMock).toHaveBeenCalledWith(joinRoute)
  })
})
