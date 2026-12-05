import type { TrackCharacter } from './feature-schema'

// What a track is like beyond tempo, key and energy, as two fingerprints made to be
// compared with other tracks' (see sequencing/variety.ts):
//
//   tone   — the balance of its sound from low to high and how much that moves about,
//            whatever the volume. A rough stand-in for instruments and production.
//   rhythm — how the kick, the middle and the hats repeat after 1, 2, 3… sixteenths.
//            A straight four-to-the-floor, a shuffle and a broken beat differ, while
//            tempo and where the bar starts don't matter.
//
// Pure DSP. Checked on 182 house, afro and melodic tracks: from one half of a track it
// finds the other half first in 4 cases out of 5, and different encodings or mixes of the
// same song are always among the closest pairs.

/** Share of the track skipped at each end: fades and bare intro beats. */
const EDGE = 0.04

// ── tone ─────────────────────────────────────────────────────────────────────

const FRAME = 4096
/** Every other frame is plenty for an average over minutes. */
const FRAME_STEP = 2 * FRAME
const BANDS = 24
const COEFFICIENTS = 12
const LOWEST_HZ = 50
const HIGHEST_HZ = 14000
/** Only the full-power parts count: frames at least this loud next to the loudest. */
const LOUD = 0.6

/** Power spectrum of a real frame (in place radix-2 FFT, tables shared between frames). */
function powerSpectrum(size: number) {
  const bits = Math.log2(size)
  const cos = new Float64Array(size / 2)
  const sin = new Float64Array(size / 2)
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / size)
    sin[i] = Math.sin((2 * Math.PI * i) / size)
  }
  const reversed = new Uint32Array(size)
  for (let i = 0; i < size; i++) {
    let r = 0
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b)
    reversed[i] = r
  }
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  const power = new Float64Array(size / 2 + 1)
  return (frame: Float64Array): Float64Array => {
    for (let i = 0; i < size; i++) {
      re[i] = frame[reversed[i]!]!
      im[i] = 0
    }
    for (let half = 1; half < size; half *= 2) {
      const step = size / (2 * half)
      for (let start = 0; start < size; start += 2 * half) {
        for (let k = 0; k < half; k++) {
          const a = start + k
          const b = a + half
          const c = cos[k * step]!
          const s = sin[k * step]!
          const tr = re[b]! * c + im[b]! * s
          const ti = im[b]! * c - re[b]! * s
          re[b] = re[a]! - tr
          im[b] = im[a]! - ti
          re[a] = re[a]! + tr
          im[a] = im[a]! + ti
        }
      }
    }
    for (let i = 0; i <= size / 2; i++) power[i] = re[i]! * re[i]! + im[i]! * im[i]!
    return power
  }
}

/** First and last FFT bin of each band, evenly spaced to the ear. */
function bandBins(sampleRate: number): [number, number][] {
  const hz = sampleRate / FRAME
  const edge = (i: number) => LOWEST_HZ * Math.pow(HIGHEST_HZ / LOWEST_HZ, i / BANDS)
  return Array.from({ length: BANDS }, (_, i) => {
    const from = Math.ceil(edge(i) / hz)
    const to = Math.min(FRAME / 2, Math.ceil(edge(i + 1) / hz) - 1)
    const middle = Math.round((edge(i) + edge(i + 1)) / 2 / hz)
    return to >= from ? [from, to] : [middle, middle]
  })
}

function toneOf(signal: Float32Array, sampleRate: number): number[] {
  const count = Math.floor((signal.length - FRAME) / FRAME_STEP) + 1
  const spectrum = powerSpectrum(FRAME)
  const bins = bandBins(sampleRate)
  const hann = Float64Array.from(
    { length: FRAME },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1)),
  )
  const frame = new Float64Array(FRAME)
  const levels: number[] = []
  const shapes: number[][] = []
  for (let f = 0; f < count; f++) {
    let energy = 0
    for (let i = 0; i < FRAME; i++) {
      const v = signal[f * FRAME_STEP + i]! * hann[i]!
      frame[i] = v
      energy += v * v
    }
    levels.push(Math.sqrt(energy / FRAME))
    const power = spectrum(frame)
    const bands = bins.map(([from, to]) => {
      let sum = 0
      for (let b = from; b <= to; b++) sum += power[b]!
      return Math.log10(1e-9 + sum / (to - from + 1))
    })
    const level = bands.reduce((a, b) => a + b, 0) / BANDS
    // Smooth descriptions of the band levels (a cosine transform), overall level removed.
    shapes.push(
      Array.from({ length: COEFFICIENTS }, (_, c) =>
        bands.reduce(
          (sum, v, b) => sum + (v - level) * Math.cos((Math.PI * (c + 1) * (b + 0.5)) / BANDS),
          0,
        ),
      ).map((v) => v / BANDS),
    )
  }
  const sorted = [...levels].sort((a, b) => a - b)
  const loud = LOUD * (sorted[Math.floor(0.9 * (sorted.length - 1))] ?? 0)
  const kept = shapes.filter((_, i) => levels[i]! > loud)
  const averages = Array.from(
    { length: COEFFICIENTS },
    (_, c) => kept.reduce((sum, s) => sum + s[c]!, 0) / Math.max(1, kept.length),
  )
  const movement = averages.map((mean, c) =>
    Math.sqrt(kept.reduce((sum, s) => sum + (s[c]! - mean) ** 2, 0) / Math.max(1, kept.length)),
  )
  return [...averages, ...movement]
}

// ── rhythm ───────────────────────────────────────────────────────────────────

/** Kick and bass, the middle, hats. */
const DRUM_BANDS: { type: 'low' | 'high'; hz: number }[][] = [
  [{ type: 'low', hz: 150 }],
  [
    { type: 'high', hz: 300 },
    { type: 'low', hz: 3000 },
  ],
  [{ type: 'high', hz: 6000 }],
]
/** Hits are timed to a hundredth of a second. */
const FRAMES_PER_SEC = 100
const SIXTEENTHS = 16
/** How far off the grid a repeat may be, in frames: swing, and tempo rounding. */
const LEEWAY = [-1.5, -0.75, 0, 0.75, 1.5]

/** Second-order Butterworth filter: [b0, b1, b2, a1, a2]. */
function coefficients(type: 'low' | 'high', hz: number, sampleRate: number) {
  const w = (2 * Math.PI * hz) / sampleRate
  const cos = Math.cos(w)
  const alpha = Math.sin(w) / Math.SQRT2
  const gain = type === 'low' ? 1 - cos : 1 + cos
  return [gain / 2, type === 'low' ? gain : -gain, gain / 2, -2 * cos, 1 - alpha].map(
    (v) => v / (1 + alpha),
  ) as [number, number, number, number, number]
}

/**
 * Where sound sets in within a band: the rise in level from one moment to the next.
 * Filters as it goes, so nothing as long as the track is kept (phones run out of memory).
 * This loop runs over every sample: plain local variables make it several times faster.
 */
function hitsOf(
  signal: Float32Array,
  sampleRate: number,
  [first, second]: (typeof DRUM_BANDS)[number],
): Float64Array {
  const hop = Math.round(sampleRate / FRAMES_PER_SEC)
  const [b0, b1, b2, a1, a2] = coefficients(first!.type, first!.hz, sampleRate)
  // Without a second filter: one that changes nothing.
  const [c0, c1, c2, d1, d2] = second
    ? coefficients(second.type, second.hz, sampleRate)
    : [1, 0, 0, 0, 0]
  let [y1, y2, z1, z2] = [0, 0, 0, 0]
  const hits = new Float64Array(Math.floor(signal.length / hop))
  let before = 0
  for (let f = 0; f < hits.length; f++) {
    let energy = 0
    const end = (f + 1) * hop
    for (let i = f * hop; i < end; i++) {
      const x = signal[i]!
      const y = b0 * x + y1
      y1 = b1 * x - a1 * y + y2
      y2 = b2 * x - a2 * y
      const z = c0 * y + z1
      z1 = c1 * y - d1 * z + z2
      z2 = c2 * y - d2 * z
      energy += z * z
    }
    const level = Math.log10(1e-4 + Math.sqrt(energy / hop))
    hits[f] = f === 0 ? 0 : Math.max(0, level - before)
    before = level
  }
  return hits
}

function rhythmOf(signal: Float32Array, sampleRate: number, bpm: number): number[] {
  // Half and double time are the same groove counted differently.
  let tempo = bpm > 0 ? bpm : 120
  while (tempo < 85) tempo *= 2
  while (tempo >= 170) tempo /= 2
  const step = (60 / tempo / 4) * FRAMES_PER_SEC

  return DRUM_BANDS.flatMap((band) => {
    const hits = hitsOf(signal, sampleRate, band)
    const mean = hits.reduce((a, b) => a + b, 0) / Math.max(1, hits.length)
    for (let i = 0; i < hits.length; i++) hits[i]! -= mean
    const repeat = new Map<number, number>()
    /** How well the hits line up with themselves `lag` frames later. */
    const at = (lag: number) => {
      let sum = repeat.get(lag)
      if (sum === undefined) {
        sum = 0
        for (let i = 0; i + lag < hits.length; i++) sum += hits[i]! * hits[i + lag]!
        repeat.set(lag, sum)
      }
      return sum
    }
    const self = at(0)
    if (self <= 0) return Array.from({ length: SIXTEENTHS }, () => 0)
    return Array.from({ length: SIXTEENTHS }, (_, k) =>
      Math.max(
        ...LEEWAY.map((off) => {
          const lag = (k + 1) * step + off
          const below = Math.floor(lag)
          return (at(below) + (at(below + 1) - at(below)) * (lag - below)) / self
        }),
      ),
    )
  })
}

const round = (x: number) => Math.round(x * 1000) / 1000

/** Describe a mono signal. `bpm` is its detected tempo. */
export function describeCharacter(
  mono: Float32Array,
  sampleRate: number,
  bpm: number,
): TrackCharacter {
  const edge = Math.floor(mono.length * EDGE)
  const body = mono.subarray(edge, mono.length - edge)
  return {
    tone: toneOf(body, sampleRate).map(round),
    rhythm: rhythmOf(body, sampleRate, bpm).map(round),
  }
}
