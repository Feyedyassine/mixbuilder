import { describe, expect, it } from 'vitest'
import { fitGrid, framesPerSecond, kickEnvelope, kickNudge } from '@/audio/beat-grid'
import { SR, clubLoop } from '@/audio/test-loops'

describe('fitGrid', () => {
  it('finds tempo and beat from the kicks, not the bass or hats between them', () => {
    const grid = fitGrid(clubLoop(123.4, 16, { firstBeat: 0.137 }), SR, 123)
    expect(grid.steady).toBe(true)
    expect(grid.bpm).toBeCloseTo(123.4, 1)
    // The kick's attack, a few ms into the hit.
    expect(grid.firstBeat).toBeGreaterThan(0.137)
    expect(grid.firstBeat).toBeLessThan(0.137 + 0.015)
  })

  it('says so when there is no steady kick to mix on', () => {
    expect(fitGrid(clubLoop(123, 16, { kicks: false, bass: false }), SR, 123).steady).toBe(false)
    expect(fitGrid(new Float32Array(SR * 16), SR, 123).steady).toBe(false)
  })

  it('times the envelope by the real frame rate', () => {
    expect(framesPerSecond(44100)).toBeCloseTo(1002.27, 2)
    expect(kickEnvelope(new Float32Array(44100), 44100).length).toBe(1002)
  })
})

describe('kickNudge', () => {
  const kicksOf = (firstBeat: number) => kickEnvelope(clubLoop(124, 12, { firstBeat }), SR)

  it('finds how far the incoming kicks are off', () => {
    const outgoing = { kicks: kicksOf(0.1), from: 2 }
    const late = { kicks: kicksOf(0.1), from: 2 - 0.012, rate: 1 }
    expect(kickNudge(outgoing, late, 6, SR)).toBeCloseTo(-0.012, 2)
    expect(kickNudge(outgoing, { ...late, from: 2 }, 6, SR)).toBeCloseTo(0, 3)
  })
})
