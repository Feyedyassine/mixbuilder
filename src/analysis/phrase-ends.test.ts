import { describe, expect, it } from 'vitest'
import { barLevels, introBars, outroBars, phraseEnds } from '@/analysis/phrase-ends'
import type { SectionSpan } from '@/analysis/structure'

/** Mids in dB, bar by bar, from (level, bars) pairs. */
const bars = (...parts: [number, number][]) => parts.flatMap(([level, n]) => Array(n).fill(level))
/** A little wobble, as real bars have. */
const wobble = (levels: number[]) => levels.map((v, i) => v + (i % 3) * 0.4 - 0.4)

describe('outroBars', () => {
  it('finds where the arrangement thins out, on a phrase', () => {
    expect(outroBars(wobble(bars([-18, 64], [-26, 32])))).toBe(32)
    expect(outroBars(wobble(bars([-18, 64], [-25, 16])))).toBe(16)
  })

  it('finds an outro that steps down phrase by phrase', () => {
    expect(outroBars(wobble(bars([-18, 48], [-21, 8], [-23, 8], [-26, 8], [-29, 8])))).toBe(32)
  })

  it('finds nothing when the track stays full to the end', () => {
    expect(outroBars(wobble(bars([-18, 96])))).toBeNull()
  })

  it('isn’t fooled by a breakdown before the last drop', () => {
    expect(outroBars(wobble(bars([-18, 48], [-26, 16], [-18, 32])))).toBeNull()
  })

  it('doesn’t look further back than it may take', () => {
    expect(outroBars(wobble(bars([-18, 32], [-26, 64])), 48)).toBeNull()
  })
})

describe('introBars', () => {
  it('finds where the arrangement fills in', () => {
    expect(introBars(wobble(bars([-27, 16], [-19, 64])))).toBe(16)
    expect(introBars(wobble(bars([-30, 8], [-26, 8], [-23, 8], [-20, 8], [-18, 48])))).toBe(32)
  })
})

describe('on audio', () => {
  const SR = 8000
  const BPM = 120
  const BAR = 2
  /** A kick every beat throughout, a chord until the last `outro` bars. */
  function track(totalBars: number, outro: number) {
    const out = new Float32Array(totalBars * BAR * SR)
    for (let i = 0; i < out.length; i++) {
      const t = i / SR
      const beat = t % 0.5
      out[i] = 0.8 * Math.sin(2 * Math.PI * 55 * beat) * Math.exp(-beat * 12)
      if (t < (totalBars - outro) * BAR) {
        out[i]! += 0.2 * [330, 415, 494].reduce((s, hz) => s + Math.sin(2 * Math.PI * hz * t), 0)
      }
    }
    return out
  }

  it('measures the mids bar by bar', () => {
    const levels = barLevels(track(40, 16), SR, BAR, 0, 40)
    expect(levels).toHaveLength(40)
    expect(levels[10]! - levels[30]!).toBeGreaterThan(10)
  })

  it('moves the outro to where the chords stop, keeping what comes before', () => {
    const spans: SectionSpan[] = [
      { label: 'intro', startSec: 0, endSec: 32 },
      { label: 'drop', startSec: 32, endSec: 120 },
      { label: 'breakdown', startSec: 120, endSec: 160 },
      // As the loudness alone has it: the last drop counted as outro.
      { label: 'outro', startSec: 160, endSec: 240 },
    ]
    const ends = phraseEnds(spans, track(120, 32), SR, BPM)
    expect(ends.map((s) => s.label)).toEqual(['intro', 'drop', 'breakdown', 'drop', 'outro'])
    expect(ends.at(-1)).toMatchObject({ startSec: 240 - 32 * BAR, endSec: 240 })
    expect(ends.at(-2)).toMatchObject({ label: 'drop', startSec: 160, endSec: 240 - 32 * BAR })
    for (let i = 1; i < ends.length; i++) expect(ends[i]!.startSec).toBe(ends[i - 1]!.endSec)
  })

  it('keeps no more than 32 bars at either end when nothing changes', () => {
    const spans: SectionSpan[] = [
      { label: 'intro', startSec: 0, endSec: 100 },
      { label: 'drop', startSec: 100, endSec: 120 },
      { label: 'outro', startSec: 120, endSec: 240 },
    ]
    const ends = phraseEnds(spans, track(120, 0), SR, BPM)
    expect(ends[0]!.endSec).toBeCloseTo(64)
    expect(ends.at(-1)!.startSec).toBeCloseTo(240 - 64)
    expect(ends.map((s) => s.label)).toEqual(['intro', 'build', 'drop', 'drop', 'outro'])
  })
})
