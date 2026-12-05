import { describe, expect, it } from 'vitest'
import {
  insertWhereBest,
  optimizeSet,
  type AnalyzedTrack,
  relativeEnergy,
} from '@/sequencing/sequencer'
import { makeTrack } from '@/sequencing/fixtures'

function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const CAMELOTS = ['8A', '9A', '7A', '8B', '10A', '5A', '2B', '4A']

function genTracks(n: number, seed: number): AnalyzedTrack[] {
  const r = rng(seed)
  const pick = <T>(arr: T[]) => arr[Math.floor(r() * arr.length)]!
  return Array.from({ length: n }, (_, i) => ({
    id: `t${i}`,
    features: makeTrack({
      bpm: 120 + Math.floor(r() * 12),
      camelot: pick(CAMELOTS),
      intro: { energy: r(), brightness: r(), density: r(), percussiveness: r(), bassWeight: r() },
      outro: { energy: r(), brightness: r(), density: r(), percussiveness: r(), bassWeight: r() },
    }),
  }))
}

describe('optimizeSet — quality', () => {
  it('beats the greedy baseline across seeded playlists', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const tracks = genTracks(12, seed)
      const greedy = optimizeSet(tracks, { seed, iterations: 0 })
      const annealed = optimizeSet(tracks, { seed, iterations: 4000 })
      expect(annealed.objectiveScore).toBeGreaterThanOrEqual(greedy.objectiveScore - 1e-9)
    }
  })

  it('is deterministic for a given seed', () => {
    const tracks = genTracks(15, 99)
    const a = optimizeSet(tracks, { seed: 42 })
    const b = optimizeSet(tracks, { seed: 42 })
    expect(b.order.map((t) => t.id)).toEqual(a.order.map((t) => t.id))
  })
})

describe('optimizeSet — anti-monotony', () => {
  it('avoids long same-key runs when monotony is weighted', () => {
    // 6 tracks, two keys, otherwise identical → only monotony distinguishes orders.
    const tracks: AnalyzedTrack[] = [
      ...Array.from({ length: 3 }, (_, i) => ({
        id: `a${i}`,
        features: makeTrack({ camelot: '8A' }),
      })),
      ...Array.from({ length: 3 }, (_, i) => ({
        id: `b${i}`,
        features: makeTrack({ camelot: '9A' }),
      })),
    ]
    const set = optimizeSet(tracks, {
      seed: 3,
      objectiveWeights: { transition: 1, arc: 0, monotony: 3 },
    })
    let maxRun = 1
    let run = 1
    const codes = set.order.map((t) => t.features.key.camelot)
    for (let i = 1; i < codes.length; i++) {
      run = codes[i] === codes[i - 1] ? run + 1 : 1
      maxRun = Math.max(maxRun, run)
    }
    expect(maxRun).toBeLessThan(3)
  })
})

describe('optimizeSet — output & scale', () => {
  it('assembles transitions with mix points and warnings', () => {
    const set = optimizeSet(genTracks(6, 7))
    expect(set.transitions).toHaveLength(5)
    for (const tr of set.transitions) {
      expect(tr.mixPoint.fromEndSec).toBeGreaterThan(tr.mixPoint.fromStartSec)
      expect(tr.mixPoint.toEndSec).toBeGreaterThan(tr.mixPoint.toStartSec)
      expect(Array.isArray(tr.warnings)).toBe(true)
    }
    expect(set.totalScore).toBeGreaterThanOrEqual(0)
    expect(set.totalScore).toBeLessThanOrEqual(1)
  })

  it('handles 100 tracks and keeps them all', () => {
    const tracks = genTracks(100, 11)
    const set = optimizeSet(tracks, { seed: 1 })
    expect(set.order).toHaveLength(100)
    expect(new Set(set.order.map((t) => t.id)).size).toBe(100)
  })

  it('handles trivial inputs', () => {
    expect(optimizeSet([]).order).toHaveLength(0)
    expect(optimizeSet(genTracks(1, 1)).order).toHaveLength(1)
  })
})

describe('optimizeSet — held slots', () => {
  it('keeps every held track in its slot and orders the rest around them', () => {
    const tracks = genTracks(12, 3)
    const slots = new Map([
      ['t5', 0],
      ['t2', 4],
      ['t9', 5],
      ['t0', 11],
    ])
    const set = optimizeSet(tracks, { slots, seed: 2 })
    for (const [id, slot] of slots) expect(set.order[slot]!.id).toBe(id)
    expect(new Set(set.order.map((t) => t.id)).size).toBe(12)
  })

  it('still improves the free tracks', () => {
    const tracks = genTracks(12, 4)
    const slots = new Map([['t6', 3]])
    const rough = optimizeSet(tracks, { slots, iterations: 0 })
    const better = optimizeSet(tracks, { slots, iterations: 4000 })
    expect(better.objectiveScore).toBeGreaterThanOrEqual(rough.objectiveScore)
  })

  it('ignores unknown ids and slots that do not exist', () => {
    const set = optimizeSet(genTracks(4, 5), {
      slots: new Map([
        ['nope', 1],
        ['t1', 99],
      ]),
    })
    expect(set.order).toHaveLength(4)
  })
})

describe('insertWhereBest', () => {
  const t = (id: string, bpm: number, camelot = '8A'): AnalyzedTrack => ({
    id,
    features: makeTrack({ bpm, camelot }),
  })
  const order = [t('a', 120), t('b', 122), t('c', 128), t('d', 130)]
  const place = (extras: AnalyzedTrack[], pinned: string[] = []) =>
    insertWhereBest(order, extras, { arc: 'warmup', pinned: new Set(pinned) }).join('')

  it('slots a track next to the ones it matches', () => {
    expect(place([t('x', 125)])).toBe('abxcd')
  })

  it('places several at once and keeps the existing order', () => {
    const result = place([t('x', 125), t('y', 121), t('z', 129)])
    expect(result).toHaveLength(7)
    expect(result.replace(/[xyz]/g, '')).toBe('abcd')
  })

  it('never splits two pinned neighbours or displaces a pinned first/last track', () => {
    expect(place([t('x', 125)], ['b', 'c'])).toContain('bc')
    for (const bpm of [110, 140]) {
      expect(place([t('x', bpm)], ['a', 'd'])).toMatch(/^a.*d$/)
    }
  })

  it('appends when everything is pinned', () => {
    expect(place([t('x', 125)], ['a', 'b', 'c', 'd'])).toBe('abcdx')
  })

  it('can fill an empty set', () => {
    expect(insertWhereBest([], [t('x', 125), t('y', 126)])).toHaveLength(2)
  })
})

describe('relativeEnergy', () => {
  /** A track whose only difference is how hard its drop hits. */
  const hitting = (percussiveness: number) => {
    const f = makeTrack()
    const at = f.sections.find((s) => s.label === 'drop') ?? f.sections[0]!
    const profile = { ...at.profile, percussiveness, brightness: 0.17, density: 0.15 }
    return {
      ...f,
      energy: { ...f.energy, score: 8.4 },
      sections: [...f.sections.filter((s) => s !== at), { ...at, label: 'drop' as const, profile }],
    }
  }

  it('runs from the calmest to the most intense track of the set', () => {
    const energy = relativeEnergy([0.36, 0.42, 0.48].map(hitting))
    expect(energy[0]).toBeLessThan(0.1)
    expect(energy[1]).toBeCloseTo(0.5, 1)
    expect(energy[2]).toBeGreaterThan(0.9)
  })

  it('does not blow up small differences between similar tracks', () => {
    const energy = relativeEnergy([0.42, 0.425].map(hitting))
    expect(energy[1]! - energy[0]!).toBeLessThan(0.2)
  })

  it('makes a warm-up climb even when every track is equally loud', () => {
    const tracks = [0.46, 0.37, 0.49, 0.4, 0.43, 0.34].map((p, i) => ({
      id: String(i),
      features: hitting(p),
    }))
    const { energies } = optimizeSet(tracks, { arc: 'warmup' })
    const half = (from: number) => energies.slice(from, from + 3).reduce((a, b) => a + b, 0)
    expect(half(3)).toBeGreaterThan(half(0) + 1)
  })
})
