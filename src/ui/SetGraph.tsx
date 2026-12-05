import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { curveAt, type CurvePoint } from '@/sequencing/arc'
import { pointsToLine } from './chart-utils'
import { TrackLine, TrackTip } from './graph-parts'
import { nearestDot, useSize, type TipTrack } from './graph-tools'
import { straysFrom, type SetDot } from './plan-preview'

// The set's energy over time against the curve it was built for. Pointing at it names the
// track; clicking goes to it. A finger slides along it first and taps again to go.

const PAD = 6

export default function SetGraph({
  dots: tracks,
  target,
  trackAt,
  onSelect,
}: {
  dots: SetDot[]
  target: CurvePoint[]
  trackAt: (id: string) => TipTrack
  onSelect: (id: string) => void
}) {
  const [box, { width, height }] = useSize<HTMLDivElement>({ width: 700, height: 64 })
  const [active, setActive] = useState<number | null>(null)
  /** The last press: whether it was a finger, and what was picked before it. */
  const press = useRef({ touch: false, before: null as number | null })

  const floor = height
  const toX = (x: number) => x * width
  const toY = (y: number) => PAD + (1 - y) * (height - 2 * PAD)
  const strays = straysFrom(
    tracks.map((t) => ({ x: t.x, y: t.energy })),
    target,
  )
  const dots = tracks.map((t, i) => ({ x: toX(t.x), y: toY(t.energy), odd: strays[i]! }))
  const curve = curveAt(target)
  const wanted = Array.from({ length: 61 }, (_, i): [number, number] => [
    toX(i / 60),
    toY(curve(i / 60)),
  ])
  const odd = strays.filter(Boolean).length
  const shown = active !== null && active < tracks.length ? active : null

  // After a tap the label stays, until the next tap somewhere else.
  useEffect(() => {
    if (active === null) return
    const away = (e: globalThis.PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setActive(null)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [active, box])

  const pointAt = (e: PointerEvent | MouseEvent) =>
    nearestDot(dots, e.clientX - e.currentTarget.getBoundingClientRect().left)

  return (
    <div>
      <div
        ref={box}
        role="img"
        aria-label={`Energy of the set over time, ${tracks.length} tracks${odd > 0 ? `, ${odd} far from your curve` : ''}`}
        className="relative h-16 w-full cursor-pointer touch-pan-y"
        onPointerDown={(e) => {
          press.current = { touch: e.pointerType === 'touch', before: shown }
          setActive(pointAt(e))
        }}
        onPointerMove={(e) => setActive(pointAt(e))}
        onPointerLeave={(e) => e.pointerType !== 'touch' && setActive(null)}
        onClick={(e) => {
          const i = pointAt(e)
          if (i === null || (press.current.touch && press.current.before !== i)) return
          onSelect(tracks[i]!.id)
        }}
      >
        <svg width={width} height={height} className="block" aria-hidden>
          <path
            d={pointsToLine(wanted)}
            fill="none"
            stroke="#818cf8"
            strokeOpacity={0.8}
            strokeWidth={1.5}
            strokeDasharray="6 5"
          />
          <TrackLine dots={dots} floor={floor} left={0} right={width} active={shown} />
        </svg>
        {shown !== null && (
          <TrackTip track={trackAt(tracks[shown]!.id)} dot={dots[shown]!} width={width} />
        )}
      </div>
      {odd > 0 && (
        <p className="mb-1 mt-1.5 flex items-center gap-1.5 text-[11px] text-neutral-400">
          <i className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-400" />
          {odd === 1 ? '1 track strays' : `${odd} tracks stray`} from your energy curve
        </p>
      )}
    </div>
  )
}
