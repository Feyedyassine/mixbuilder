import type { TrackFeatures } from '@/analysis/feature-schema'
import { trackEnergy } from '@/analysis/track-energy'
import { curveAt } from './arc'
import { DEFAULT_PLAN, type SetPlan } from './plan'
import { introSection, outroSection, scoreTransition, type TransitionScore } from './scoring'
import { DEFAULT_WEIGHTS } from './weights'

// Picks and orders tracks for a plan: smooth mixes that follow the DJ's energy and BPM
// curves, in key if they ask for it, for as long as they want to play. Deterministic: the
// same tracks and plan always give the same set, so what the curve editor shows is
// exactly what Rebuild does.

export interface AnalyzedTrack {
  id: string
  features: TrackFeatures
}

export interface MixPoint {
  fromStartSec: number
  fromEndSec: number
  toStartSec: number
  toEndSec: number
}

export interface TransitionInfo {
  fromId: string
  toId: string
  score: TransitionScore
  mixPoint: MixPoint
  warnings: string[]
}

export interface SequencedSet {
  order: AnalyzedTrack[]
  transitions: TransitionInfo[]
  /** Mean transition score across the set, 0–1 (user-facing). */
  totalScore: number
  /** Each track's energy, calmest (0) to most intense (1), in set order. */
  energies: number[]
}

// ── what a good set is ────────────────────────────────────────────────────────
// Each track earns points for its mix into the next one (0–1) and loses them for straying
// from the curves, for repeating itself and for missing the length.

/** Lost for a track at the opposite end of the curve. */
const CURVE_WEIGHT = 1.5
const MONOTONY_WEIGHT = 0.5
/** Lost per minute over or under the requested length, beyond the first. */
const LENGTH_WEIGHT = 0.35
/** With "Match keys" on, how much more harmony counts than in the flow score. */
const KEY_EMPHASIS = 4
/** BPM distances are judged against the range of the tracks, within these limits. */
const BPM_SPAN = { min: 6, max: 24 }

// ── seeded RNG (mulberry32) — deterministic given a seed ──────────────────────
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Energy gap (of 10) below which tracks count as alike, so noise isn't blown up. */
const MIN_ENERGY_SPAN = 3

/**
 * Where each track sits between the calmest (0) and the most intense (1) of these
 * tracks. Curves are drawn on this scale: what's "high" depends on the music at hand. The
 * ends are the 5th and 95th percentiles, so one odd track doesn't squash the rest.
 */
export function relativeEnergy(tracks: TrackFeatures[]): number[] {
  if (tracks.length === 0) return []
  const values = tracks.map(trackEnergy)
  const sorted = [...values].sort((a, b) => a - b)
  const quantile = (q: number) => {
    const at = q * (sorted.length - 1)
    const below = sorted[Math.floor(at)]!
    return below + (sorted[Math.ceil(at)]! - below) * (at % 1)
  }
  const [low, high] = [quantile(0.05), quantile(0.95)]
  const span = Math.max(high - low, MIN_ENERGY_SPAN)
  return values.map((v) => Math.min(1, Math.max(0, 0.5 + (v - (low + high) / 2) / span)))
}

/** Seconds the next track plays over this one: its outro, up to a minute. */
const overlapSec = (f: TrackFeatures) => {
  const outro = outroSection(f)
  return Math.min(60, Math.max(0, f.durationSec - outro.startSec))
}

/** When each track of a set starts and ends, in minutes, mixed into one another. */
export function playTimes(tracks: TrackFeatures[]): { start: number; end: number }[] {
  let start = 0
  return tracks.map((f) => {
    const times = { start: start / 60, end: (start + f.durationSec) / 60 }
    start += f.durationSec - overlapSec(f)
    return times
  })
}

/** How long a set plays. */
export const setMinutes = (tracks: TrackFeatures[]) => playTimes(tracks).at(-1)?.end ?? 0

// Scoring a pair is the slow part and the same pairs come up on every rebuild, so they're
// kept as long as the tracks' analysis is (a corrected key or BPM is a new analysis).
interface Pair {
  key: number | null
  rest: number
  restWeight: number
}
const pairs = new WeakMap<TrackFeatures, WeakMap<TrackFeatures, Pair>>()

function pairOf(from: TrackFeatures, to: TrackFeatures): Pair {
  let known = pairs.get(from)
  if (!known) pairs.set(from, (known = new WeakMap()))
  let pair = known.get(to)
  if (!pair) {
    pair = { key: null, rest: 0, restWeight: 0 }
    for (const term of scoreTransition(from, to).terms) {
      if (!term.available) continue
      if (term.term === 'key') pair.key = term.score
      else {
        pair.rest += term.score * term.weight
        pair.restWeight += term.weight
      }
    }
    known.set(to, pair)
  }
  return pair
}

/** Tracks to choose from, ready to be arranged for one plan after another. */
export interface Pool {
  ids: string[]
  minutes: number[]
  energy: number[]
  bpm: number[]
  bpmSpan: number
  /** How well track `i` mixes into track `j`, at `i * n + j`. */
  mixes: (matchKeys: boolean) => Float64Array
  /** Whether `b` directly after `a` sounds like more of the same, 0 (no) and up. */
  sameness: (a: number, b: number) => number
  sameKey: (a: number, b: number) => boolean
}

export function preparePool(
  tracks: AnalyzedTrack[],
  /** Energy per track on a wider scale than these tracks, e.g. the whole library's. */
  energies?: ReadonlyMap<string, number>,
): Pool {
  const n = tracks.length
  const features = tracks.map((t) => t.features)
  const relative = energies ? [] : relativeEnergy(features)
  const bpm = features.map((f) => f.tempo.bpm)
  const range = n > 0 ? Math.max(...bpm) - Math.min(...bpm) : 0
  const textures = features.map((f) => {
    const [a, b] = [outroSection(f).profile, introSection(f).profile]
    return (['brightness', 'density', 'percussiveness'] as const).map((k) => (a[k] + b[k]) / 2)
  })
  const matrices = new Map<boolean, Float64Array>()
  return {
    ids: tracks.map((t) => t.id),
    minutes: features.map((f) => (f.durationSec - overlapSec(f)) / 60),
    energy: tracks.map((t, i) => energies?.get(t.id) ?? relative[i] ?? 0.5),
    bpm,
    bpmSpan: Math.min(BPM_SPAN.max, Math.max(BPM_SPAN.min, range)),
    mixes: (matchKeys) => {
      let m = matrices.get(matchKeys)
      if (!m) {
        m = new Float64Array(n * n)
        const keyWeight = matchKeys ? DEFAULT_WEIGHTS.key * KEY_EMPHASIS : 0
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < n; j++) {
            if (i === j) continue
            const { key, rest, restWeight } = pairOf(features[i]!, features[j]!)
            const w = key === null ? 0 : keyWeight
            const total = restWeight + w
            m[i * n + j] = total > 0 ? (rest + (key ?? 0) * w) / total : 0
          }
        }
        matrices.set(matchKeys, m)
      }
      return m
    },
    sameness: (a, b) => {
      const distance = textures[a]!.reduce((sum, v, k) => sum + Math.abs(v - textures[b]![k]!), 0)
      return Math.max(0, 0.15 - distance)
    },
    sameKey: (a, b) => {
      const key = features[a]!.key.camelot
      return key !== '' && key === features[b]!.key.camelot
    },
  }
}

/** Points for a track at position `p` of `count`, given its neighbours in `order`. */
function scorer(pool: Pool, plan: SetPlan, count: number) {
  const n = pool.ids.length
  const mixes = pool.mixes(plan.matchKeys)
  const at = (curve: (x: number) => number) =>
    Array.from({ length: count }, (_, i) => curve(count > 1 ? i / (count - 1) : 0.5))
  const energy = at(curveAt(plan.energy))
  const bpm = plan.bpm && at(curveAt(plan.bpm))
  return (order: ArrayLike<number>, p: number): number => {
    const t = order[p]!
    let points = -CURVE_WEIGHT * Math.abs(pool.energy[t]! - energy[p]!)
    if (bpm) {
      points -= CURVE_WEIGHT * Math.min(1, Math.abs(pool.bpm[t]! - bpm[p]!) / pool.bpmSpan)
    }
    if (p < count - 1) points += mixes[t * n + order[p + 1]!]!
    if (p > 0) {
      const before = order[p - 1]!
      points -= MONOTONY_WEIGHT * pool.sameness(before, t)
      // Two in the same key is a good mix; a third in a row is a rut.
      if (p > 1 && pool.sameKey(before, t) && pool.sameKey(order[p - 2]!, before)) {
        points -= MONOTONY_WEIGHT
      }
    }
    return points
  }
}

/** How many of the pool's tracks fit the plan's length (always at least two). */
export function trackCount(pool: Pool, plan: SetPlan): number {
  const n = pool.ids.length
  if (plan.minutes === null || n <= 2) return n
  const average = pool.minutes.reduce((a, b) => a + b, 0) / n
  return Math.min(n, Math.max(2, Math.round(plan.minutes / average)))
}

export interface ArrangeOptions {
  plan?: SetPlan
  /** Number of tracks; by default what fits the plan's length. */
  count?: number
  /** Hold tracks at exact positions (id → 0-based slot); the rest is chosen around them. */
  slots?: ReadonlyMap<string, number>
  seed?: number
  iterations?: number
}

/** Choose and order tracks for a plan. Returns their ids in playing order. */
export function arrange(pool: Pool, options: ArrangeOptions = {}): string[] {
  const { plan = DEFAULT_PLAN, count = trackCount(pool, plan), slots, seed = 1 } = options
  const n = pool.ids.length
  if (n < 2) return [...pool.ids]
  const iterations = options.iterations ?? Math.min(40000, Math.max(6000, n * 500))

  // The first `count` entries are the set, the rest waits outside.
  const order = startingOrder(pool, plan, count)
  const held = new Set<number>()
  for (const [id, slot] of slots ?? []) {
    const from = order.indexOf(pool.ids.indexOf(id))
    if (from === -1 || slot < 0 || slot >= count || held.has(slot) || held.has(from)) continue
    ;[order[from], order[slot]] = [order[slot]!, order[from]!]
    held.add(slot)
  }
  const free: number[] = []
  for (let p = 0; p < n; p++) if (!held.has(p)) free.push(p)
  const inSet = free.filter((p) => p < count).length
  if (inSet === 0 || free.length < 2) return order.slice(0, count).map((i) => pool.ids[i]!)

  const points = scorer(pool, plan, count)
  const missed = (minutes: number) =>
    plan.minutes === null || count === n
      ? 0
      : LENGTH_WEIGHT * Math.max(0, Math.abs(minutes - plan.minutes) - 1)
  let minutes = 0
  for (let p = 0; p < count; p++) minutes += pool.minutes[order[p]!]!

  // A swap only changes the points of the tracks around the two positions.
  const around = (a: number, b: number) => {
    let sum = 0
    for (let p = Math.max(0, a - 1); p <= a + 2 && p < count; p++) sum += points(order, p)
    for (let p = Math.max(0, b - 1); p <= b + 2 && p < count; p++) {
      if (p < a - 1 || p > a + 2) sum += points(order, p)
    }
    return sum
  }

  const random = mulberry32(seed)
  let score = 0
  let best = 0
  let bestOrder = order.slice()
  let temperature = 0.6
  const cooling = Math.pow(0.005 / temperature, 1 / Math.max(1, iterations))
  for (let k = 0; k < iterations; k++, temperature *= cooling) {
    const a = free[Math.floor(random() * inSet)]!
    const b = free[Math.floor(random() * free.length)]!
    if (a === b) continue
    const swap = () => {
      const t = order[a]!
      order[a] = order[b]!
      order[b] = t
    }
    const before = around(a, b) - missed(minutes)
    const change = b < count ? 0 : pool.minutes[order[b]!]! - pool.minutes[order[a]!]!
    swap()
    const gain = around(a, b) - missed(minutes + change) - before
    if (gain < 0 && random() >= Math.exp(gain / temperature)) {
      swap()
      continue
    }
    minutes += change
    score += gain
    if (score > best + 1e-9) {
      best = score
      bestOrder = order.slice()
    }
  }
  return bestOrder.slice(0, count).map((i) => pool.ids[i]!)
}

/** Follows the energy curve and nothing else: a start the search improves from. */
function startingOrder(pool: Pool, plan: SetPlan, count: number): number[] {
  const curve = curveAt(plan.energy)
  const left = new Set(pool.ids.keys())
  const order: number[] = []
  for (let p = 0; p < count; p++) {
    const want = curve(count > 1 ? p / (count - 1) : 0.5)
    let next = -1
    for (const i of left) {
      if (next === -1 || Math.abs(pool.energy[i]! - want) < Math.abs(pool.energy[next]! - want)) {
        next = i
      }
    }
    left.delete(next)
    order.push(next)
  }
  return [...order, ...left]
}

/** Points of a whole order under a plan, for comparing orders of the same length. */
export function planScore(pool: Pool, ids: string[], plan: SetPlan = DEFAULT_PLAN): number {
  const order = ids.map((id) => pool.ids.indexOf(id))
  const points = scorer(pool, plan, order.length)
  return order.reduce((sum, _, p) => sum + points(order, p), 0)
}

function warningsFor(score: TransitionScore): string[] {
  const messages: Partial<Record<string, string>> = {
    key: 'Key clash',
    bpm: 'Tempo mismatch',
    energy: 'Energy jump',
    vocal: 'Vocal clash',
    bass: 'Bass conflict',
  }
  const out: string[] = []
  for (const t of score.terms) {
    if (t.available && t.score < 0.4 && messages[t.term]) out.push(messages[t.term]!)
  }
  return out
}

/**
 * Everything to show about tracks in a given order: the mixes between them, how well they
 * flow and each track's energy.
 */
export function sequenceInOrder(
  order: AnalyzedTrack[],
  energies?: ReadonlyMap<string, number>,
): SequencedSet {
  const relative = energies ? [] : relativeEnergy(order.map((t) => t.features))
  const transitions = order.slice(1).map((to, i): TransitionInfo => {
    const from = order[i]!
    const score = scoreTransition(from.features, to.features)
    const outro = outroSection(from.features)
    const intro = introSection(to.features)
    return {
      fromId: from.id,
      toId: to.id,
      score,
      mixPoint: {
        fromStartSec: outro.startSec,
        fromEndSec: outro.endSec,
        toStartSec: intro.startSec,
        toEndSec: intro.endSec,
      },
      warnings: warningsFor(score),
    }
  })
  return {
    order,
    transitions,
    totalScore:
      transitions.length > 0
        ? transitions.reduce((sum, t) => sum + t.score.total, 0) / transitions.length
        : 0,
    energies: order.map((t, i) => energies?.get(t.id) ?? relative[i] ?? 0.5),
  }
}

/**
 * Place tracks where they fit best in an existing order, which otherwise stays as it
 * is. Returns the new order of ids. Never splits two neighbouring pinned tracks (a mix
 * the DJ chose to keep) or displaces a pinned first/last track.
 */
export function insertWhereBest(
  order: AnalyzedTrack[],
  extras: AnalyzedTrack[],
  options: {
    plan?: SetPlan
    pinned?: ReadonlySet<string>
    energies?: ReadonlyMap<string, number>
  } = {},
): string[] {
  const { plan = DEFAULT_PLAN, pinned } = options
  const pool = preparePool([...order, ...extras], options.energies)
  const isPinned = (i: number | undefined) => i !== undefined && !!pinned?.has(pool.ids[i]!)

  let current = order.map((_, i) => i)
  extras.forEach((_, k) => {
    const extra = order.length + k
    const points = scorer(pool, plan, current.length + 1)
    let best = [...current, extra]
    let bestScore = -Infinity
    for (let at = 0; at <= current.length; at++) {
      const leftHeld = at === 0 || isPinned(current[at - 1])
      const rightHeld = at === current.length || isPinned(current[at])
      if (current.length > 0 && leftHeld && rightHeld) continue
      const candidate = current.toSpliced(at, 0, extra)
      const score = candidate.reduce((sum, _, p) => sum + points(candidate, p), 0)
      if (score > bestScore) {
        bestScore = score
        best = candidate
      }
    }
    current = best
  })
  return current.map((i) => pool.ids[i]!)
}
