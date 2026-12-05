// Where a track's intro ends and its outro begins, in whole phrases.
//
// Loudness can't tell: a club track's outro is as loud as its last drop, with the kick and
// bass carrying on. What changes is the arrangement: the melody, pads and vocals leave,
// so the mids fall while the beat goes on. Producers build intros and outros in phrases
// of 8 bars, so the boundary is looked for every 8 bars, counted from where the music
// starts (intro) or stops (outro).
//
// On 195 house, afro and melodic tracks this found a thinner outro in 76 and a fuller
// arrangement after the intro in 54, mostly 32 bars long. Where nothing changes, the
// loudness-based ends are kept but held to 32 bars, so an outro can't swallow the last drop.

import type { SectionSpan } from './structure'

const PHRASE = 8
/** Longest intro or outro considered, in bars, and the most of a track either may take. */
const LONGEST = 64
const MOST_OF_TRACK = 0.3
/** Longest intro or outro kept when the arrangement doesn't change. */
const FALLBACK = 32
/** Below this, a sample counts as silence before the music starts. */
const SILENCE = 0.02

/** Second-order Butterworth filter, as plain numbers: [b0, b1, b2, a1, a2]. */
function design(type: 'low' | 'high', hz: number, sampleRate: number) {
  const w = (2 * Math.PI * hz) / sampleRate
  const cos = Math.cos(w)
  const alpha = Math.sin(w) / Math.SQRT2
  const g = type === 'low' ? 1 - cos : 1 + cos
  return [g / 2, type === 'low' ? g : -g, g / 2, -2 * cos, 1 - alpha].map((v) => v / (1 + alpha))
}

/** One band's level in dB, bar by bar, filtered sample by sample (nothing track-long kept). */
function bandLevels(
  mono: Float32Array,
  sampleRate: number,
  [lowHz, highHz]: [number, number],
  first: number,
  barSamples: number,
  count: number,
): number[] {
  const [b0, b1, b2, a1, a2] = design('high', lowHz, sampleRate) as number[] as [
    number,
    number,
    number,
    number,
    number,
  ]
  const [c0, c1, c2, d1, d2] = design('low', highHz, sampleRate) as number[] as [
    number,
    number,
    number,
    number,
    number,
  ]
  let [y1, y2, z1, z2] = [0, 0, 0, 0]
  const step = (x: number) => {
    const y = b0 * x + y1
    y1 = b1 * x - a1 * y + y2
    y2 = b2 * x - a2 * y
    const z = c0 * y + z1
    z1 = c1 * y - d1 * z + z2
    z2 = c2 * y - d2 * z
    return z
  }
  // Let the filters settle on the half second before.
  for (let i = Math.max(0, first - Math.round(sampleRate / 2)); i < first; i++) step(mono[i]!)
  const levels: number[] = []
  for (let bar = 0; bar < count; bar++) {
    const start = first + Math.round(bar * barSamples)
    const end = Math.min(mono.length, first + Math.round((bar + 1) * barSamples))
    if (end <= start) break
    let energy = 0
    for (let i = start; i < end; i++) {
      const z = step(mono[i]!)
      energy += z * z
    }
    levels.push(10 * Math.log10(energy / (end - start) + 1e-12))
  }
  return levels
}

/**
 * How full the arrangement is, bar by bar from `fromSec`, for `count` bars: the low mids
 * (150–600 Hz) and mids (600 Hz–3 kHz) in dB, averaged. Melody, chords, pads and voices
 * live there; the kick and bass mostly below, so they barely move it.
 */
export function barLevels(
  mono: Float32Array,
  sampleRate: number,
  barSec: number,
  fromSec: number,
  count: number,
): number[] {
  const first = Math.max(0, Math.floor(fromSec * sampleRate))
  const bar = barSec * sampleRate
  const lowMids = bandLevels(mono, sampleRate, [150, 600], first, bar, count)
  const mids = bandLevels(mono, sampleRate, [600, 3000], first, bar, count)
  return lowMids.map((v, i) => (v + mids[i]!) / 2)
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length === 0
    ? 0
    : (s[Math.floor((s.length - 1) / 2)]! + s[Math.ceil((s.length - 1) / 2)]!) / 2
}

/** How much quieter the mids must get, in dB, for a thinner outro. */
const SHARP_DROP = 4
/** A gradual outro ends at least this much quieter than where it starts. */
const GRADUAL_DROP = 6

/**
 * Length of the outro in bars, given the mids bar by bar up to where the music ends; null
 * when the arrangement doesn't thin out. Judged phrase by phrase (a single bar is too
 * twitchy): either the mids fall at once and stay down, or they step down phrase after
 * phrase without coming back. The longest stretch that qualifies wins.
 */
export function outroBars(levels: number[], longest = LONGEST): number | null {
  const n = levels.length
  let found: number | null = null
  for (let k = PHRASE; k <= Math.min(longest, n - PHRASE); k += PHRASE) {
    const full = median(levels.slice(n - k - PHRASE, n - k))
    const phrases: number[] = []
    for (let p = n - k; p < n; p += PHRASE) phrases.push(median(levels.slice(p, p + PHRASE)))
    const [first, last] = [phrases[0]!, phrases.at(-1)!]
    const loudest = Math.max(...phrases)
    const stepsDown = phrases.every((v, i) => i === 0 || v <= phrases[i - 1]! + 1)
    const sharp = full - first >= SHARP_DROP && loudest <= full - SHARP_DROP / 2
    const gradual = full - first >= 1.5 && stepsDown && full - last >= GRADUAL_DROP
    if (sharp || gradual) found = k
  }
  return found
}

/** Length of the intro in bars, given the mids bar by bar from where the music starts. */
export function introBars(levels: number[], longest = LONGEST): number | null {
  // An intro is an outro played backwards: the arrangement fills in phrase by phrase.
  return outroBars([...levels].reverse(), longest)
}

/**
 * Move the intro's end and the outro's start to where the arrangement changes, in whole
 * phrases. The sections in between keep their labels; ones squeezed out go.
 */
export function phraseEnds(
  spans: SectionSpan[],
  mono: Float32Array,
  sampleRate: number,
  bpm: number,
): SectionSpan[] {
  if (spans.length < 2 || !(bpm > 0)) return spans
  // Counted in four-beat bars at a club tempo, whatever octave the tempo was found in.
  let tempo = bpm
  while (tempo < 90) tempo *= 2
  while (tempo > 180) tempo /= 2
  const bar = (4 * 60) / tempo

  let first = 0
  while (first < mono.length && Math.abs(mono[first]!) < SILENCE) first++
  const start = first / sampleRate
  const end = spans.at(-1)!.endSec
  const room = Math.floor((end - start) / bar)
  const longest = Math.min(
    LONGEST,
    Math.floor((MOST_OF_TRACK * room) / PHRASE) * PHRASE,
    Math.max(0, room - 2 * PHRASE),
  )
  if (longest < PHRASE) return spans
  const span = Math.min(room, longest + PHRASE)

  const outro = outroBars(barLevels(mono, sampleRate, bar, end - span * bar, span), longest)
  const intro = introBars(barLevels(mono, sampleRate, bar, start, span), longest)
  const outroStart = outro
    ? end - outro * bar
    : Math.max(spans.at(-1)!.startSec, end - FALLBACK * bar)
  const introEnd = intro ? start + intro * bar : Math.min(spans[0]!.endSec, start + FALLBACK * bar)
  if (outroStart - introEnd < PHRASE * bar) return spans

  // What the old intro and outro held beyond the new ones: the arrangement filling in
  // after a shorter intro, and the last drop the old outro had swallowed.
  const [oldIntro, oldOutro] = [spans[0]!, spans.at(-1)!]
  const middle = [
    ...(introEnd < oldIntro.endSec
      ? [{ label: 'build' as const, startSec: introEnd, endSec: oldIntro.endSec }]
      : []),
    ...spans.slice(1, -1),
    ...(outroStart > oldOutro.startSec
      ? [{ label: 'drop' as const, startSec: oldOutro.startSec, endSec: outroStart }]
      : []),
  ]
    .map((s) => ({
      ...s,
      startSec: Math.max(s.startSec, introEnd),
      endSec: Math.min(s.endSec, outroStart),
    }))
    .filter((s) => s.endSec - s.startSec >= 2 * bar)
  if (middle.length === 0) {
    middle.push({ label: 'drop', startSec: introEnd, endSec: outroStart })
  }
  middle[0]!.startSec = introEnd
  middle.at(-1)!.endSec = outroStart
  return [
    { label: 'intro', startSec: spans[0]!.startSec, endSec: introEnd },
    ...middle,
    { label: 'outro', startSec: outroStart, endSec: end },
  ]
}
