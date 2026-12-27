// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type * as ReactRouter from '@tanstack/react-router'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { useStore } from '@/store'
import { setupStore } from '@/test-utils'

const { navigateMock, startGitHubSignIn, paramsMock } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  startGitHubSignIn: vi.fn(),
  paramsMock: vi.fn<() => { owner: string; repo: string }>(),
}))

// Mocked for the same reason as in auth.callback.test.tsx.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouter>()
  return {
    ...actual,
    useNavigate: () => navigateMock,
    createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, useParams: () => paramsMock() }),
  }
})
vi.mock('@/storage', () => ({ startGitHubSignIn }))

const { Route } = await import('./join.$owner.$repo')
const JoinPage = (Route as unknown as { component: () => React.ReactElement }).component

setupStore()

beforeEach(() => {
  vi.clearAllMocks()
  startGitHubSignIn.mockResolvedValue(undefined)
  paramsMock.mockReturnValue({ owner: 'acme', repo: 'my.notes' })
  useStore.setState({ vaultLoading: false, vaults: [] })
})

describe('join screen', () => {
  it('names the repository and signs in only on request', async () => {
    render(<JoinPage />)
    expect(screen.getByRole('heading', { name: 'acme shared a calendar with you' })).toBeInTheDocument()
    expect(screen.getByText(/GitHub repository, acme\/my\.notes\./)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'open it on GitHub' })).toHaveAttribute('href', 'https://github.com/acme/my.notes/invitations')
    expect(startGitHubSignIn).not.toHaveBeenCalled()

    const button = screen.getByRole('button', { name: 'Sign in with GitHub' })
    fireEvent.click(button)
    expect(startGitHubSignIn).toHaveBeenCalledWith({ joinRepo: { owner: 'acme', repo: 'my.notes' } })
    await waitFor(() => expect(button).toBeEnabled())
  })

  it('opens the app when the repository is already connected, whatever its case', () => {
    useStore.setState({
      vaults: [{ id: 'v1', name: 'x', kind: 'github', github: { owner: 'Acme', repo: 'My.Notes', branch: 'main' } }],
    })
    render(<JoinPage />)
    expect(screen.queryByRole('button', { name: 'Sign in with GitHub' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open calendar' }))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/' })
  })

  it.each([
    { owner: 'acme/evil', repo: 'notes' },
    { owner: 'acme', repo: '..' },
    { owner: 'acme', repo: 'notes?x=1' },
  ])('refuses $owner/$repo, which cannot be a GitHub repository', params => {
    paramsMock.mockReturnValue(params)
    render(<JoinPage />)
    expect(screen.getByText("This invite link doesn't work")).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign in with GitHub' })).not.toBeInTheDocument()
  })
})
