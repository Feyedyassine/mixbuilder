import { describe, expect, it } from 'vitest'
import { describeCharacter } from '@/analysis/character'
import type { TrackCharacter } from '@/analysis/feature-schema'

// Short synthetic grooves. Real music is checked by hand; see character.ts.

const SR = 44100
const SECONDS = 24

interface Groove {
  bpm: number
  /** Sixteenths of a bar with a kick, and with a hat. */
  kicks: number[]
  hats: number[]
  /** A steady note under it. */
  noteHz?: number
  gain?: number
}

function play({ bpm, kicks, hats, noteHz = 110, gain = 0.5 }: Groove): Float32Array {
  const out = new Float32Array(SR * SECONDS)
  const step = (60 / bpm / 4) * SR
  for (let s = 0; s * step < out.length; s++) {
    const at = Math.round(s * step)
    for (let i = 0; i < 5000 && at + i < out.length; i++) {
      if (kicks.includes(s % 16)) {
        out[at + i]! += Math.sin((2 * Math.PI * 55 * i) / SR) * Math.exp(-i / 2500)
      }
      if (hats.includes(s % 16)) {
        // Deterministic noise.
        const n = Math.sin((s * 7919 + i) * 12.9898) * 43758.5453
        out[at + i]! += 0.6 * (n - Math.floor(n) - 0.5) * Math.exp(-i / 700)
      }
    }
  }
  return out.map((v, i) => gain * (v + 0.15 * Math.sin((2 * Math.PI * noteHz * i) / SR)))
}

const straight: Groove = { bpm: 124, kicks: [0, 4, 8, 12], hats: [2, 6, 10, 14] }
const broken: Groove = { bpm: 124, kicks: [0, 3, 6, 10, 12], hats: [2, 5, 7, 11, 14] }
const of = (g: Groove, bpm = g.bpm) => describeCharacter(play(g), SR, bpm)
const apart = (a: TrackCharacter, b: TrackCharacter, what: 'tone' | 'rhythm') =>
  Math.hypot(...a[what].map((v, i) => v - b[what][i]!))

describe('describeCharacter', () => {
  const reference = of(straight)

  it('gives two fingerprints of a fixed size', () => {
    expect(reference.tone).toHaveLength(24)
    expect(reference.rhythm).toHaveLength(48)
    expect([...reference.tone, ...reference.rhythm].every(Number.isFinite)).toBe(true)
  })

  it('hears the same groove at another tempo, and counted in half time', () => {
    const grooves = apart(reference, of(broken), 'rhythm')
    expect(apart(reference, of({ ...straight, bpm: 130 }), 'rhythm')).toBeLessThan(grooves / 2)
    expect(apart(reference, of(straight, 62), 'rhythm')).toBeLessThan(0.01)
  })

  it('tells a straight beat from a broken one, even with the same sounds', () => {
    expect(apart(reference, of(broken), 'rhythm')).toBeGreaterThan(0.5)
  })

  it('hears a different sound, but not a different volume', () => {
    const louder = apart(reference, of({ ...straight, gain: 0.9 }), 'tone')
    const brighter = apart(reference, of({ ...straight, noteHz: 1800 }), 'tone')
    expect(brighter).toBeGreaterThan(5 * louder)
  })

  it('copes with silence', () => {
    const silent = describeCharacter(new Float32Array(SR * 10), SR, 0)
    expect([...silent.tone, ...silent.rhythm].every(Number.isFinite)).toBe(true)
  })
})
