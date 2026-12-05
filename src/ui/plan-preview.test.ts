import { describe, expect, it } from 'vitest'
import { evenly } from '@/sequencing/arc'
import { makeTrack } from '@/sequencing/fixtures'
import { setMinutes } from '@/sequencing/sequencer'
import { bpmRangeOf, previewOf, trendOf } from '@/ui/plan-preview'

describe('previewOf', () => {
  const tracks = [
    makeTrack({ bpm: 120, camelot: '8A' }),
    makeTrack({ bpm: 121, camelot: '9A' }),
    makeTrack({ bpm: 125, camelot: '2B' }),
  ]

  it('sums up the set', () => {
    const p = previewOf(tracks, [0.1, 0.5, 0.9])
    expect(p).toMatchObject({ count: 3, inKey: 0.5, biggestJump: 4 })
    expect(p.minutes).toBe(setMinutes(tracks))
  })

  it('puts each track at the moment it plays', () => {
    const { energy, bpm } = previewOf(tracks, [0.1, 0.5, 0.9])
    expect(energy.map((t) => t.y)).toEqual([0.1, 0.5, 0.9])
    expect(bpm.map((t) => t.y)).toEqual([120, 121, 125])
    expect(energy[0]!.x).toBeGreaterThan(0)
    expect(energy[1]!.x).toBeCloseTo(0.5)
    expect(energy[0]!.x + energy[2]!.x).toBeCloseTo(1)
  })
})

describe('trendOf', () => {
  it('gives five points to start drawing from, along the tracks', () => {
    const climb = trendOf(evenly(120, 121, 122, 123, 124, 125, 126))
    expect(climb.map((p) => p.x)).toEqual([0, 0.25, 0.5, 0.75, 1])
    expect(climb[0]!.y).toBeLessThan(122)
    expect(climb[4]!.y).toBeGreaterThan(124)
  })
})

describe('bpmRangeOf', () => {
  it('covers most tracks, leaving out a lone outlier', () => {
    const bpms = [...Array.from({ length: 40 }, (_, i) => 120 + (i % 10)), 87]
    expect(bpmRangeOf(bpms, null)).toEqual({ low: 119, high: 130 })
  })

  it('leaves room to draw when all tracks share a tempo, and fits a drawn curve', () => {
    const same = bpmRangeOf([128, 128, 128], null)
    expect(same.high - same.low).toBeGreaterThanOrEqual(8)
    expect(bpmRangeOf([124, 126], evenly(118, 140))).toMatchObject({ low: 118, high: 140 })
  })
})
