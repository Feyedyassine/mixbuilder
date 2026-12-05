import { describe, expect, it } from 'vitest'
import { ARC_CURVES, curveAt, evenly, nearestArc } from '@/sequencing/arc'
import { DEFAULT_PLAN, formatMinutes, planFromArc, samePlan } from '@/sequencing/plan'

describe('curveAt', () => {
  it('passes through every point and never overshoots between them', () => {
    const points = evenly(0.1, 0.9, 0.9, 0.2, 0.6)
    const curve = curveAt(points)
    for (const p of points) expect(curve(p.x)).toBeCloseTo(p.y)
    for (let i = 0; i < points.length - 1; i++) {
      const [a, b] = [points[i]!, points[i + 1]!]
      for (let t = 0; t <= 1; t += 0.1) {
        const y = curve(a.x + t * (b.x - a.x))
        expect(y).toBeGreaterThanOrEqual(Math.min(a.y, b.y) - 1e-9)
        expect(y).toBeLessThanOrEqual(Math.max(a.y, b.y) + 1e-9)
      }
    }
  })
})

it('names the arc a drawn curve is closest to', () => {
  expect(nearestArc(ARC_CURVES.journey)).toBe('journey')
  expect(nearestArc(evenly(0.05, 0.3, 0.6, 0.8, 1))).toBe('warmup')
  expect(nearestArc(evenly(0.9, 0.9, 0.9))).toBe('peak')
})

describe('plans', () => {
  it('compares what they ask for, not which objects they are', () => {
    const copy = structuredClone(DEFAULT_PLAN)
    expect(samePlan(copy, DEFAULT_PLAN)).toBe(true)
    expect(samePlan({ ...copy, minutes: 60 }, DEFAULT_PLAN)).toBe(false)
    expect(samePlan({ ...copy, matchKeys: false }, DEFAULT_PLAN)).toBe(false)
    expect(samePlan({ ...copy, bpm: evenly(120, 125) }, DEFAULT_PLAN)).toBe(false)
    expect(samePlan(planFromArc('flat'), DEFAULT_PLAN)).toBe(false)
  })

  it('writes lengths the way people say them', () => {
    expect([45, 59.6, 60, 65, 90, 471.7].map(formatMinutes)).toEqual([
      '45 min',
      '1 h',
      '1 h',
      '1 h 05',
      '1 h 30',
      '7 h 52',
    ])
  })
})
