import { inKey } from '@/analysis/camelot'
import type { TrackFeatures } from '@/analysis/feature-schema'
import { curveAt, type CurvePoint } from '@/sequencing/arc'
import { playTimes } from '@/sequencing/sequencer'

// What the graphs show: a set's tracks over time, and which of them stand out.

/** A track on a graph. */
export interface SetDot {
  id: string
  /** The middle of the track as a share of the set, 0–1. */
  x: number
  /** From the calmest (0) to the most intense (1) of the DJ's tracks. */
  energy: number
  bpm: number
}

export function dotsOf(
  tracks: { id: string; features: TrackFeatures }[],
  energies: number[],
): SetDot[] {
  const times = playTimes(tracks.map((t) => t.features))
  const total = times.at(-1)?.end || 1
  return tracks.map(({ id, features }, i) => ({
    id,
    x: (times[i]!.start + times[i]!.end) / 2 / total,
    energy: energies[i]!,
    bpm: features.tempo.bpm,
  }))
}

/** How far from the curve a track stands out, as a share of the graph's height. */
const STRAY = 0.2

/** Which points are far from the curve. `height` is the range the graph shows. */
export function straysFrom(points: CurvePoint[], curve: CurvePoint[], height = 1): boolean[] {
  const at = curveAt(curve)
  return points.map((p) => Math.abs(p.y - at(p.x)) > STRAY * height)
}

/** Where a tempo change stops being an easy mix: what the set list calls a mismatch. */
const BIG_JUMP = 0.036

/**
 * Which tracks jump in tempo from the one before. Half and double time count as the same
 * tempo, and after a single odd track, coming back isn't another jump.
 */
export function tempoJumps(bpms: number[]): boolean[] {
  const jumps = (from: number, to: number) =>
    Math.min(...[to, to / 2, to * 2].map((b) => Math.max(b, from) / Math.min(b, from) - 1)) >
    BIG_JUMP
  const odd: boolean[] = []
  bpms.forEach((bpm, i) => {
    const jump = i > 0 && jumps(bpms[i - 1]!, bpm)
    const back = odd[i - 1] === true && i > 1 && !jumps(bpms[i - 2]!, bpm)
    odd.push(jump && !back)
  })
  return odd
}

/** The set a plan would give, summed up. */
export interface PlanPreview {
  minutes: number
  /** Share of mixes in key, 0–1. */
  inKey: number
  /** Biggest tempo change between two tracks, in BPM. */
  biggestJump: number
  dots: SetDot[]
}

export function previewOf(
  tracks: { id: string; features: TrackFeatures }[],
  energies: number[],
): PlanPreview {
  const mixes = tracks.slice(1).map((to, i) => [tracks[i]!.features, to.features] as const)
  const harmonic = mixes.filter(([from, to]) => inKey(from.key.camelot, to.key.camelot)).length
  return {
    minutes: playTimes(tracks.map((t) => t.features)).at(-1)?.end ?? 0,
    inKey: mixes.length > 0 ? harmonic / mixes.length : 0,
    biggestJump: Math.round(
      Math.max(0, ...mixes.map(([from, to]) => Math.abs(to.tempo.bpm - from.tempo.bpm))),
    ),
    dots: dotsOf(tracks, energies),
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
