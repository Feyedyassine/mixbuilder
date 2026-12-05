import { inKey } from '@/analysis/camelot'
import type { TrackFeatures } from '@/analysis/feature-schema'
import type { CurvePoint } from '@/sequencing/arc'
import { setMinutes } from '@/sequencing/sequencer'

// What the curve editor shows about the set a plan would give.

export interface PlanPreview {
  count: number
  minutes: number
  /** Share of mixes in key, 0–1. */
  inKey: number
  /** Biggest tempo change between two tracks, in BPM. */
  biggestJump: number
  /** Each track at the moment it plays (x) with its energy and its BPM. */
  energy: CurvePoint[]
  bpm: CurvePoint[]
}

export function previewOf(tracks: TrackFeatures[], energies: number[]): PlanPreview {
  const minutes = setMinutes(tracks)
  let start = 0
  const middles = tracks.map((f, i) => {
    const x = (start + f.durationSec / 120) / minutes
    start = setMinutes(tracks.slice(0, i + 2)) - (tracks[i + 1]?.durationSec ?? 0) / 60
    return Math.min(1, x)
  })
  const mixes = tracks.slice(1).map((to, i) => ({ from: tracks[i]!, to }))
  const harmonic = mixes.filter((m) => inKey(m.from.key.camelot, m.to.key.camelot)).length
  return {
    count: tracks.length,
    minutes,
    inKey: mixes.length > 0 ? harmonic / mixes.length : 0,
    biggestJump: Math.round(
      Math.max(0, ...mixes.map((m) => Math.abs(m.to.tempo.bpm - m.from.tempo.bpm))),
    ),
    energy: middles.map((x, i) => ({ x, y: energies[i]! })),
    bpm: middles.map((x, i) => ({ x, y: tracks[i]!.tempo.bpm })),
  }
}

/** A smooth five-point line through the tracks, to start drawing from. */
export function trendOf(points: CurvePoint[]): CurvePoint[] {
  return [0, 0.25, 0.5, 0.75, 1].map((x) => {
    let sum = 0
    let weight = 0
    for (const p of points) {
      const near = Math.exp(-(((p.x - x) / 0.14) ** 2)) + 1e-9
      sum += near * p.y
      weight += near
    }
    return { x, y: sum / weight }
  })
}

export interface BpmRange {
  low: number
  high: number
}

/** The editor's BPM axis: most of the tracks, and all of a curve already drawn. */
export function bpmRangeOf(bpms: number[], curve: CurvePoint[] | null): BpmRange {
  const sorted = [...bpms].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.round(q * (sorted.length - 1))] ?? 125
  const drawn = (curve ?? []).map((p) => p.y)
  let low = Math.floor(Math.min(at(0.05) - 1, ...drawn))
  let high = Math.ceil(Math.max(at(0.95) + 1, ...drawn))
  // Room to draw in, even when every track has the same tempo.
  while (high - low < 8) {
    low -= 1
    high += 1
  }
  return { low, high }
}
