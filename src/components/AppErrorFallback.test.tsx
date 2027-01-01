// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ErrorComponentProps } from '@tanstack/react-router'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...rest }: { to: string; children: React.ReactNode }) => <a href={to} {...rest}>{children}</a>,
}))

const reload = vi.fn()
const realLocation = window.location

beforeEach(() => {
  vi.resetModules()
  reload.mockClear()
  Object.defineProperty(window, 'location', { configurable: true, value: { reload } })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  Object.defineProperty(window, 'location', { configurable: true, value: realLocation })
  vi.restoreAllMocks()
})

const props = (message: string): ErrorComponentProps => ({ error: new Error(message), reset: vi.fn() })

describe('AppErrorFallback', () => {
  it('shows the error and the way out', async () => {
    const { default: AppErrorFallback } = await import('./AppErrorFallback')
    render(<AppErrorFallback {...props('bad occurrence')} />)
    expect(screen.getByText('Something went wrong')).toBeInTheDocument()
    expect(screen.getByText('bad occurrence')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload app' })).toBeInTheDocument()
  })

  it('offers a way back to the agenda that also clears the error', async () => {
    const { default: AppErrorFallback } = await import('./AppErrorFallback')
    const p = props('Invalid time value')
    render(<AppErrorFallback {...p} />)
    const link = screen.getByRole('link', { name: 'Go to agenda' })
    expect(link).toHaveAttribute('href', '/')
    link.click()
    expect(p.reset).toHaveBeenCalled()
  })

  it('shows a skeleton, not the error, once a stale chunk has triggered a reload', async () => {
    const { default: AppErrorFallback, reloadForNewBuild } = await import('./AppErrorFallback')
    reloadForNewBuild()
    expect(reload).toHaveBeenCalledTimes(1)
    const { container } = render(<AppErrorFallback {...props('Failed to fetch dynamically imported module')} />)
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull()
  })

  it('shows the error after a wait, if the reload has not landed', async () => {
    vi.useFakeTimers()
    const { default: AppErrorFallback, reloadForNewBuild } = await import('./AppErrorFallback')
    reloadForNewBuild()
    render(<AppErrorFallback {...props('Failed to fetch dynamically imported module')} />)
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(screen.getByText("Couldn't load the latest version")).toBeInTheDocument()
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload app' })).toBeInTheDocument()
  })
})
