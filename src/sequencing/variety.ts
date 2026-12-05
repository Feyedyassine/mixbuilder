import type { TrackFeatures } from '@/analysis/feature-schema'

// How different the tracks of a set are from each other: their sound, their grooves and
// their keys. A description, not a grade: some sets hypnotize, others surprise, and the
// builder doesn't act on it.

/** From very consistent (0) to very varied (4). */
export type VarietyLevel = 0 | 1 | 2 | 3 | 4

export const VARIETY_LABELS: Record<VarietyLevel, string> = {
  0: 'Very consistent',
  1: 'Consistent',
  2: 'Balanced',
  3: 'Varied',
  4: 'Very varied',
}

export interface Variety {
  overall: VarietyLevel
  sound: VarietyLevel
  rhythm: VarietyLevel
  /** E.g. "Mostly minor keys". */
  mood: string
}

/**
 * How far apart two house tracks typically are, so 1 means "as different as two random
 * ones". The median over all pairs of a 185-track house, afro and melodic collection.
 */
const TYPICAL = { tone: 0.313, rhythm: 1.212 }

/**
 * Where one word turns into the next. On that collection, sets from a single uniform
 * scene average 0.9, random picks 0.95 to 1.2, and a hand-picked eclectic set 1.2.
 */
const STEPS = [0.8, 0.95, 1.1, 1.25]

/** Fewer tracks say too little about a set. */
const MIN_TRACKS = 5

const distance = (a: number[], b: number[]) =>
  Math.sqrt(a.reduce((sum, v, i) => sum + (v - b[i]!) ** 2, 0))

/** The average distance between any two of them. */
function spread(prints: number[][]): number {
  let sum = 0
  for (let i = 0; i < prints.length; i++) {
    for (let j = i + 1; j < prints.length; j++) sum += distance(prints[i]!, prints[j]!)
  }
  return sum / ((prints.length * (prints.length - 1)) / 2)
}

const levelOf = (x: number) => STEPS.filter((step) => x >= step).length as VarietyLevel

function moodOf(tracks: TrackFeatures[]): string {
  const keys = tracks.map((t) => t.key.camelot).filter(Boolean)
  const minor = keys.filter((k) => k.endsWith('A')).length / Math.max(1, keys.length)
  if (keys.length === 0) return 'Keys unknown'
  if (minor >= 0.9) return 'Almost all minor keys'
  if (minor >= 0.65) return 'Mostly minor keys'
  if (minor > 0.35) return 'Minor and major keys'
  return minor > 0.1 ? 'Mostly major keys' : 'Almost all major keys'
}

/** Null until every track has its fingerprints, or for a handful of tracks. */
export function varietyOf(tracks: TrackFeatures[]): Variety | null {
  const characters = tracks.flatMap((t) => t.character ?? [])
  if (tracks.length < MIN_TRACKS || characters.length < tracks.length) return null
  const sound = spread(characters.map((c) => c.tone)) / TYPICAL.tone
  const rhythm = spread(characters.map((c) => c.rhythm)) / TYPICAL.rhythm
  return {
    overall: levelOf((sound + rhythm) / 2),
    sound: levelOf(sound),
    rhythm: levelOf(rhythm),
    mood: moodOf(tracks),
  }
}
