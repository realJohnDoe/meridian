import { cn } from '@/lib/cn'

interface ParticipantCirclesProps {
  participants: string[]
  /** How many get a circle of their own; one "+N" circle stands for the rest. */
  count: number
  className: string
  /** Added to every circle but the first. */
  overlapClassName: string
}

/** A participant's initials in a circle, for a stack of them; the caller sizes and colours it. */
export function ParticipantCircles({ participants, count, className, overlapClassName }: ParticipantCirclesProps) {
  const hidden = participants.slice(count)
  const circle = (key: string, title: string, text: string, i: number) => (
    <span key={key} title={title} className={cn('flex items-center justify-center rounded-full font-semibold', className, i > 0 && overlapClassName)}>
      {text}
    </span>
  )
  return (
    <>
      {participants.slice(0, count).map((name, i) =>
        circle(name, name, name.trim().split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 2) || '?', i))}
      {hidden.length > 0 && circle('+', hidden.join(', '), `+${hidden.length}`, count)}
    </>
  )
}
