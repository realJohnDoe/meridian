// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TimedBlock } from './TimedBlock'
import { setupStore, makeOcc } from '@/test-utils'

setupStore()

describe('TimedBlock meanwhile groups', () => {
  const show = (dh: number, compact = false) => {
    const o = makeOcc({ metadata: { jsTime: new Date('2026-06-15T09:00:00'), meanwhile: [
      { participants: ['Sam', 'Mia'] }, { title: 'Football', participants: ['Kim'] },
    ] } })
    render(<TimedBlock o={o} dh={dh} colIndex={0} totalCols={1} hour12={false} onOpen={vi.fn()} compact={compact} />)
    return screen.getByRole('button')
  }

  it('gives each group a line in an hour-long block', () => {
    show(1)
    expect(screen.getByText('Meanwhile Sam with Mia')).toBeInTheDocument()
    expect(screen.getByText('Meanwhile Football: Kim')).toBeInTheDocument()
  })

  it('joins the groups where the block has one line left', () => {
    show(0.75)
    expect(screen.getByText('Meanwhile Sam with Mia · Football: Kim')).toBeInTheDocument()
  })

  it('puts them after the title in a block of one line', () => {
    expect(show(0.5)).toHaveTextContent('Standup Meanwhile Sam with Mia · Football: Kim')
  })

  it('leaves them out of the week view', () => {
    const block = show(2, true)
    expect(block).not.toHaveTextContent('Meanwhile')
    expect(block).toHaveAccessibleName('Standup, 09:00')
  })
})

describe('TimedBlock strikethrough', () => {
  const show = (done?: boolean) => {
    const o = makeOcc({ metadata: { done, jsTime: new Date('2020-01-01T09:00:00') } })
    render(<TimedBlock o={o} dh={1} colIndex={0} totalCols={1} hour12={false} onOpen={vi.fn()} />)
    return screen.getByRole('button')
  }

  it('strikes a done task through', () => {
    expect(show(true)).toHaveClass('line-through')
  })

  it('leaves a past event unstruck', () => {
    expect(show()).not.toHaveClass('line-through')
  })
})

describe('TimedBlock participants', () => {
  const show = (participants: string[]) => {
    const o = makeOcc({ metadata: { participants, jsTime: new Date('2026-06-15T09:00:00') } })
    render(<TimedBlock o={o} dh={1} colIndex={0} totalCols={1} hour12={false} onOpen={vi.fn()} />)
    return screen.getByRole('button')
  }

  it('names them all and draws two circles and a count', () => {
    const block = show(['Alice', 'Bob', 'Cleo', 'Dan', 'Eve'])
    expect(block).toHaveAccessibleName('Standup, 09:00, Participants: Alice, Bob, Cleo, Dan, Eve')
    expect(screen.getByTitle('Alice')).toHaveTextContent('A')
    expect(screen.getByTitle('Bob')).toHaveTextContent('B')
    expect(screen.getByTitle('Cleo, Dan, Eve')).toHaveTextContent('+3')
  })
})
