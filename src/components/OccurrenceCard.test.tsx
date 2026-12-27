// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import OccurrenceCard from './OccurrenceCard'
import { setupStore, makeOcc, TEST_VAULT } from '@/test-utils'
import { fmtShort } from '@/format'
import { parseDateString } from '@/model'
import { useStore } from '@/store'

setupStore()

describe('OccurrenceCard', () => {
  describe('leading slot', () => {
    it('leadingIcon="checkbox" shows a checkbox for a trackable occurrence', () => {
      const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Task', done: false } })
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="checkbox" />)
      expect(screen.getByRole('checkbox', { name: 'Mark Task done' })).toBeInTheDocument()
    })

    it('has no checkbox on a task seen from a meanwhile group, which is not theirs to tick', () => {
      const occ = { ...makeOcc({ metadata: { done: false } }), seenAs: { title: 'With Mia', participants: ['Mia'] } }
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="checkbox" />)
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    })

    it('leadingIcon="checkbox" shows a dot in the event color for a non-trackable occurrence', () => {
      const occ = makeOcc() // metadata.done undefined -> not trackable
      const { container } = render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="checkbox" />)
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      expect(container.querySelector('.lucide-calendar-days, .lucide-file-text, .lucide-square-check-big')).not.toBeInTheDocument()
      expect(container.querySelector('.text-mark-event > .rounded-full')).toBeInTheDocument()
    })

    it.each([false, true])('the checkbox carries the priority color (done: %s)', done => {
      const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Task', done, priority: 'high' } })
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="checkbox" />)
      expect(screen.getByRole('checkbox').closest('.text-mark-priority-1')).toBeInTheDocument()
    })

    it('leadingIcon="kind" always shows KindIcon, even for a trackable occurrence', () => {
      const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Task', done: false } })
      const { container } = render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      expect(container.querySelector('.lucide-circle')).toBeInTheDocument()
    })

    it.each([[false, 'lucide-circle'], [true, 'lucide-circle-check']])('leadingIcon="kind" shows a round task icon (done: %s)', (done, icon) => {
      const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Task', done } })
      const { container } = render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
      expect(container.querySelector(`.${icon}`)).toBeInTheDocument()
      expect(container.querySelector('.lucide-square-check-big')).not.toBeInTheDocument()
    })

    it('leadingIcon="both" shows the checkbox for a trackable occurrence', () => {
      const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Task', done: false } })
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="both" />)
      expect(screen.getByRole('checkbox')).toBeInTheDocument()
    })

    it('leadingIcon="both" falls back to KindIcon for a non-trackable occurrence', () => {
      const occ = makeOcc() // no `done` field -> event
      const { container } = render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="both" />)
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      expect(container.querySelector('.lucide-calendar-days')).toBeInTheDocument()
    })
  })

  it('shows and announces "Untitled" for an entry without a title', () => {
    const occ = makeOcc({ metadata: { title: '', done: false } })
    render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="checkbox" />)
    expect(screen.getByRole('button', { name: 'Untitled' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Mark Untitled done' })).toBeInTheDocument()
    expect(screen.getByText('Untitled')).toHaveClass('text-muted-foreground')
  })

  describe('done / dimmed state', () => {
    it('strike-throughs the title and shows the done overlay when metadata.done is true', () => {
      const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Done Task', done: true } })
      const { container } = render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="checkbox" />)
      expect(screen.getByText('Done Task')).toHaveClass('line-through')
      expect(container.querySelector('[style*="done-overlay"]')).toBeInTheDocument()
    })

    it('shows the done overlay (but not strike-through) for a past, non-done event', () => {
      const now = new Date('2026-06-16T12:00:00')
      const occ = makeOcc({ date: '2026-06-15', time: '09:00', metadata: { fileSlug: 'note', title: 'Past Event', jsTime: new Date('2026-06-15T09:00:00') } })
      const { container } = render(<OccurrenceCard occ={occ} now={now} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
      expect(screen.getByText('Past Event')).not.toHaveClass('line-through')
      expect(container.querySelector('[style*="done-overlay"]')).toBeInTheDocument()
    })

    it('shows neither strike-through nor the done overlay for an open, non-past occurrence', () => {
      const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Open Task', done: false } })
      const { container } = render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="checkbox" />)
      expect(screen.getByText('Open Task')).not.toHaveClass('line-through')
      expect(container.querySelector('[style*="done-overlay"]')).not.toBeInTheDocument()
    })
  })

  describe('recurrence icon', () => {
    it('shows the recurrence icon only when the occurrence has an ownerId', () => {
      const standalone = makeOcc({ id: 'a' })
      const { container, rerender } = render(<OccurrenceCard occ={standalone} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
      expect(container.querySelector('.lucide-repeat-2')).not.toBeInTheDocument()

      const recurring = makeOcc({ id: 'b', ownerId: 'series-1' })
      rerender(<OccurrenceCard occ={recurring} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
      expect(container.querySelector('.lucide-repeat-2')).toBeInTheDocument()
    })
  })

  describe('multi-day title', () => {
    it('suffixes the day of the span only when showSpanDay is set', () => {
      const occ = makeOcc({ date: '2026-06-15', metadata: { fileSlug: 'note', title: 'Trip', duration: '3 days', jsTime: new Date('2026-06-16T00:00:00') } })
      const card = (showSpanDay: boolean) =>
        <OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" showSpanDay={showSpanDay} />
      const { rerender } = render(card(false))
      expect(screen.getByText('Trip')).toBeInTheDocument()
      rerender(card(true))
      expect(screen.getByText('Trip (Day 2/3)')).toBeInTheDocument()
    })
  })

  describe('meta row', () => {
    it('renders no meta row when there is nothing to show', () => {
      const occ = makeOcc({ time: '', metadata: { fileSlug: 'note', title: 'Bare' } })
      const { container } = render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" showTagsParticipants={false} />)
      expect(screen.getByText('Bare')).toBeInTheDocument()
      // No time/date/duration/tags configured, and participants are hidden -> no meta badges at all
      // (both Badge variants used in the meta row share the `text-2xs` size class).
      expect(container.querySelectorAll('.text-2xs').length).toBe(0)
    })

    it('shows a date badge computed via fmtShort when showDate is true', () => {
      const occ = makeOcc({ date: '2026-06-15' })
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" showDate />)
      const expected = fmtShort(parseDateString('2026-06-15')!)
      expect(screen.getByText(expected)).toBeInTheDocument()
    })

    it('shows an inline time chip in the meta row when showTime="badge"', () => {
      const occ = makeOcc({ time: '09:00' })
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" showTime="badge" />)
      expect(screen.getByText('09:00')).toBeInTheDocument()
    })

    it('hides the time chip when showTime="none"', () => {
      const occ = makeOcc({ time: '09:00' })
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" showTime="none" />)
      expect(screen.queryByText('09:00')).not.toBeInTheDocument()
    })

    it('shows a formatted duration chip when a duration is set and no time is scheduled', () => {
      const occ = makeOcc({ time: '', metadata: { fileSlug: 'note', duration: '90 minutes' } })
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
      expect(screen.getByText('1 hour, 30 minutes')).toBeInTheDocument()
    })

    it('reads listedOn as "in" once, then each list', () => {
      const occ = makeOcc()
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" listedOn={['Project X', 'Groceries']} />)
      expect(screen.getByText('Project X')).toHaveTextContent('inProject X')
      expect(screen.getByText('Groceries')).toHaveTextContent(/^Groceries$/)
    })

    it('styles the vault-source badge with the vault color when one is set', () => {
      useStore.setState({
        defaultVaultId: 'other-vault',
        vaults: [
          { id: TEST_VAULT, name: 'Work', kind: 'local', color: 'blue' },
          { id: 'other-vault', name: 'Home', kind: 'local' },
        ],
      })
      const occ = makeOcc()
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
      const badge = screen.getByText('Work')
      expect(badge).toHaveClass('bg-note-tint', 'border-[var(--chip-border)]')
    })

    it('replaces the vault badge with a priority one when coloring by vault', () => {
      useStore.setState({
        colorBy: 'vault',
        vaults: [
          { id: TEST_VAULT, name: 'Work', kind: 'local', color: 'blue' },
          { id: 'other-vault', name: 'Home', kind: 'local' },
        ],
      })
      const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Task', done: false, priority: 'high' } })
      const { container } = render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
      expect(screen.queryByText('Work')).toBeNull()
      const badge = screen.getByText('High')
      expect(badge).toHaveClass('bg-priority-1-tint', 'border-[var(--chip-border)]')
      // …and the mark takes the vault's color, not the priority's.
      expect(container.querySelector('.text-mark-note')).not.toBeNull()
    })

    it('shows no chip when coloring by vault and the task has no priority', () => {
      useStore.setState({
        colorBy: 'vault',
        vaults: [
          { id: TEST_VAULT, name: 'Work', kind: 'local', color: 'blue' },
          { id: 'other-vault', name: 'Home', kind: 'local' },
        ],
      })
      const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Task', done: false } })
      const { container } = render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
      expect(container.querySelector('[data-chip]')).toBeNull()
    })

    it('paints a colorless vault neutral when coloring by vault', () => {
      useStore.setState({
        colorBy: 'vault',
        vaults: [
          { id: TEST_VAULT, name: 'Work', kind: 'local' },
          { id: 'other-vault', name: 'Home', kind: 'local' },
        ],
      })
      const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Task', done: false, priority: 'high' } })
      const { container } = render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
      expect(container.querySelector('.text-muted-foreground:has(svg)')).not.toBeNull()
      expect(container.querySelector('.text-mark-priority-1')).toBeNull()
    })

    it('leaves the vault-source badge uncolored when the vault has no color', () => {
      useStore.setState({
        defaultVaultId: 'other-vault',
        vaults: [
          { id: TEST_VAULT, name: 'Work', kind: 'local' },
          { id: 'other-vault', name: 'Home', kind: 'local' },
        ],
      })
      const occ = makeOcc()
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
      const badge = screen.getByText('Work')
      expect(badge).toHaveClass('bg-secondary', 'border-[var(--chip-border)]')
    })
  })

  describe('participants', () => {
    const renderWith = (participants: string[]) => {
      const occ = makeOcc({ metadata: { fileSlug: 'note', participants } })
      return render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
    }

    it('shows all of 4 participants rather than a +1 badge', () => {
      renderWith(['Alice', 'Bob', 'Carol', 'Dave'])
      expect(screen.getByTitle('Dave')).toHaveTextContent('D')
      expect(screen.queryByText('+1')).not.toBeInTheDocument()
    })

    it('shows 3 participants and a +N overflow badge beyond 4', () => {
      renderWith(['Alice', 'Bob', 'Carol', 'Dave', 'Erin'])
      expect(screen.queryByTitle('Dave')).not.toBeInTheDocument()
      expect(screen.getByText('+2')).toHaveAttribute('title', 'Dave, Erin')
    })

    it('describes date, time and priority even when neither date nor time is drawn', () => {
      const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Task', done: false, priority: 'high', duration: '30 minutes' } })
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" showTime="none" />)
      expect(screen.getByRole('button', { name: 'Task' }))
        .toHaveAccessibleDescription(`${fmtShort(parseDateString(occ.date)!)}, 09:00 – 09:30, High priority`)
    })

    it('describes the card with every participant, and a click on the stack opens the entry', () => {
      const onOpen = vi.fn()
      const occ = makeOcc({ date: '', time: '', metadata: { fileSlug: 'note', participants: ['Alice', 'Bob', 'Carol', 'Dave'] } })
      render(<OccurrenceCard occ={occ} onOpen={onOpen} onToggleDone={vi.fn()} leadingIcon="kind" />)
      expect(screen.getByRole('button', { name: occ.metadata.title }))
        .toHaveAccessibleDescription('Participants: Alice, Bob, Carol, Dave')
      fireEvent.click(screen.getByTitle('Alice'))
      expect(onOpen).toHaveBeenCalledOnce()
    })

    it('shows a line per meanwhile group and names them in the description, only when asked to', () => {
      const occ = makeOcc({ date: '', time: '', metadata: { fileSlug: 'note', participants: ['Alex'], meanwhile: [
        { participants: ['Sam', 'Mia'] },
        { title: 'Football', participants: ['Kim', 'Ben', 'Jo'] },
      ] } })
      const card = (showMeanwhile: boolean) =>
        <OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" showMeanwhile={showMeanwhile} />
      const { rerender } = render(card(true))
      const button = screen.getByRole('button', { name: occ.metadata.title })
      expect(button).toHaveAccessibleDescription(
        'Participants: Alex Meanwhile Sam with Mia Meanwhile Football: Kim with Ben and Jo')

      rerender(card(false))
      expect(screen.queryByText('Meanwhile')).not.toBeInTheDocument()
      expect(button).toHaveAccessibleDescription('Participants: Alex')
    })

    it('hides participant avatars and listed-on chips when showTagsParticipants is false', () => {
      const occ = makeOcc({ metadata: { fileSlug: 'note', participants: ['Alice'] } })
      const { container } = render(
        <OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" listedOn={['Project X']} showTagsParticipants={false} />,
      )
      expect(container.querySelector('[title="Alice"]')).not.toBeInTheDocument()
      expect(screen.queryByText('Project X')).not.toBeInTheDocument()
    })
  })

  describe('interaction', () => {
    it('calls onOpen when the card surface is clicked', () => {
      const onOpen = vi.fn()
      const occ = makeOcc()
      render(<OccurrenceCard occ={occ} onOpen={onOpen} onToggleDone={vi.fn()} leadingIcon="kind" />)
      fireEvent.click(screen.getByRole('button', { name: occ.metadata.title }))
      expect(onOpen).toHaveBeenCalledTimes(1)
    })

    it('calls onToggleDone and optimistically checks the box when clicked', () => {
      const onToggleDone = vi.fn()
      const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Task', done: false } })
      render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={onToggleDone} leadingIcon="checkbox" />)
      const checkbox = screen.getByRole('checkbox')
      expect(checkbox).not.toBeChecked()

      fireEvent.click(checkbox)

      expect(onToggleDone).toHaveBeenCalledTimes(1)
      expect(checkbox).toBeChecked()
    })
  })
})

describe('OccurrenceCard end time', () => {
  it.each([
    ['2h 30m', '19:00 – 21:30'],
    ['soon', '19:00'],
  ])('shows %s as "%s"', (duration, times) => {
    const occ = makeOcc({ date: '2026-06-15', time: '19:00', metadata: { duration } })
    render(<OccurrenceCard occ={occ} onOpen={vi.fn()} onToggleDone={vi.fn()} leadingIcon="kind" />)
    expect(screen.getByRole('button')).toHaveAccessibleDescription(new RegExp(`, ${times}$`))
  })
})
