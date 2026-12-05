import { afterAll, beforeAll, expect, it } from 'vitest'
import type { TrackFeatures } from '@/analysis/feature-schema'
import { trackEnergy } from '@/analysis/track-energy'
import { AnalysisWorkerPool } from '@/analysis/worker-pool'

// The reason track energy exists: three tracks mastered to exactly the same loudness, run
// through the real analysis. Loudness can't rank them; trackEnergy must.

const SR = 44100
const SECONDS = 24
const BEAT = 60 / 124

type Voice = (t: number) => number
const env = (t: number, every: number, decay: number) => Math.exp(-(t % every) / decay)
const saw = (t: number, hz: number) => 2 * ((t * hz) % 1) - 1
const pad: Voice = (t) =>
  [110, 130.8, 164.8].reduce((s, hz) => s + Math.sin(2 * Math.PI * hz * t), 0) *
  (0.8 + 0.2 * Math.sin(t))
const kick =
  (decay: number): Voice =>
  (t) => {
    const b = t % BEAT
    return Math.sin(2 * Math.PI * (48 * b + 4 * (1 - Math.exp(-b * 35)))) * env(t, BEAT, decay)
  }
// Deterministic noise, so the test always hears the same track.
const noise: Voice = (t) => {
  const x = Math.sin(t * SR * 12.9898) * 43758.5453
  return 2 * (x - Math.floor(x)) - 1
}
const hats =
  (every: number): Voice =>
  (t) =>
    noise(t) * env(t, every, 0.025)

const tracks: Record<'ambient' | 'deep' | 'peak', Voice> = {
  ambient: pad,
  deep: (t) =>
    kick(0.12)(t) +
    0.3 * pad(t) +
    0.3 * (saw(t, 220) + saw(t, 261.6)) * env(t + BEAT / 2, BEAT, 0.15) +
    0.2 * hats(BEAT / 2)(t),
  peak: (t) =>
    kick(0.16)(t) +
    0.7 * hats(BEAT / 4)(t) +
    0.5 * noise(t) * env(t + BEAT, BEAT * 2, 0.08) +
    0.35 * saw(t, 110) * env(t, BEAT / 2, 0.1),
}

function master(voice: Voice): Float32Array {
  const mono = new Float32Array(SR * SECONDS).map((_, i) => voice(i / SR))
  const rms = Math.sqrt(mono.reduce((s, x) => s + x * x, 0) / mono.length)
  return mono.map((x) => (x * 0.3) / rms)
}

let pool: AnalysisWorkerPool
beforeAll(() => {
  pool = new AnalysisWorkerPool(1)
})
afterAll(() => pool.terminate())

it('ranks equally loud tracks from calm to intense', async () => {
  const analyzed = {} as Record<keyof typeof tracks, TrackFeatures>
  for (const name of ['ambient', 'deep', 'peak'] as const) {
    analyzed[name] = await pool.run((api) => api.analyze(master(tracks[name]), SR))
  }
  const { ambient, deep, peak } = analyzed
  expect(deep.energy.score).toBeCloseTo(ambient.energy.score, 0)
  expect(peak.energy.score).toBeCloseTo(ambient.energy.score, 0)

  expect(trackEnergy(deep)).toBeGreaterThan(trackEnergy(ambient) + 1)
  expect(trackEnergy(peak)).toBeGreaterThan(trackEnergy(deep) + 1)
})
