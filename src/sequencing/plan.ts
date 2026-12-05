import { ARC_CURVES, ARC_LABELS, type ArcName, type CurvePoint } from './arc'

/** What the DJ asks of a set. Rebuild picks and orders tracks to match it. */
export interface SetPlan {
  arc: ArcName | 'custom'
  /** y from the calmest (0) to the most intense (1) track. */
  energy: CurvePoint[]
  tempo: 'auto' | 'steady' | 'climb' | 'custom'
  /** y in BPM. Null on auto: tempo then follows the best mixes. */
  bpm: CurvePoint[] | null
  matchKeys: boolean
  /** Null uses every track. */
  minutes: number | null
}

export const planFromArc = (arc: ArcName): SetPlan => ({
  arc,
  energy: ARC_CURVES[arc],
  tempo: 'auto',
  bpm: null,
  matchKeys: true,
  minutes: null,
})

export const DEFAULT_PLAN = planFromArc('journey')

export const energyLabel = (plan: SetPlan) =>
  plan.arc === 'custom' ? 'Your curve' : ARC_LABELS[plan.arc]

const sameCurve = (a: CurvePoint[] | null, b: CurvePoint[] | null) =>
  a === b ||
  (!!a && !!b && a.length === b.length && a.every((p, i) => p.x === b[i]!.x && p.y === b[i]!.y))

export const samePlan = (a: SetPlan, b: SetPlan) =>
  a === b ||
  (sameCurve(a.energy, b.energy) &&
    sameCurve(a.bpm, b.bpm) &&
    a.matchKeys === b.matchKeys &&
    a.minutes === b.minutes)

/** "52 min", "1 h", "1 h 05". */
export function formatMinutes(minutes: number): string {
  const total = Math.round(minutes)
  const [h, m] = [Math.floor(total / 60), total % 60]
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')}`
}
