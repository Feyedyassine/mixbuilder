import { describe, expect, it } from 'vitest'
import { evenly } from '@/sequencing/arc'
import { makeTrack } from '@/sequencing/fixtures'
import { setMinutes } from '@/sequencing/sequencer'
import { bpmRangeOf, previewOf, straysFrom, tempoJumps, trendOf } from '@/ui/plan-preview'

const track = (id: string, bpm: number, camelot: string) => ({
  id,
  features: makeTrack({ bpm, camelot }),
})

describe('previewOf', () => {
  const tracks = [track('a', 120, '8A'), track('b', 121, '9A'), track('c', 125, '2B')]
  const preview = previewOf(tracks, [0.1, 0.5, 0.9])

  it('sums up the set', () => {
    expect(preview).toMatchObject({ inKey: 0.5, biggestJump: 4 })
    expect(preview.minutes).toBeCloseTo(setMinutes(tracks.map((t) => t.features)))
  })

  it('puts each track at the moment it plays', () => {
    expect(preview.dots.map((d) => [d.id, d.energy, d.bpm])).toEqual([
      ['a', 0.1, 120],
      ['b', 0.5, 121],
      ['c', 0.9, 125],
    ])
    const [a, b, c] = preview.dots.map((d) => d.x)
    expect(a).toBeGreaterThan(0)
    expect(b).toBeCloseTo(0.5)
    expect(a! + c!).toBeCloseTo(1)
  })
})

describe('tracks that stand out', () => {
  const flat = evenly(0.5, 0.5)

  it('marks the ones far from the curve', () => {
    const points = [0.5, 0.65, 0.2, 0.8].map((y, i) => ({ x: i / 3, y }))
    expect(straysFrom(points, flat)).toEqual([false, false, true, true])
  })

  it('judges distance by what the graph shows', () => {
    const points = [{ x: 0.5, y: 126 }]
    expect(straysFrom(points, evenly(124, 124), 8)).toEqual([true])
    expect(straysFrom(points, evenly(124, 124), 40)).toEqual([false])
  })

  it('marks a big tempo jump, but not the way back from one odd track', () => {
    expect(tempoJumps([123, 124, 130, 123, 124])).toEqual([false, false, true, false, false])
    expect(tempoJumps([120, 121, 128, 128])).toEqual([false, false, true, false])
  })

  it('takes half and double time for the same tempo', () => {
    expect(tempoJumps([87, 174, 88])).toEqual([false, false, false])
    expect(tempoJumps([])).toEqual([])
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
