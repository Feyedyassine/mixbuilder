import { describe, expect, it } from 'vitest'
import { bestInsertIndex, optimizeSet, type AnalyzedTrack } from '@/sequencing/sequencer'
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

describe('optimizeSet — anchors', () => {
  it('pins the start and end tracks', () => {
    const tracks = genTracks(10, 1)
    const set = optimizeSet(tracks, { startId: 't3', endId: 't7', seed: 5 })
    expect(set.order[0]!.id).toBe('t3')
    expect(set.order.at(-1)!.id).toBe('t7')
    expect(set.order).toHaveLength(10)
    expect(new Set(set.order.map((t) => t.id)).size).toBe(10) // no dup/drop
  })
})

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

describe('bestInsertIndex', () => {
  const t = (id: string, bpm: number, camelot = '8A'): AnalyzedTrack => ({
    id,
    features: makeTrack({ bpm, camelot }),
  })
  const order = [t('a', 120), t('b', 122), t('c', 128), t('d', 130)]

  it('slots a track next to the ones it matches', () => {
    expect(bestInsertIndex(order, t('x', 125), { arc: 'warmup' })).toBe(2)
  })

  it('never splits two locked neighbours or displaces a locked first/last track', () => {
    expect(bestInsertIndex(order, t('x', 125), { locked: new Set(['b', 'c']) })).not.toBe(2)
    const ends = new Set(['a', 'd'])
    for (const bpm of [110, 140]) {
      const at = bestInsertIndex(order, t('x', bpm), { locked: ends })
      expect(at).toBeGreaterThan(0)
      expect(at).toBeLessThan(4)
    }
  })

  it('appends when everything is locked', () => {
    const all = new Set(['a', 'b', 'c', 'd'])
    expect(bestInsertIndex(order, t('x', 125), { locked: all })).toBe(4)
  })
})
