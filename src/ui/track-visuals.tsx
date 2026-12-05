import type { SectionLabel, TrackFeatures } from '@/analysis/feature-schema'
import { trackEnergy } from '@/analysis/track-energy'
import { curveAt, type CurvePoint } from '@/sequencing/arc'
import { areaPath, linePath, pointsToArea, pointsToLine, scalePoints } from './chart-utils'
import { SECTION_COLORS, camelotColor, camelotColorMuted } from './colors'

// Shared visual atoms for the unified track canvas.

/** Energy waveform tinted by section — one visual for energy shape + arrangement. */
export function SectionWaveform({
  track,
  width = 220,
  height = 34,
}: {
  track: TrackFeatures
  width?: number
  height?: number
}) {
  const curve = track.energy.curve
  const n = curve.length
  if (n === 0) return <span className="shrink-0" style={{ width, height }} />

  const pts = scalePoints(curve, width, height)
  const hop = track.energy.hopSec || track.durationSec / n || 1

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="shrink-0"
      preserveAspectRatio="none"
    >
      {/* Faint full-curve baseline so any trimmed tail (reverb/silence) beyond the
          last section still shows, dimmed rather than as a blank gap. */}
      <path d={pointsToArea(pts, height)} fill="#3f3f46" fillOpacity={0.12} />
      <path
        d={pointsToLine(pts)}
        fill="none"
        stroke="#52525b"
        strokeWidth={1}
        strokeOpacity={0.4}
      />
      {track.sections.map((s, i) => {
        const start = Math.min(n - 1, Math.max(0, Math.floor(s.startSec / hop)))
        const end = Math.min(n - 1, Math.max(start, Math.ceil(s.endSec / hop)))
        const sub = pts.slice(start, end + 1)
        const color = SECTION_COLORS[s.label]
        return (
          <g key={i}>
            <path d={pointsToArea(sub, height)} fill={color} fillOpacity={0.28} />
            <path d={pointsToLine(sub)} fill="none" stroke={color} strokeWidth={1.5} />
          </g>
        )
      })}
    </svg>
  )
}

/** Whole-set energy line (actual, filled) over the curve it was built for (dashed). */
export function ArcChart({
  energies,
  target,
  className = 'h-14 w-full',
}: {
  energies: number[]
  target: CurvePoint[]
  className?: string
}) {
  const W = 800
  const H = 80
  const curve = curveAt(target)
  const wanted = Array.from({ length: 41 }, (_, i) => curve(i / 40))

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className} preserveAspectRatio="none">
      <path d={areaPath(energies, W, H)} fill="rgba(245,166,35,0.10)" />
      <path
        d={linePath(wanted, W, H)}
        fill="none"
        stroke="#818cf8"
        strokeOpacity={0.8}
        strokeWidth={1.5}
        strokeDasharray="6 5"
      />
      <path d={linePath(energies, W, H)} fill="none" stroke="#f5a623" strokeWidth={2} />
    </svg>
  )
}

const LEGEND: [SectionLabel, string][] = [
  ['intro', 'Intro'],
  ['build', 'Build'],
  ['drop', 'Drop'],
  ['breakdown', 'Breakdown'],
  ['outro', 'Outro'],
]

export function SectionLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-neutral-500">
      {LEGEND.map(([label, name]) => (
        <span key={label} className="flex items-center gap-1.5">
          <span
            className="inline-block h-1.5 w-3 rounded-full"
            style={{ backgroundColor: SECTION_COLORS[label] }}
          />
          {name}
        </span>
      ))}
    </div>
  )
}

export function KeyChip({ camelot, musicalKey }: { camelot: string; musicalKey?: string }) {
  return (
    <span
      className="inline-block min-w-9 shrink-0 rounded px-1.5 py-0.5 text-center font-mono text-[11px] font-medium tabular-nums"
      style={{
        backgroundColor: camelotColorMuted(camelot),
        color: camelot ? camelotColor(camelot) : '#9ca3af',
      }}
      title={musicalKey}
    >
      {camelot || '—'}
    </span>
  )
}

/** How intense a track is, 1–10, with a bar to compare tracks at a glance. */
export function EnergyValue({ features }: { features: TrackFeatures }) {
  const energy = trackEnergy(features)
  const shown = Math.max(1, Math.round(energy))
  return (
    <span
      className="inline-flex shrink-0 flex-col gap-0.5 font-mono text-xs tabular-nums text-neutral-300 sm:text-sm"
      title={`Energy ${energy.toFixed(1)} of 10, from drums, brightness, bass and loudness`}
    >
      <span className="leading-none">
        {shown}
        <span className="ml-0.5 text-[9px] text-neutral-500">energy</span>
      </span>
      <span className="h-0.5 w-full overflow-hidden rounded bg-neutral-800" aria-hidden>
        <span className="block h-full bg-signal-500" style={{ width: `${energy * 10}%` }} />
      </span>
    </span>
  )
}

export function TrackCover({ cover, camelot }: { cover?: string; camelot: string }) {
  if (cover) {
    return <img src={cover} alt="" className="h-9 w-9 shrink-0 rounded object-cover" />
  }
  return (
    <span
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded text-sm text-neutral-400"
      style={{ backgroundColor: camelotColorMuted(camelot) }}
      aria-hidden
    >
      ♪
    </span>
  )
}
