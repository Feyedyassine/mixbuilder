import { energyLevel } from '@/analysis/track-energy'
import { pointsToArea, pointsToLine } from './chart-utils'
import type { GraphDot, TipTrack } from './graph-tools'

// Parts of the two graphs that show a set's tracks over time (SetGraph, CurveEditor).

/** The tracks as a line of dots. Odd ones are red; the one pointed at gets a guide line. */
export function TrackLine({
  dots,
  floor,
  left,
  right,
  active,
}: {
  dots: GraphDot[]
  /** Bottom of the graph. */
  floor: number
  /** Extend the line to these edges. */
  left?: number
  right?: number
  active: number | null
}) {
  if (dots.length === 0) return null
  const line = dots.map((d): [number, number] => [d.x, d.y])
  if (left !== undefined) line.unshift([left, dots[0]!.y])
  if (right !== undefined) line.push([right, dots.at(-1)!.y])
  const held = active === null ? undefined : dots[active]
  const size = dots.length > 40 ? 1.8 : 2.6
  return (
    <>
      <path d={pointsToArea(line, floor)} fill="rgba(245,166,35,0.09)" />
      <path
        d={pointsToLine(line)}
        fill="none"
        stroke="#f5a623"
        strokeOpacity={0.6}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      {held && (
        <line x1={held.x} x2={held.x} y1={0} y2={floor} stroke="#a3a3a3" strokeOpacity={0.35} />
      )}
      {dots.map((d, i) => (
        <circle
          key={i}
          cx={d.x}
          cy={d.y}
          r={i === active ? 5 : d.odd ? size + 1.2 : size}
          fill={d.odd ? '#f87171' : '#f5a623'}
          stroke={i === active ? '#fff' : 'none'}
          strokeWidth={1.5}
        />
      ))}
    </>
  )
}

/** The label of the track pointed at. Sits above its dot, and never leaves the graph sideways. */
export function TrackTip({
  track,
  dot,
  width,
  below = false,
}: {
  track: TipTrack
  dot: GraphDot
  /** Of the graph. */
  width: number
  below?: boolean
}) {
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-10 w-max max-w-60 rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-xs shadow-xl"
      style={{
        left: dot.x,
        top: dot.y,
        transform: `translate(${(-100 * dot.x) / width}%, ${below ? '14px' : 'calc(-100% - 12px)'})`,
      }}
    >
      <p className="truncate text-neutral-100">
        <span className="mr-1 font-mono text-neutral-500">{track.position}.</span>
        {track.title}
      </p>
      <p className="whitespace-nowrap text-neutral-400">
        Energy {energyLevel(track.features)} · {Math.round(track.features.tempo.bpm)} BPM
        {track.features.key.camelot && ` · ${track.features.key.camelot}`}
      </p>
      {track.note && <p className="text-neutral-500">{track.note}</p>}
    </div>
  )
}
