import { describe, expect, it } from 'vitest'
import { curveAt, evenly } from '@/sequencing/arc'
import { inKey } from '@/analysis/camelot'
import { DEFAULT_PLAN, planFromArc, type SetPlan } from '@/sequencing/plan'
import {
  arrange,
  insertWhereBest,
  planScore,
  preparePool,
  relativeEnergy,
  sequenceInOrder,
  setMinutes,
  trackCount,
  type AnalyzedTrack,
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

/** Tracks that differ in energy, tempo, key and length, like a real collection. */
function collection(n: number, seed = 5): AnalyzedTrack[] {
  const r = rng(seed)
  return genTracks(n, seed).map((t) => {
    const drop = t.features.sections.find((s) => s.label !== 'intro' && s.label !== 'outro')!
    const durationSec = 240 + Math.floor(r() * 240)
    return {
      ...t,
      features: {
        ...t.features,
        durationSec,
        energy: { ...t.features.energy, score: 8.4 },
        sections: [
          { ...t.features.sections[0]!, startSec: 0, endSec: 30 },
          {
            ...drop,
            label: 'drop' as const,
            startSec: 30,
            endSec: durationSec - 30,
            profile: { ...drop.profile, percussiveness: 0.34 + 0.16 * r(), brightness: 0.17 },
          },
          { ...t.features.sections.at(-1)!, startSec: durationSec - 30, endSec: durationSec },
        ],
      },
    }
  })
}
const featuresIn = (tracks: AnalyzedTrack[], ids: string[]) =>
  ids.map((id) => tracks.find((t) => t.id === id)!.features)
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
const plan = (patch: Partial<SetPlan>): SetPlan => ({ ...DEFAULT_PLAN, ...patch })

describe('arrange', () => {
  it('uses every track once, and the same way every time', () => {
    const pool = preparePool(genTracks(100, 11))
    const ids = arrange(pool)
    expect(new Set(ids).size).toBe(100)
    expect(arrange(pool)).toEqual(ids)
  })

  it('improves on just following the energy curve', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const pool = preparePool(genTracks(12, seed))
      const start = planScore(pool, arrange(pool, { iterations: 0 }))
      expect(planScore(pool, arrange(pool))).toBeGreaterThan(start)
    }
  })

  it('avoids long runs in the same key', () => {
    const keys = ['8A', '8A', '8A', '9A', '9A', '9A']
    const tracks = keys.map((camelot, i) => ({ id: `${i}`, features: makeTrack({ camelot }) }))
    const order = arrange(preparePool(tracks)).map((id) => keys[Number(id)])
    expect(order.join(' ')).not.toMatch(/(8A 8A 8A|9A 9A 9A)/)
  })

  it('handles trivial inputs', () => {
    expect(arrange(preparePool([]))).toEqual([])
    expect(arrange(preparePool(genTracks(1, 1)))).toEqual(['t0'])
    expect(arrange(preparePool(genTracks(2, 1)))).toHaveLength(2)
  })
})

describe('what the DJ asks for', () => {
  const tracks = collection(60)
  const pool = preparePool(tracks)

  it('picks tracks to fill the length', () => {
    for (const minutes of [60, 90, 150]) {
      const ids = arrange(pool, { plan: plan({ minutes }) })
      expect(ids.length).toBeLessThan(60)
      expect(Math.abs(setMinutes(featuresIn(tracks, ids)) - minutes)).toBeLessThan(4)
    }
  })

  it('uses everything when the length is more than there is', () => {
    expect(trackCount(pool, plan({ minutes: 600 }))).toBe(60)
    expect(trackCount(pool, plan({ minutes: null }))).toBe(60)
    expect(trackCount(pool, plan({ minutes: 1 }))).toBe(2)
  })

  it('follows a drawn energy curve', () => {
    const energy = evenly(0.9, 0.1, 0.9, 0.1, 0.9)
    const ids = arrange(pool, { plan: plan({ arc: 'custom', energy, minutes: 90 }) })
    const want = curveAt(energy)
    const off = ids.map((id, i) =>
      Math.abs(pool.energy[pool.ids.indexOf(id)]! - want(i / (ids.length - 1))),
    )
    expect(mean(off)).toBeLessThan(0.12)
  })

  it('follows a drawn tempo', () => {
    const bpm = evenly(121, 130)
    const ids = arrange(pool, { plan: plan({ tempo: 'custom', bpm, minutes: 90 }) })
    const off = featuresIn(tracks, ids).map((f, i) =>
      Math.abs(f.tempo.bpm - curveAt(bpm)(i / (ids.length - 1))),
    )
    expect(mean(off)).toBeLessThan(1.5)
  })

  it('mixes in key when asked to, and is free to ignore keys when not', () => {
    const share = (matchKeys: boolean) => {
      const keys = featuresIn(tracks, arrange(pool, { plan: plan({ matchKeys, minutes: 90 }) }))
      return mean(keys.slice(1).map((f, i) => +inKey(keys[i]!.key.camelot, f.key.camelot)))
    }
    expect(share(true)).toBeGreaterThan(0.85)
    expect(share(false)).toBeLessThan(0.7)
  })

  it('keeps pinned tracks in their slots while choosing the rest', () => {
    const slots = new Map([
      ['t5', 0],
      ['t2', 4],
      ['t9', 5],
      ['t0', 11],
    ])
    const ids = arrange(pool, { plan: plan({ minutes: 70 }), count: 12, slots })
    for (const [id, slot] of slots) expect(ids[slot]).toBe(id)
    expect(new Set(ids).size).toBe(12)
  })

  it('ignores unknown ids and slots that do not exist', () => {
    const slots = new Map([
      ['nope', 1],
      ['t1', 99],
    ])
    expect(arrange(pool, { count: 4, slots })).toHaveLength(4)
  })
})

describe('sequenceInOrder — details', () => {
  it('describes every mix', () => {
    const set = sequenceInOrder(genTracks(6, 7))
    expect(set.transitions).toHaveLength(5)
    for (const tr of set.transitions) {
      expect(tr.mixPoint.fromEndSec).toBeGreaterThan(tr.mixPoint.fromStartSec)
      expect(tr.mixPoint.toEndSec).toBeGreaterThan(tr.mixPoint.toStartSec)
    }
    expect(set.totalScore).toBeGreaterThan(0)
    expect(set.totalScore).toBeLessThanOrEqual(1)
  })

  it('counts overlapping mixes only once in the length', () => {
    const [a, b] = collection(2).map((t) => t.features)
    expect(setMinutes([a!])).toBeCloseTo(a!.durationSec / 60)
    expect(setMinutes([a!, b!])).toBeCloseTo((a!.durationSec + b!.durationSec - 30) / 60)
    expect(setMinutes([])).toBe(0)
  })
})

describe('insertWhereBest', () => {
  const t = (id: string, bpm: number, camelot = '8A'): AnalyzedTrack => ({
    id,
    features: makeTrack({ bpm, camelot }),
  })
  const order = [t('a', 120), t('b', 122), t('c', 128), t('d', 130)]
  const place = (extras: AnalyzedTrack[], pinned: string[] = []) =>
    insertWhereBest(order, extras, {
      plan: planFromArc('warmup'),
      pinned: new Set(pinned),
    }).join('')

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
    const pool = preparePool(tracks)
    const energies = arrange(pool, { plan: planFromArc('warmup') }).map(
      (id) => pool.energy[Number(id)]!,
    )
    const half = (from: number) => energies.slice(from, from + 3).reduce((a, b) => a + b, 0)
    expect(half(3)).toBeGreaterThan(half(0) + 1)
  })
})
