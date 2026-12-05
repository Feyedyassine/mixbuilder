// Finds the beat in a few seconds of audio, precisely enough to mix two tracks in time.
// The beats stored with the analysis are good for a BPM, but too loose for that (on real
// house tracks they often sit tens of milliseconds off, or between the kicks).
//
// Fits one straight grid to the kick drum: electronic music keeps a steady tempo, so a
// grid fitted to the whole excerpt is far more exact than the hits one by one. On 40
// house tracks it locked on in about three out of four intros and outros, mostly to
// within a hundredth of a second; the rest have no steady kick there.

/** Timing resolution of the kick envelope: about a thousandth of a second. */
const RATE = 1000

/** Envelope frames per second, exactly: whole samples per frame make it not quite RATE. */
export const framesPerSecond = (sampleRate: number) =>
  sampleRate / Math.max(1, Math.round(sampleRate / RATE))
/** Rise of the kick level is measured over this long, in envelope frames. */
const RISE = 12
/** How far from the analysed tempo to look, either way. */
const TEMPO_RANGE = 0.015
const TEMPO_STEP = 0.02
/** Share of the energy below 130 Hz needed to count as having a kick. Hats alone: 2%; real
 * intros and outros with a kick: typically over 30%. */
const MIN_LOW_SHARE = 0.05

export interface BeatGrid {
  bpm: number
  /** The first beat, in seconds from the start of the excerpt. */
  firstBeat: number
  /** A steady kick on the grid, all the way through: safe to mix on. */
  steady: boolean
}

/** Level under 130 Hz about a thousand times a second, and its share of all the sound. */
function lowLevels(mono: Float32Array, sampleRate: number) {
  const hop = Math.max(1, Math.round(sampleRate / RATE))
  const k = 1 - Math.exp((-2 * Math.PI * 130) / sampleRate)
  let a = 0
  let b = 0
  let low = 0
  let all = 0
  const level = new Float64Array(Math.floor(mono.length / hop))
  for (let n = 0, i = 0; n < level.length; n++) {
    let sum = 0
    for (let j = 0; j < hop; j++, i++) {
      a += k * (mono[i]! - a)
      b += k * (a - b)
      sum += b * b
      all += mono[i]! * mono[i]!
    }
    level[n] = Math.sqrt(sum / hop)
    low += sum
  }
  return { level, share: all > 0 ? low / all : 0 }
}

/** How much the level under 130 Hz rises, about a thousand times a second, from 0 to 1. */
export function kickEnvelope(mono: Float32Array, sampleRate: number): Float64Array {
  const { level } = lowLevels(mono, sampleRate)
  const rise = new Float64Array(level.length)
  let max = 1e-12
  for (let n = RISE; n < level.length; n++) {
    rise[n] = Math.max(0, level[n]! - level[n - RISE]!)
    if (rise[n]! > max) max = rise[n]!
  }
  for (let n = 0; n < rise.length; n++) rise[n]! /= max
  return rise
}

/** Average kick strength on a grid starting `phase` frames in. */
function onGrid(kicks: Float64Array, beat: number, phase: number, from = 0, to = kicks.length) {
  let sum = 0
  let count = 0
  for (let t = phase; t < to; t += beat) {
    if (t >= from) {
      sum += kicks[Math.round(t)] ?? 0
      count++
    }
  }
  return count > 0 ? sum / count : 0
}

/** Best starting point within one beat, for the frames from..to. */
function bestPhase(kicks: Float64Array, beat: number, from = 0, to = kicks.length) {
  let best = -1
  let phase = 0
  for (let p = 0; p < beat; p++) {
    const v = onGrid(kicks, beat, p, from, to)
    if (v > best) {
      best = v
      phase = p
    }
  }
  return { phase, strength: best }
}

/** Straight beat grid through the kicks. `bpm` is the analysed tempo. */
export function fitGrid(mono: Float32Array, sampleRate: number, bpm: number): BeatGrid {
  const kicks = kickEnvelope(mono, sampleRate)
  const rate = framesPerSecond(sampleRate)
  const { share } = lowLevels(mono, sampleRate)
  let best = { bpm, phase: 0, strength: -1 }
  for (let d = -TEMPO_RANGE * bpm; d <= TEMPO_RANGE * bpm; d += TEMPO_STEP) {
    const tempo = bpm + d
    const { phase, strength } = bestPhase(kicks, (60 / tempo) * rate)
    if (strength > best.strength) best = { bpm: tempo, phase, strength }
  }
  const beat = (60 / best.bpm) * rate

  // Steady: kicks clearly on the beats rather than between them, and both halves of the
  // excerpt agreeing on where the beat is.
  const between = onGrid(kicks, beat, (best.phase + beat / 2) % beat)
  const half = kicks.length / 2
  const first = bestPhase(kicks, beat, 0, half).phase
  const second = bestPhase(kicks, beat, half).phase
  let drift = Math.abs(first - second) % beat
  drift = Math.min(drift, beat - drift)
  const beats = kicks.length / beat
  return {
    bpm: best.bpm,
    firstBeat: best.phase / rate,
    steady:
      beats >= 8 &&
      share >= MIN_LOW_SHARE &&
      best.strength > 1.6 * between &&
      best.strength > 0.15 &&
      drift <= 12,
  }
}

/** Farthest a nudge may move the incoming track: beyond this it's no longer the same beat. */
const MAX_NUDGE = 0.035

/**
 * Seconds to move the incoming track later (negative: earlier) so its kicks land on the
 * outgoing track's, while they play together. Grids get the beat right to within a few
 * milliseconds; this takes care of kicks that hit a little before or after it.
 */
export function kickNudge(
  outgoing: { kicks: Float64Array; from: number },
  incoming: { kicks: Float64Array; from: number; rate: number },
  seconds: number,
  sampleRate: number,
): number {
  const fps = framesPerSecond(sampleRate)
  const frames = Math.floor(seconds * fps)
  const max = Math.round(MAX_NUDGE * fps)
  const a0 = Math.round(outgoing.from * fps)
  // The incoming kicks as heard: played at `rate`, so its frames go by faster or slower.
  const heard = (n: number) => {
    const x = incoming.from * fps + n * incoming.rate
    const i = Math.floor(x)
    const k = incoming.kicks
    return (k[i] ?? 0) + ((k[i + 1] ?? 0) - (k[i] ?? 0)) * (x - i)
  }
  let best = 0
  let shift = 0
  for (let lag = -max; lag <= max; lag++) {
    let sum = 0
    for (let n = Math.max(0, -lag); n < frames && n + lag < frames; n++) {
      sum += (outgoing.kicks[a0 + n] ?? 0) * heard(n + lag)
    }
    if (sum > best) {
      best = sum
      shift = lag
    }
  }
  // A kick heard `shift` frames after the outgoing one: start the track that much earlier.
  return -shift / fps
}
