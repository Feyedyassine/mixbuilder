import type { InstrumentationProfile, TrackFeatures } from './feature-schema'

// How intense a track feels on a dance floor, 0–10. Loudness alone can't tell: finished
// tracks are mastered to about the same level (on a real 78-track house collection, half
// sat between 7.9 and 8.6), and a low number can just mean a quiet file. So this weighs
// what a track sounds like at full power. It's derived from the stored
// analysis, so tracks analyzed before it existed get it too. Tempo is left out on
// purpose: sets shape it separately.

/** What counts as calm and as intense, from that same collection. */
const RANGES = {
  loudness: { low: 6, high: 9, weight: 0.25 },
  percussiveness: { low: 0.34, high: 0.5, weight: 0.35 },
  brightness: { low: 0.08, high: 0.25, weight: 0.2 },
  density: { low: 0.05, high: 0.3, weight: 0.1 },
  /** Only a missing low end reads as calm: past this, more bass isn't more energy. */
  bassWeight: { low: 0.35, high: 0.65, weight: 0.1 },
}

/** Averaging several traits bunches tracks around the middle; this spreads them again. */
const SPREAD = 1.8

type Trait = Exclude<keyof InstrumentationProfile, 'vocalPresence'>

/** A trait's average over the drops, or over the whole track if it has none. */
function atFullPower(f: TrackFeatures, trait: Trait): number {
  const drops = f.sections.filter((s) => s.label === 'drop')
  let sum = 0
  let total = 0
  for (const s of drops.length > 0 ? drops : f.sections) {
    const sec = Math.max(0, s.endSec - s.startSec)
    sum += s.profile[trait] * sec
    total += sec
  }
  return total > 0 ? sum / total : 0
}

/** 0–1, about straight between low and high; flattens out beyond without ever cutting off. */
const place = (value: number, low: number, high: number) =>
  1 / (1 + Math.exp((-4 * (value - (low + high) / 2)) / (high - low)))

/** Energy as shown to the DJ: a whole number from 1 to 10. */
export const energyLevel = (f: TrackFeatures) => Math.max(1, Math.round(trackEnergy(f)))

export function trackEnergy(f: TrackFeatures): number {
  let sum = 0
  for (const [name, { low, high, weight }] of Object.entries(RANGES)) {
    const value = name === 'loudness' ? f.energy.score : atFullPower(f, name as Trait)
    sum += weight * place(value, low, high)
  }
  const spread = 0.5 + (sum - 0.5) * SPREAD
  return Math.round(Math.min(1, Math.max(0, spread)) * 100) / 10
}
