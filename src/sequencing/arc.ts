// How a set develops over time, as a handful of points joined by a smooth line. The
// named energy arcs are starting points; the DJ can drag any of them into their own.
//
// Used by the Cloudflare Worker too (via share/schema.ts), so no '@/' imports here.

export type ArcName = 'warmup' | 'peak' | 'journey' | 'flat'

export const ARC_LABELS: Record<ArcName, string> = {
  warmup: 'Warm-up',
  peak: 'Peak-time',
  journey: 'Journey',
  flat: 'Flat',
}

export interface CurvePoint {
  /** Position in the set, 0–1. The first point is at 0, the last at 1. */
  x: number
  y: number
}

export const evenly = (...ys: number[]): CurvePoint[] =>
  ys.map((y, i) => ({ x: i / (ys.length - 1), y }))

/** Energy from the calmest (0) to the most intense (1) of the DJ's tracks. */
export const ARC_CURVES: Record<ArcName, CurvePoint[]> = {
  warmup: evenly(0.12, 0.3, 0.48, 0.68, 0.88),
  peak: evenly(0.72, 0.8, 0.85, 0.9, 0.95),
  // Rises to a late peak, then eases down for the close.
  journey: [
    { x: 0, y: 0.2 },
    { x: 0.25, y: 0.42 },
    { x: 0.5, y: 0.7 },
    { x: 0.72, y: 0.93 },
    { x: 1, y: 0.45 },
  ],
  flat: evenly(0.55, 0.55, 0.55, 0.55, 0.55),
}

/**
 * The smooth line through the points (monotone cubic): it passes through every point and
 * never rises above or dips below its neighbours, so the curve does what was drawn.
 */
export function curveAt(points: CurvePoint[]): (x: number) => number {
  const n = points.length
  const slope = points.slice(1).map((p, i) => (p.y - points[i]!.y) / (p.x - points[i]!.x))
  const tangent = points.map((_, i) => {
    if (i === 0) return slope[0]!
    if (i === n - 1) return slope[n - 2]!
    const [a, b] = [slope[i - 1]!, slope[i]!]
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  })
  return (x) => {
    let i = 0
    while (i < n - 2 && x > points[i + 1]!.x) i++
    const [a, b] = [points[i]!, points[i + 1]!]
    const h = b.x - a.x
    const t = Math.min(1, Math.max(0, (x - a.x) / h))
    const u = 1 - t
    return (
      (1 + 2 * t) * u * u * a.y +
      t * u * u * h * tangent[i]! +
      t * t * (3 - 2 * t) * b.y -
      t * t * u * h * tangent[i + 1]!
    )
  }
}

/** The named arc a curve looks most like, for places that only know the names. */
export function nearestArc(points: CurvePoint[]): ArcName {
  const curve = curveAt(points)
  const distance = (name: ArcName) => {
    const arc = curveAt(ARC_CURVES[name])
    let sum = 0
    for (let i = 0; i <= 20; i++) sum += Math.abs(curve(i / 20) - arc(i / 20))
    return sum
  }
  return (Object.keys(ARC_CURVES) as ArcName[]).reduce((a, b) =>
    distance(b) < distance(a) ? b : a,
  )
}
