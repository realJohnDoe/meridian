// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import PeopleRows from './PeopleRows'
import type { MeanwhileGroup } from '@/types'

// jsdom lays nothing out; without a rect the picker's list doesn't render (see ListedOnRow.test).
Element.prototype.getBoundingClientRect = () =>
  ({ x: 0, y: 100, top: 100, left: 0, right: 200, bottom: 130, width: 200, height: 30, toJSON: () => ({}) })
Element.prototype.scrollIntoView = () => {}

function setup(meanwhile: MeanwhileGroup[], canAddGroup = true) {
  const onChange = vi.fn()
  const onTitleChange = vi.fn()
  render(<PeopleRows title="Karate" participants={['alex']} meanwhile={meanwhile} allParticipants={['alex', 'mia', 'sam']}
    canAddGroup={canAddGroup} onChange={onChange} onTitleChange={onTitleChange} />)
  return { onChange, onTitleChange }
}

// What the file held, where the typed field can't give it back.
const YEAR: MeanwhileGroup = { title: '2024', participants: ['sam'], extra: { title: 2024, note: 'x' } }

describe('PeopleRows', () => {
  it('drops the authored title when it is renamed or cleared', () => {
    const { onTitleChange } = setup([YEAR])
    const input = screen.getByRole('textbox', { name: 'What this group does' })
    fireEvent.change(input, { target: { value: 'Football' } })
    expect(onTitleChange).toHaveBeenLastCalledWith([{ title: 'Football', participants: ['sam'], extra: { note: 'x' } }])
    fireEvent.change(input, { target: { value: '' } })
    expect(onTitleChange).toHaveBeenLastCalledWith([{ participants: ['sam'], extra: { note: 'x' } }])
  })

  it('removes a group with its last person, or by its button', () => {
    const { onChange } = setup([{ participants: ['sam'] }, { participants: ['mia'] }])
    fireEvent.click(screen.getByRole('button', { name: 'Remove sam' }))
    expect(onChange).toHaveBeenLastCalledWith({ meanwhile: [{ participants: ['mia'] }] })
    fireEvent.click(screen.getByRole('button', { name: 'Remove Meanwhile group 2' }))
    expect(onChange).toHaveBeenLastCalledWith({ meanwhile: [{ participants: ['sam'] }] })
  })

  it('suggests only people not yet placed', () => {
    const { onChange } = setup([{ participants: ['sam'] }])
    fireEvent.click(screen.getByRole('button', { name: 'meanwhile…' }))
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['mia'])
    fireEvent.click(screen.getByRole('option', { name: 'mia' }))
    expect(onChange).toHaveBeenLastCalledWith({ meanwhile: [{ participants: ['sam'] }, { participants: ['mia'] }] })
  })

  it('explains the meanwhile picker', () => {
    setup([{ participants: ['sam'] }])
    fireEvent.click(screen.getByRole('button', { name: 'meanwhile…' }))
    expect(screen.getByText('What others are doing at the same time, e.g. Sam: picks up Mia.')).toBeInTheDocument()
  })

  it('heads the participants with the title only once there is a group', () => {
    setup([])
    expect(screen.queryByText('Karate')).not.toBeInTheDocument()
    cleanup()
    setup([{ participants: ['sam'] }])
    expect(within(screen.getByRole('group', { name: 'Karate' })).getByText('alex')).toBeInTheDocument()
  })

  it('shows existing groups without offering a new one', () => {
    setup([{ participants: ['sam'] }], false)
    expect(within(screen.getByRole('group', { name: 'Meanwhile group 1' })).getByText('sam')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'meanwhile…' })).not.toBeInTheDocument()
  })
})
