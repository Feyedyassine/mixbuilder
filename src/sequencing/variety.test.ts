import { describe, expect, it } from 'vitest'
import type { TrackFeatures } from '@/analysis/feature-schema'
import { makeTrack } from '@/sequencing/fixtures'
import { varietyOf } from '@/sequencing/variety'

/** Tracks whose fingerprints are `tone` and `rhythm` away from each other. */
const tracks = (n: number, tone: number, rhythm: number, camelot = '8A'): TrackFeatures[] =>
  Array.from({ length: n }, (_, i) => {
    const far = (by: number) => Array.from({ length: n }, (_, k) => (k === i ? by / Math.SQRT2 : 0))
    return { ...makeTrack({ camelot }), character: { tone: far(tone), rhythm: far(rhythm) } }
  })

describe('varietyOf', () => {
  it('goes from very consistent to very varied', () => {
    expect(varietyOf(tracks(8, 0, 0))).toMatchObject({ overall: 0, sound: 0, rhythm: 0 })
    expect(varietyOf(tracks(8, 9, 9))).toMatchObject({ overall: 4, sound: 4, rhythm: 4 })
  })

  it('tells sound and rhythm apart', () => {
    expect(varietyOf(tracks(8, 0, 9))).toMatchObject({ sound: 0, rhythm: 4 })
  })

  it('does not depend on the order or the number of tracks', () => {
    const mixed = [...tracks(6, 0.3, 0.9)]
    expect(varietyOf([...mixed].reverse())).toEqual(varietyOf(mixed))
    expect(varietyOf(tracks(40, 0.3, 0.9))).toEqual(varietyOf(tracks(6, 0.3, 0.9)))
  })

  it('names the keys', () => {
    const mood = (minor: number, major: number) =>
      varietyOf([...tracks(minor, 1, 1), ...tracks(major, 1, 1, '8B')])!.mood
    expect(mood(10, 0)).toBe('Almost all minor keys')
    expect(mood(7, 3)).toBe('Mostly minor keys')
    expect(mood(5, 5)).toBe('Minor and major keys')
    expect(mood(2, 8)).toBe('Mostly major keys')
  })

  it('says nothing about a handful of tracks, or while some have no fingerprints', () => {
    expect(varietyOf(tracks(4, 1, 1))).toBeNull()
    expect(varietyOf([...tracks(8, 1, 1), makeTrack()])).toBeNull()
  })
})
