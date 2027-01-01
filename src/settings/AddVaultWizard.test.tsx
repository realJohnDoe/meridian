// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { toast } from 'sonner'
import { useStore } from '@/store'
import { setupStore } from '@/test-utils'
import type * as Storage from '@/storage'
import {
  addLocalVault, addExampleVault, addIcalVault, addGitHubVaultOAuth, startGitHubSignIn,
  findReusableGitHubSession, fetchInstalledRepos, previewIcalFeed,
} from '@/storage'
import AddVaultWizard from './AddVaultWizard'

vi.mock('sonner', () => ({ toast: { success: vi.fn() } }))

const connected = { id: 'notes', name: 'Notes', tutorialHidden: false }

// A stand-in for the router: `navigate` to the wizard moves `step`, as the
// `step` search param does. Real history is covered by e2e/add-vault-wizard.
const fakeRouter = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const location = { step: undefined as string | undefined, state: {} as { wizardStep?: boolean } }
  const go = (step?: string, state: { wizardStep?: boolean } = {}) => {
    Object.assign(location, { step, state })
    listeners.forEach(l => { l() })
  }
  const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
  return { location, go, subscribe, back: () => { go() } }
})
const navigate = vi.fn((to: { search?: { step: string }; state?: { wizardStep: boolean } }) => {
  fakeRouter.go(to.search?.step, to.state)
})
vi.mock('@tanstack/react-router', async () => {
  const { useSyncExternalStore } = await import('react')
  return {
    useNavigate: () => navigate,
    useRouter: () => ({ history: fakeRouter }),
    useSearch: () => ({ step: useSyncExternalStore(fakeRouter.subscribe, () => fakeRouter.location.step) }),
  }
})

// isFolderPickerSupported and GITHUB_APP_INSTALL_URL stay real — the former is
// driven by stubbing window.showDirectoryPicker directly (see
// setFolderPickerSupported below), per its own doc comment: it's read fresh
// during render specifically so a module-scope fake wouldn't exercise the
// branch it thinks it does.
vi.mock('@/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof Storage>()),
  addLocalVault: vi.fn(),
  addExampleVault: vi.fn(),
  addIcalVault: vi.fn(),
  addGitHubVaultOAuth: vi.fn(),
  startGitHubSignIn: vi.fn(() => Promise.resolve()),
  findReusableGitHubSession: vi.fn(() => Promise.resolve(null)),
  fetchInstalledRepos: vi.fn(),
  previewIcalFeed: vi.fn(),
}))

setupStore()

function setFolderPickerSupported(supported: boolean) {
  const win = window as unknown as { showDirectoryPicker?: () => void }
  if (supported) win.showDirectoryPicker = () => {}
  else delete win.showDirectoryPicker
}

afterEach(() => {
  vi.clearAllMocks()
  fakeRouter.go()
  setFolderPickerSupported(false)
})

describe('AddVaultWizard — source step', () => {
  it('offers GitHub, iCal and Tutorial cards, hiding Local when the folder picker is unsupported', () => {
    render(<AddVaultWizard />)

    expect(screen.getByRole('button', { name: /GitHub repository/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Calendar subscription/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Tutorial/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Local folder/ })).not.toBeInTheDocument()
  })

  it('offers a Local folder card once the folder picker is supported', () => {
    setFolderPickerSupported(true)
    render(<AddVaultWizard />)

    expect(screen.getByRole('button', { name: /Local folder/ })).toBeInTheDocument()
  })

  it('omits the Tutorial card once an example vault already exists', () => {
    useStore.setState({ vaults: [{ id: 'example', name: 'Tutorial', kind: 'example' }] })
    render(<AddVaultWizard />)

    expect(screen.queryByRole('button', { name: /^Tutorial/ })).not.toBeInTheDocument()
  })

  it('defaults to GitHub selected', () => {
    render(<AddVaultWizard />)

    expect(screen.getByRole('button', { name: /GitHub repository/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument()
  })

  it('marks whichever card is clicked pressed, and no other', () => {
    render(<AddVaultWizard />)
    fireEvent.click(screen.getByRole('button', { name: /Calendar subscription/ }))

    expect(screen.getByRole('button', { name: /Calendar subscription/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /GitHub repository/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('advances to the github step on Next when GitHub is selected', () => {
    render(<AddVaultWizard />)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    expect(screen.getByText('Connect a GitHub repository')).toBeInTheDocument()
  })

  it('advances to the ical step on Next when the calendar source is selected', () => {
    render(<AddVaultWizard />)
    fireEvent.click(screen.getByRole('button', { name: /Calendar subscription/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    expect(screen.getByText('Subscribe to a calendar')).toBeInTheDocument()
  })

  it('goes to the agenda and confirms once the local vault is added, naming a hidden Tutorial', async () => {
    setFolderPickerSupported(true)
    vi.mocked(addLocalVault).mockResolvedValue({ ...connected, tutorialHidden: true })
    render(<AddVaultWizard />)
    fireEvent.click(screen.getByRole('button', { name: /Local folder/ }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Choose folder' })); await Promise.resolve() })

    expect(navigate).toHaveBeenCalledWith({ to: '/', replace: true })
    expect(toast.success).toHaveBeenCalledWith('Notes connected. Tutorial hidden. You can restore it from Add folder or calendar.')
    expect(addLocalVault).toHaveBeenCalledTimes(1)
  })

  it('stays on the wizard when the folder picker is cancelled', async () => {
    setFolderPickerSupported(true)
    vi.mocked(addLocalVault).mockResolvedValue(undefined)
    render(<AddVaultWizard />)
    fireEvent.click(screen.getByRole('button', { name: /Local folder/ }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Choose folder' })); await Promise.resolve() })

    expect(addLocalVault).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('adds the example vault and navigates away immediately when Tutorial is chosen', async () => {
    render(<AddVaultWizard />)
    fireEvent.click(screen.getByRole('button', { name: /^Tutorial/ }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add' })); await Promise.resolve() })

    expect(navigate).toHaveBeenCalledWith({ to: '/settings', replace: true })
    expect(addExampleVault).toHaveBeenCalledTimes(1)
  })
})

describe('AddVaultWizard — iCal step', () => {
  function goToIcalStep() {
    render(<AddVaultWizard />)
    fireEvent.click(screen.getByRole('button', { name: /Calendar subscription/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  }

  it('disables "Check calendar" until an address is entered', () => {
    goToIcalStep()
    expect(screen.getByRole('button', { name: 'Check calendar' })).toBeDisabled()

    fireEvent.change(screen.getByPlaceholderText(/calendar\.google\.com/), { target: { value: 'https://example.com/feed.ics' } })
    expect(screen.getByRole('button', { name: 'Check calendar' })).toBeEnabled()
  })

  it('previews the feed and seeds the name field from the result', async () => {
    vi.mocked(previewIcalFeed).mockResolvedValue({ name: 'Team Calendar', eventCount: 3, skipped: [] })
    goToIcalStep()

    fireEvent.change(screen.getByPlaceholderText(/calendar\.google\.com/), { target: { value: 'https://example.com/feed.ics' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check calendar' })); await Promise.resolve() })

    expect(previewIcalFeed).toHaveBeenCalledWith('https://example.com/feed.ics')
    expect(screen.getByText('Team Calendar')).toBeInTheDocument()
    expect(screen.getByText('3 events found')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Team Calendar')).toBeInTheDocument()
  })

  it('shows a friendly error when the feed cannot be read, and no preview', async () => {
    vi.mocked(previewIcalFeed).mockRejectedValue(new Error('Not found'))
    goToIcalStep()

    fireEvent.change(screen.getByPlaceholderText(/calendar\.google\.com/), { target: { value: 'https://example.com/feed.ics' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check calendar' })); await Promise.resolve() })

    expect(screen.getByText('Not found')).toBeInTheDocument()

    const field = screen.getByRole('textbox', { name: 'Calendar address' })
    expect(screen.getByRole('alert')).toHaveTextContent('Not found')
    expect(field).toHaveFocus()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleDescription('Not found')

    fireEvent.change(field, { target: { value: 'https://example.com/other.ics' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'false')
    expect(field).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByText(/events found/)).not.toBeInTheDocument()
  })

  it('maps a network failure on the feed to an actionable message', async () => {
    vi.mocked(previewIcalFeed).mockRejectedValue(new TypeError('Failed to fetch'))
    goToIcalStep()

    fireEvent.change(screen.getByPlaceholderText(/calendar\.google\.com/), { target: { value: 'not a url' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check calendar' })); await Promise.resolve() })

    expect(screen.getByText(/Couldn't reach that address/)).toBeInTheDocument()
  })

  it('adds the calendar with the (possibly edited) name, then goes to the agenda', async () => {
    vi.mocked(previewIcalFeed).mockResolvedValue({ eventCount: 0, skipped: [] })
    vi.mocked(addIcalVault).mockResolvedValue({ ...connected, name: 'Family' })
    goToIcalStep()

    fireEvent.change(screen.getByPlaceholderText(/calendar\.google\.com/), { target: { value: 'https://example.com/feed.ics' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check calendar' })); await Promise.resolve() })

    fireEvent.change(screen.getByDisplayValue('Calendar'), { target: { value: 'Family' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add calendar' })); await Promise.resolve() })

    expect(navigate).toHaveBeenCalledWith({ to: '/', replace: true })
    expect(toast.success).toHaveBeenCalledWith('Family connected.')
    expect(addIcalVault).toHaveBeenCalledWith('https://example.com/feed.ics', 'Family')
  })

  it('stays on the calendar step, with no confirmation, when adding fails', async () => {
    vi.mocked(addIcalVault).mockResolvedValue(undefined)
    vi.mocked(previewIcalFeed).mockResolvedValue({ eventCount: 0, skipped: [] })
    goToIcalStep()

    fireEvent.change(screen.getByPlaceholderText(/calendar\.google\.com/), { target: { value: 'https://example.com/feed.ics' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check calendar' })); await Promise.resolve() })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add calendar' })); await Promise.resolve() })

    expect(screen.getByRole('button', { name: 'Add calendar' })).toBeEnabled()
    expect(navigate).not.toHaveBeenCalledWith({ to: '/', replace: true })
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('goes back to the source step', () => {
    goToIcalStep()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))

    expect(screen.getByRole('button', { name: /GitHub repository/ })).toBeInTheDocument()
  })
})

describe('AddVaultWizard — GitHub step', () => {
  function goToGitHubStep() {
    render(<AddVaultWizard />)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  }

  it('links to the GitHub App install page in a new tab', () => {
    goToGitHubStep()
    const link = screen.getByRole('link', { name: 'Install the GitHub App' })

    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noreferrer')
  })

  it('starts GitHub sign-in and shows a disabled redirecting state', async () => {
    // Never resolves, like the real full-page redirect that unmounts the
    // component before startGitHubSignIn's promise would settle.
    vi.mocked(startGitHubSignIn).mockReturnValue(new Promise(() => {}))
    goToGitHubStep()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' })); await Promise.resolve() })

    expect(startGitHubSignIn).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Redirecting to GitHub…' })).toBeDisabled()
  })

  it('re-enables the button when sign-in fails instead of redirecting', async () => {
    // startGitHubSignIn catches its own errors and resolves normally instead
    // of navigating away — the button must not stay disabled forever.
    vi.mocked(startGitHubSignIn).mockResolvedValue(undefined)
    goToGitHubStep()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in with GitHub' })); await Promise.resolve() })

    expect(screen.getByRole('button', { name: 'Sign in with GitHub' })).toBeEnabled()
  })

  it('goes back to the source step', () => {
    goToGitHubStep()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))

    expect(screen.getByRole('button', { name: /GitHub repository/ })).toBeInTheDocument()
  })
})

describe('AddVaultWizard — GitHub step — reusing an existing sign-in', () => {
  const githubVault = {
    id: 'v1', name: 'acme/notes', kind: 'github' as const,
    github: { owner: 'acme', repo: 'notes', branch: 'main' },
  }
  const session = { accessToken: 'at', refreshToken: 'rt', expiresAt: Date.now() + 3_600_000, login: 'octocat' }

  function goToGitHubStep() {
    useStore.setState({ vaults: [githubVault] })
    render(<AddVaultWizard />)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  }

  it('checks for a reusable session against the account\'s existing GitHub vaults', () => {
    goToGitHubStep()

    expect(findReusableGitHubSession).toHaveBeenCalledWith(['v1'])
  })

  it('falls back to the Sign in with GitHub button when the reuse check itself rejects', async () => {
    vi.mocked(findReusableGitHubSession).mockRejectedValue(new Error('IndexedDB unavailable'))
    goToGitHubStep()

    expect(await screen.findByRole('button', { name: 'Sign in with GitHub' })).toBeInTheDocument()
    expect(fetchInstalledRepos).not.toHaveBeenCalled()
  })

  it('shows "Signed in as" and the live repo list instead of a sign-in button when a session is reused', async () => {
    vi.mocked(findReusableGitHubSession).mockResolvedValue(session)
    vi.mocked(fetchInstalledRepos).mockResolvedValue([{ owner: 'acme', repo: 'journal', branch: 'main' }])
    goToGitHubStep()

    expect(await screen.findByRole('button', { name: 'acme/journal' })).toBeInTheDocument()
    expect(screen.getByText('octocat')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign in with GitHub' })).not.toBeInTheDocument()
    expect(fetchInstalledRepos).toHaveBeenCalledWith('at')
  })

  it('falls back to the Sign in with GitHub button when no session can be reused', async () => {
    vi.mocked(findReusableGitHubSession).mockResolvedValue(null)
    goToGitHubStep()

    expect(await screen.findByRole('button', { name: 'Sign in with GitHub' })).toBeInTheDocument()
    expect(fetchInstalledRepos).not.toHaveBeenCalled()
  })

  it('connects the picked repo with the reused tokens and navigates away, without a fresh sign-in', async () => {
    vi.mocked(findReusableGitHubSession).mockResolvedValue(session)
    vi.mocked(fetchInstalledRepos).mockResolvedValue([{ owner: 'acme', repo: 'journal', branch: 'main' }])
    goToGitHubStep()
    const repoButton = await screen.findByRole('button', { name: 'acme/journal' })
    vi.mocked(addGitHubVaultOAuth).mockResolvedValue({ ...connected, name: 'acme/journal' })

    await act(async () => {
      fireEvent.click(repoButton)
      await Promise.resolve()
    })

    expect(navigate).toHaveBeenCalledWith({ to: '/', replace: true })
    expect(toast.success).toHaveBeenCalledWith('acme/journal connected.')
    expect(addGitHubVaultOAuth).toHaveBeenCalledWith({
      owner: 'acme', repo: 'journal', branch: 'main',
      accessToken: 'at', refreshToken: 'rt', expiresAt: session.expiresAt,
    })
    expect(startGitHubSignIn).not.toHaveBeenCalled()
  })

  it('returns to the repo list when connecting fails', async () => {
    vi.mocked(addGitHubVaultOAuth).mockResolvedValue(undefined)
    vi.mocked(findReusableGitHubSession).mockResolvedValue(session)
    vi.mocked(fetchInstalledRepos).mockResolvedValue([{ owner: 'acme', repo: 'journal', branch: 'main' }])
    goToGitHubStep()
    const repoButton = await screen.findByRole('button', { name: 'acme/journal' })

    await act(async () => { fireEvent.click(repoButton); await Promise.resolve() })

    expect(screen.getByRole('button', { name: 'acme/journal' })).toBeInTheDocument()
    expect(navigate).not.toHaveBeenCalledWith({ to: '/', replace: true })
  })

  it('maps a network failure on the repo list to an actionable message', async () => {
    vi.mocked(findReusableGitHubSession).mockResolvedValue(session)
    vi.mocked(fetchInstalledRepos).mockRejectedValue(new TypeError('Failed to fetch'))
    goToGitHubStep()

    expect(await screen.findByText(/Couldn't reach GitHub/)).toBeInTheDocument()
  })

  it('shows an error, but keeps the "Signed in as" label, when the repo list fails to load', async () => {
    vi.mocked(findReusableGitHubSession).mockResolvedValue(session)
    vi.mocked(fetchInstalledRepos).mockRejectedValue(new Error('Could not list repositories.'))
    goToGitHubStep()

    expect(await screen.findByText('Could not list repositories.')).toBeInTheDocument()
    expect(screen.getByText('octocat')).toBeInTheDocument()
  })

  it('starts a fresh sign-in from the picker\'s "different account" row', async () => {
    vi.mocked(findReusableGitHubSession).mockResolvedValue(session)
    vi.mocked(fetchInstalledRepos).mockResolvedValue([])
    goToGitHubStep()

    fireEvent.click(await screen.findByRole('button', { name: /Sign in with a different account/ }))

    expect(startGitHubSignIn).toHaveBeenCalledTimes(1)
  })

  // The repo fetch failing is the one state with no list to pick from, so the
  // out-links — and the sign-in-again row especially — are the only way
  // forward. They used to disappear exactly when they were needed most.
  it('still offers the picker\'s out-links when the repo fetch failed', async () => {
    vi.mocked(findReusableGitHubSession).mockResolvedValue(session)
    vi.mocked(fetchInstalledRepos).mockRejectedValue(new Error('Could not list repositories.'))
    goToGitHubStep()

    expect(await screen.findByText('Could not list repositories.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Sign in with a different account/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Add another repository/ })).toBeInTheDocument()
  })

  it('marks a repo that already backs a vault as added, and refuses to add it twice', async () => {
    useStore.setState({ vaults: [githubVault] })
    vi.mocked(findReusableGitHubSession).mockResolvedValue(session)
    vi.mocked(fetchInstalledRepos).mockResolvedValue([
      { owner: 'acme', repo: 'notes', branch: 'main' },
      { owner: 'acme', repo: 'journal', branch: 'main' },
    ])
    goToGitHubStep()

    // The vault's own repo — offered, but inert.
    const taken = await screen.findByRole('button', { name: /acme\/notes/ })
    expect(taken).toBeDisabled()
    expect(taken).toHaveTextContent('Added')

    fireEvent.click(taken)
    expect(addGitHubVaultOAuth).not.toHaveBeenCalled()

    // The one that isn't a vault yet still works.
    expect(screen.getByRole('button', { name: /acme\/journal/ })).toBeEnabled()
  })
})
