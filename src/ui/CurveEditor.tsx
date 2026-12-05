import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { curveAt, type CurvePoint } from '@/sequencing/arc'
import { formatMinutes } from '@/sequencing/plan'
import { pointsToArea, pointsToLine } from './chart-utils'

// Drag the points to say how the set should develop; the dots behind show what the DJ's
// tracks can do. Pressing anywhere grabs the nearest point, so fingers needn't hit one
// exactly. Every point is also a slider for the keyboard.

const PAD = { left: 34, right: 14, top: 16, bottom: 22 }
/** Closest two points may get sideways. */
const MIN_GAP = 0.06
const TICKS = [0, 0.25, 0.5, 0.75, 1]
const KEY_STEPS: Record<string, [number, number]> = {
  ArrowUp: [0, 0.05],
  ArrowDown: [0, -0.05],
  ArrowLeft: [-0.03, 0],
  ArrowRight: [0.03, 0],
}

interface Props {
  /** Names the curve for screen readers, e.g. "Energy". */
  label: string
  points: CurvePoint[]
  /** The points only follow the tracks so far; dragging one takes over. */
  following?: boolean
  /** The tracks of the set these settings give. */
  tracks: CurvePoint[]
  /** Values at the bottom and top of the chart. */
  low: number
  high: number
  lowLabel: string
  highLabel: string
  /** Length of the set, for the time axis. */
  minutes?: number
  format: (y: number) => string
  /** Show the value next to the point while dragging it. */
  showValue?: boolean
  onChange: (points: CurvePoint[]) => void
  onDrawing: (drawing: boolean) => void
}

export default function CurveEditor({
  label,
  points,
  following = false,
  tracks,
  low,
  high,
  lowLabel,
  highLabel,
  minutes,
  format,
  showValue = false,
  onChange,
  onDrawing,
}: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 640, height: 176 })
  const [active, setActive] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (el.clientWidth > 0) setSize({ width: el.clientWidth, height: el.clientHeight })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const width = size.width - PAD.left - PAD.right
  const height = size.height - PAD.top - PAD.bottom
  const floor = PAD.top + height
  const toX = (x: number) => PAD.left + x * width
  const toY = (y: number) =>
    PAD.top + (1 - Math.min(1, Math.max(0, (y - low) / (high - low)))) * height

  const curve = curveAt(points)
  const line = Array.from({ length: 61 }, (_, i): [number, number] => [
    toX(i / 60),
    toY(curve(i / 60)),
  ])
  const dots = tracks.map((p): [number, number] => [toX(p.x), toY(p.y)])

  const place = (i: number, x: number, y: number) => {
    const last = points.length - 1
    const min = i === 0 ? 0 : points[i - 1]!.x + MIN_GAP
    const max = i === last ? 1 : points[i + 1]!.x - MIN_GAP
    const at = {
      x: i === 0 ? 0 : i === last ? 1 : Math.min(max, Math.max(min, x)),
      y: Math.min(high, Math.max(low, y)),
    }
    onChange(points.map((p, k) => (k === i ? at : p)))
  }

  const under = (e: PointerEvent) => {
    const rect = box.current!.getBoundingClientRect()
    return {
      x: (e.clientX - rect.left - PAD.left) / width,
      y: low + (1 - (e.clientY - rect.top - PAD.top) / height) * (high - low),
    }
  }
  const press = (e: PointerEvent) => {
    if (e.button !== 0) return
    const { x, y } = under(e)
    const i = points.reduce(
      (best, p, k) => (Math.abs(p.x - x) < Math.abs(points[best]!.x - x) ? k : best),
      0,
    )
    e.currentTarget.setPointerCapture(e.pointerId)
    setActive(i)
    onDrawing(true)
    place(i, x, y)
  }
  const drag = (e: PointerEvent) => {
    if (active === null) return
    const { x, y } = under(e)
    place(active, x, y)
  }
  const release = () => {
    if (active === null) return
    setActive(null)
    onDrawing(false)
  }
  const nudge = (i: number) => (e: KeyboardEvent) => {
    const step = KEY_STEPS[e.key]
    if (!step) return
    e.preventDefault()
    place(i, points[i]!.x + step[0], points[i]!.y + step[1] * (high - low))
  }

  const held = active === null ? undefined : points[active]
  return (
    <div
      ref={box}
      onPointerDown={press}
      onPointerMove={drag}
      onPointerUp={release}
      onPointerCancel={release}
      className="relative h-40 w-full cursor-grab touch-none select-none rounded-lg border border-neutral-800 bg-neutral-950/60 active:cursor-grabbing sm:h-44"
    >
      <svg width={size.width} height={size.height} className="block" fontSize="10" aria-hidden>
        {TICKS.map((t) => (
          <line key={t} x1={toX(t)} x2={toX(t)} y1={PAD.top} y2={floor} stroke="#262626" />
        ))}
        {TICKS.map((t) => (
          <text
            key={t}
            x={toX(t)}
            y={size.height - 7}
            fill="#8a8a8a"
            textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}
          >
            {t === 0 ? 'Start' : minutes ? formatMinutes(t * minutes) : t === 1 ? 'End' : ''}
          </text>
        ))}
        <text x={8} y={PAD.top + 8} fill="#8a8a8a">
          {highLabel}
        </text>
        <text x={8} y={floor} fill="#8a8a8a">
          {lowLabel}
        </text>
        {dots.length > 0 && (
          <>
            <path d={pointsToArea(dots, floor)} fill="rgba(245,166,35,0.08)" />
            <path
              d={pointsToLine(dots)}
              fill="none"
              stroke="#f5a623"
              strokeOpacity={0.55}
              strokeWidth={1.5}
              strokeLinejoin="round"
            />
            {dots.map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r={dots.length > 40 ? 1.8 : 2.6} fill="#f5a623" />
            ))}
          </>
        )}
        <path
          d={pointsToLine(line)}
          fill="none"
          stroke={following ? '#737373' : '#818cf8'}
          strokeWidth={2.5}
          strokeDasharray={following ? '4 5' : undefined}
          strokeLinecap="round"
        />
      </svg>
      {points.map((p, i) => (
        <button
          key={i}
          type="button"
          role="slider"
          aria-label={`${label}, point ${i + 1} of ${points.length}`}
          aria-valuemin={low}
          aria-valuemax={high}
          aria-valuenow={Math.round(p.y * 100) / 100}
          aria-valuetext={format(p.y)}
          onKeyDown={nudge(i)}
          className={`absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 outline-offset-2 transition-transform focus-visible:outline-2 focus-visible:outline-indigo-300 ${
            following ? 'border-neutral-500 bg-neutral-900' : 'border-indigo-300 bg-indigo-500'
          } ${active === i ? 'scale-135' : ''}`}
          style={{ left: toX(p.x), top: toY(p.y) }}
        />
      ))}
      {held && showValue && (
        <span
          className="pointer-events-none absolute -translate-x-1/2 whitespace-nowrap rounded bg-indigo-500 px-1.5 py-0.5 font-mono text-[11px] text-white"
          style={{
            left: Math.min(size.width - 34, Math.max(34, toX(held.x))),
            top: toY(held.y) > 44 ? toY(held.y) - 34 : toY(held.y) + 16,
          }}
        >
          {format(held.y)}
        </span>
      )}
    </div>
  )
}
