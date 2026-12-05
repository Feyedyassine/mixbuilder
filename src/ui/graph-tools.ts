import { useLayoutEffect, useRef, useState } from 'react'
import type { TrackFeatures } from '@/analysis/feature-schema'

// Shared by the two graphs that show a set's tracks over time (SetGraph, CurveEditor).

/** An element's size in pixels, so dots stay round and text stays readable. */
export function useSize<T extends HTMLElement>(initial: { width: number; height: number }) {
  const ref = useRef<T>(null)
  const [size, setSize] = useState(initial)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (el.clientWidth > 0) setSize({ width: el.clientWidth, height: el.clientHeight })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}

/** A track on the graph, in pixels. */
export interface GraphDot {
  x: number
  y: number
  /** Far from the curve, or a big tempo jump. */
  odd: boolean
}

/** The closest dot sideways, or null without any. */
export const nearestDot = (dots: GraphDot[], x: number): number | null =>
  dots.length === 0
    ? null
    : dots.reduce((best, d, i) => (Math.abs(d.x - x) < Math.abs(dots[best]!.x - x) ? i : best), 0)

export interface TipTrack {
  /** Position in the set, from 1. */
  position: number
  title: string
  features: TrackFeatures
  /** E.g. that it isn't in the set yet. */
  note?: string
}
