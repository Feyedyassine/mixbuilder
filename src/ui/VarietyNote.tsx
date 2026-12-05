import { useEffect, useRef, useState } from 'react'
import { VARIETY_LABELS, type Variety, type VarietyLevel } from '@/sequencing/variety'
import { trackEvent } from '@/lib/analytics'

// One word about how varied the set is, with the reasons on hover or tap. Deliberately
// without colours: neither end is better.

const CARD_PX = 288

function Meter({ name, level }: { name: string; level: VarietyLevel }) {
  return (
    <div className="flex items-center gap-2">
      <dt className="w-14 text-neutral-500">{name}</dt>
      <dd className="flex items-center gap-2 text-neutral-200">
        <span className="flex gap-0.5" aria-hidden>
          {[0, 1, 2, 3, 4].map((i) => (
            <i
              key={i}
              className={`h-1.5 w-3 rounded-sm ${i <= level ? 'bg-neutral-300' : 'bg-neutral-700'}`}
            />
          ))}
        </span>
        {VARIETY_LABELS[level]}
      </dd>
    </div>
  )
}

/** Place inside a `relative` box; the card stays within its width. */
export default function VarietyNote({ variety }: { variety: Variety }) {
  const button = useRef<HTMLButtonElement>(null)
  const [left, setLeft] = useState<number | null>(null)
  const seen = useRef(false)
  const pressedWith = useRef('')
  const open = left !== null

  const show = () => {
    const el = button.current!
    const room = (el.offsetParent as HTMLElement | null)?.clientWidth ?? CARD_PX
    setLeft(Math.max(0, Math.min(el.offsetLeft, room - CARD_PX)))
    if (!seen.current) trackEvent('variety_viewed')
    seen.current = true
  }
  const hide = () => setLeft(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setLeft(null)
    const away = (e: PointerEvent) => {
      if (!button.current?.contains(e.target as Node)) setLeft(null)
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', away)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', away)
    }
  }, [open])

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls="variety-details"
        aria-label={`Variety: ${VARIETY_LABELS[variety.overall]}`}
        className="cursor-help underline decoration-neutral-600 decoration-dotted underline-offset-4 transition hover:text-neutral-200"
        onPointerEnter={(e) => e.pointerType === 'mouse' && show()}
        onPointerLeave={(e) => e.pointerType === 'mouse' && hide()}
        onPointerDown={(e) => {
          pressedWith.current = e.pointerType
        }}
        onClick={(e) => {
          // A mouse opens it by arriving. Fingers and the keyboard (detail 0) toggle it.
          if (e.detail > 0 && pressedWith.current === 'mouse') return
          if (open) hide()
          else show()
        }}
      >
        {VARIETY_LABELS[variety.overall]}
      </button>
      {open && (
        <div
          id="variety-details"
          className="pointer-events-none absolute top-7 z-20 max-w-full rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs shadow-xl"
          style={{ left, width: CARD_PX }}
        >
          <dl className="space-y-1.5">
            <Meter name="Sound" level={variety.sound} />
            <Meter name="Rhythm" level={variety.rhythm} />
            <div className="flex gap-2">
              <dt className="w-14 text-neutral-500">Mood</dt>
              <dd className="text-neutral-200">{variety.mood}</dd>
            </div>
          </dl>
          <p className="mt-2 border-t border-neutral-800 pt-2 text-neutral-500">
            How different the tracks are from each other. Neither end is better: it’s your style.
          </p>
        </div>
      )}
    </>
  )
}
