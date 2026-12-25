/** PROTOTYPE (#1657): the floating variant switcher. Not part of the design. */
import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, X } from 'lucide-react'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useStore, NO_PARTICIPANT } from '@/store'
import { isVariant, PEOPLE, setVariant, SITUATIONS, usePrototype, VARIANTS, type Variant } from './model'

const KEYS = Object.keys(VARIANTS) as Variant[]
const SELECT = 'h-8 min-w-0 flex-1 rounded-full bg-white/15 px-2 text-xs [&>option]:text-black'

export function PrototypeBar() {
  const { variant } = usePrototype()
  const navigate = useNavigate()
  const inUrl = useRouterState({ select: s => (s.location.search as { variant?: unknown }).variant })
  const hidden = useStore(s => s.hiddenParticipants.example)
  const [shown, setShown] = useState(true)

  useEffect(() => { if (isVariant(inUrl)) setVariant(inUrl) }, [inUrl])

  function go(step: number) {
    const next = KEYS[(KEYS.indexOf(variant) + step + KEYS.length) % KEYS.length]
    void navigate({ to: '.', search: (prev: Record<string, unknown>) => ({ ...prev, variant: next }), replace: true })
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.closest('input, textarea, select, [contenteditable], [role=dialog]')) return
      if (e.key === 'ArrowLeft') go(-1)
      if (e.key === 'ArrowRight') go(1)
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  })

  const visible = PEOPLE.filter(p => !hidden?.includes(p))
  const viewer = hidden?.length ? (visible.length === 1 ? visible[0] : 'custom') : ''
  const viewAs = (person: string) => {
    useStore.setState({ hiddenParticipants: person ? { example: [NO_PARTICIPANT, ...PEOPLE.filter(p => p !== person)] } : {} })
  }

  if (import.meta.env.PROD) return null
  if (!shown) return (
    <button type="button" className="fixed z-40 bottom-20 left-2 h-8 rounded-full bg-black px-3 text-xs text-white shadow-lg" onClick={() => { setShown(true) }}>
      {variant}
    </button>
  )
  return (
    <div data-prototype-bar className="fixed z-40 bottom-20 left-1/2 -translate-x-1/2 w-[min(23rem,calc(100vw-1rem))] rounded-3xl border border-white/30 bg-black p-1.5 text-white shadow-lg">
      <div className="flex items-center">
        <button type="button" aria-label="Previous variant" className="size-9 flex items-center justify-center" onClick={() => { go(-1) }}><ArrowLeft size={16} /></button>
        <span className="flex-1 text-center text-sm font-medium">{variant} ({VARIANTS[variant]})</span>
        <button type="button" aria-label="Next variant" className="size-9 flex items-center justify-center" onClick={() => { go(1) }}><ArrowRight size={16} /></button>
        <button type="button" aria-label="Hide prototype bar" className="size-9 flex items-center justify-center opacity-70" onClick={() => { setShown(false) }}><X size={14} /></button>
      </div>
      <div className="flex gap-1.5">
        <select aria-label="View as" className={SELECT} value={viewer} onChange={e => { viewAs(e.target.value) }}>
          <option value="">Everyone</option>
          {PEOPLE.map(p => <option key={p} value={p}>Only {p}</option>)}
          {viewer === 'custom' && <option value="custom">Custom filter</option>}
        </select>
        <select aria-label="Go to situation" className={SELECT} value="" onChange={e => {
          void navigate({ to: '/day/$date', params: { date: e.target.value } })
        }}>
          <option value="">Situation…</option>
          {SITUATIONS.map(s => <option key={s.label} value={s.date}>{s.label}</option>)}
        </select>
      </div>
    </div>
  )
}
