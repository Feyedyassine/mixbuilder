import { describe, expect, it } from 'vitest'
import type { TrackFeatures } from '@/analysis/feature-schema'
import { trackEnergy } from '@/analysis/track-energy'
import { makeTrack, type SectionSpec } from '@/sequencing/fixtures'

/** A typical club track, with its drop and loudness adjusted. */
function track(drop: SectionSpec = {}, loudness = 8.4): TrackFeatures {
  const f = makeTrack()
  const profile = {
    percussiveness: 0.42,
    bassWeight: 0.75,
    brightness: 0.17,
    density: 0.15,
    ...drop,
  }
  return {
    ...f,
    energy: { ...f.energy, score: loudness },
    sections: [
      ...f.sections.filter((s) => s.label !== 'drop'),
      { label: 'drop', startSec: 60, endSec: 180, energy: 0.8, profile },
    ],
  }
}

describe('trackEnergy', () => {
  it('puts a typical club track mid-scale', () => {
    expect(trackEnergy(track())).toBeGreaterThan(4.5)
    expect(trackEnergy(track())).toBeLessThan(7.5)
  })

  it('tells equally loud tracks apart by how they sound', () => {
    const typical = trackEnergy(track())
    expect(trackEnergy(track({ percussiveness: 0.48, brightness: 0.22 }))).toBeGreaterThan(
      typical + 1.5,
    )
    expect(trackEnergy(track({ percussiveness: 0.36, brightness: 0.12 }))).toBeLessThan(
      typical - 1.5,
    )
  })

  it('does not mistake a quiet file of an intense track for a calm one', () => {
    const quietButHard = track({ percussiveness: 0.49, brightness: 0.22, density: 0.25 }, 6.5)
    expect(trackEnergy(quietButHard)).toBeGreaterThan(trackEnergy(track()))
  })

  it('reads a missing low end as calm, but more bass than usual as no extra energy', () => {
    expect(trackEnergy(track({ bassWeight: 0.2 }))).toBeLessThan(trackEnergy(track()))
    expect(trackEnergy(track({ bassWeight: 0.95 })) - trackEnergy(track())).toBeLessThan(0.5)
  })

  it('stays within 0–10 and copes with tracks that have no drop', () => {
    const extreme = { percussiveness: 1, bassWeight: 1, brightness: 1, density: 1 }
    const nothing = { percussiveness: 0, bassWeight: 0, brightness: 0, density: 0 }
    expect(trackEnergy(track(extreme, 10))).toBe(10)
    expect(trackEnergy(track(nothing, 1))).toBe(0)
    const noDrop = makeTrack()
    noDrop.sections = noDrop.sections.filter((s) => s.label !== 'drop')
    expect(trackEnergy(noDrop)).toBeGreaterThanOrEqual(0)
  })
})
