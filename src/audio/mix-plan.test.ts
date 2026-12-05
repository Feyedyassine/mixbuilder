import { describe, expect, it } from 'vitest'
import { excerptWindows, planMix, type Excerpt } from '@/audio/mix-plan'

const excerpt = (bpm: number, firstBeat: number, mark: number, steady = true): Excerpt => ({
  grid: { bpm, firstBeat, steady },
  duration: 30,
  mark,
})

/** How far from a whole number of beats. */
const offBeat = (beats: number) => Math.abs(beats - Math.round(beats))

describe('planMix', () => {
  const outgoing = excerpt(124, 0.31, 26.2)
  const incoming = excerpt(121, 0.17, 0.5)
  const plan = planMix(outgoing, incoming)

  it('matches the incoming tempo to the outgoing one', () => {
    expect(plan.synced).toBe(true)
    expect(plan.rate).toBeCloseTo(124 / 121)
    expect(plan.beat).toBeCloseTo(60 / 124)
  })

  it('puts every incoming beat on an outgoing beat', () => {
    const beatOut = 60 / 124
    const beatIn = 60 / 121
    // Outgoing beats are heard at multiples of a beat from the start.
    expect(offBeat((plan.outFrom - 0.31) / beatOut)).toBeCloseTo(0)
    for (let j = 0; j < 24; j++) {
      const heard = plan.together + (j * beatIn) / plan.rate
      expect(offBeat(heard / beatOut)).toBeCloseTo(0)
    }
  })

  it('starts on the incoming track’s first beat after its music begins', () => {
    expect(plan.inFrom).toBeCloseTo(0.17 + (60 / 121) * 1)
  })

  it('plays 8 beats alone, 16 together with the bass swapped halfway, then 8 of the new one', () => {
    const beats = (s: number) => Math.round(s / plan.beat)
    expect([plan.together, plan.swap, plan.alone, plan.end].map(beats)).toEqual([8, 16, 24, 32])
    // The outgoing track ends where its music does.
    expect(plan.outFrom + plan.alone).toBeLessThanOrEqual(outgoing.mark + plan.beat / 4)
  })

  it('just blends them when the beat isn’t clear or the tempos are too far apart', () => {
    expect(planMix(excerpt(124, 0.3, 26, false), incoming).synced).toBe(false)
    expect(planMix(outgoing, excerpt(121, 0.2, 0.5, false)).synced).toBe(false)
    expect(planMix(outgoing, excerpt(100, 0.2, 0.5)).synced).toBe(false)
    const blend = planMix(excerpt(124, 0.3, 26, false), incoming)
    expect(blend).toMatchObject({ rate: 1, inFrom: 0.5 })
    expect(blend.outFrom + blend.alone).toBeCloseTo(26)
  })

  it('cuts enough of each track for either kind of preview', () => {
    const w = excerptWindows({ bpm: 124, durationSec: 360, outroEnd: 340, introStart: 0 })
    expect(w.outgoing.to).toBe(341)
    expect(340 - w.outgoing.from).toBeGreaterThan((8 + 16) * (60 / 124))
    expect(w.incoming.to - 0).toBeGreaterThan(((16 + 8) * (60 / 124)) / 0.94)
  })
})
