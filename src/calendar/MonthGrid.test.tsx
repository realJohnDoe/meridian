// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import MonthGrid from './MonthGrid'
import type * as Hooks from '@/hooks'
import { setupStore, seedStore, makeRoots, testKey } from '@/test-utils'
import type { StoreOcc } from '@/types'

vi.mock('@/hooks', async importOriginal => ({
  ...await importOriginal<typeof Hooks>(),
  useOpenEntry: () => () => {},
}))

setupStore()

function occ(id: string, time: string | null, done?: boolean, date = '2026-06-10'): StoreOcc {
  return { id, date, time, source: 'explicit', entryKey: testKey(`${id}.md`), metadata: { participants: [], done } }
}

function renderMonth(items: StoreOcc[], gridH = 800, monthKey = '2026-06') {
  seedStore(items, new Map(items.flatMap(o => [...makeRoots(`${o.id}.md`)])))
  return render(<MonthGrid monthKey={monthKey} ws={1} rowH={16} barTop={20} gridH={gridH} near onDayClick={() => {}} />)
}

const day = () => screen.findByRole('button', { name: /June 10/ })

describe('MonthGrid tasks', () => {
  it('counts open untimed tasks instead of naming them, and leaves done ones out', async () => {
    renderMonth([occ('bins', null, false), occ('laundry', null, false), occ('rent', null, true)])
    await vi.waitFor(async () => expect((await day()).getAttribute('aria-label')).toMatch(/2 open tasks$/))
    const cell = (await day()).parentElement!
    expect(cell.textContent).toBe('102tasks')
  })

  it('keeps a chip for events and timed tasks', async () => {
    renderMonth([occ('fair', null), occ('call', '09:00', false)])
    await vi.waitFor(async () => expect((await day()).getAttribute('aria-label')).toMatch(/2 events$/))
    const cell = (await day()).parentElement!
    expect(cell.textContent).toBe('10NoteNote') // makeRoots titles every entry "Note"
  })

  it('puts "+N" and the task count on one line when the cell is full', async () => {
    renderMonth([occ('a', null), occ('b', null), occ('c', null), occ('bins', null, false)], 0)
    await vi.waitFor(async () => expect((await day()).parentElement!.textContent).toMatch(/\+\d1task$/))
  })
})

describe('MonthGrid today', () => {
  it("puts the plain sheet behind today's entries only, and only when it has some", async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 5, 10, 12) })
    renderMonth([occ('a', null), occ('b', null)])
    await vi.waitFor(async () => expect((await day()).getAttribute('aria-label')).toMatch(/2 events$/))
    const bands = document.querySelectorAll<HTMLElement>('[data-today-band]')
    expect(bands).toHaveLength(1)
    // barTop 20, rows of 16 with a 2px gap: one gap above the first and below the last.
    expect(bands[0]!.style.top).toBe('18px')
    expect(bands[0]!.style.height).toBe('38px')
    vi.useRealTimers()
  })
})

describe('MonthGrid neighbouring days', () => {
  it('shows the entries of the days before and after the month', async () => {
    renderMonth([occ('before', null, undefined, '2026-06-30'), occ('after', null, undefined, '2026-08-01')], 800, '2026-07')
    for (const name of [/June 30/, /August 1,/]) {
      await vi.waitFor(() => expect(screen.getByRole('button', { name }).getAttribute('aria-label')).toMatch(/1 event$/))
    }
  })
})
