import { useEffect, useRef, useState } from 'react'
import {
  ARC_CURVES,
  ARC_LABELS,
  curveAt,
  evenly,
  type ArcName,
  type CurvePoint,
} from '@/sequencing/arc'
import { energyLabel, formatMinutes, type SetPlan } from '@/sequencing/plan'
import { HistoryButton } from '@/ui/builder-parts'
import { linePath } from '@/ui/chart-utils'
import CurveEditor from '@/ui/CurveEditor'
import type { TipTrack } from '@/ui/graph-tools'
import {
  straysFrom,
  tempoJumps,
  trendOf,
  type BpmRange,
  type PlanPreview,
  type SetDot,
} from '@/ui/plan-preview'
import { ui } from '@/ui/styles'

// The builder's controls, always in reach at the bottom of the screen: one slim row, with
// a panel that slides open to shape the set (energy and BPM curves, length, keys).

const LENGTH_STEP = 15
const MAX_LENGTH = 12 * 60
const DEFAULT_LENGTH = 90

const chip = (on: boolean) =>
  `flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
    on
      ? 'border-indigo-500 bg-indigo-950/50 text-indigo-200'
      : 'border-neutral-800 text-neutral-400 hover:border-neutral-600 hover:text-neutral-200'
  }`

/** A curve at icon size. */
function MiniCurve({ points, on }: { points: CurvePoint[]; on: boolean }) {
  const curve = curveAt(points)
  return (
    <svg
      viewBox="-1 -2 42 20"
      className="hidden h-4 w-9 shrink-0 sm:block"
      preserveAspectRatio="none"
      aria-hidden
    >
      <path
        d={linePath(
          Array.from({ length: 21 }, (_, i) => curve(i / 20)),
          40,
          16,
        )}
        fill="none"
        stroke={on ? '#a5b4fc' : '#737373'}
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

interface PanelProps {
  plan: SetPlan
  onPlan: (plan: SetPlan) => void
  onDrawing: (drawing: boolean) => void
  /** The set this plan gives. Null while there's nothing to build from. */
  preview: PlanPreview | null
  /** The track behind a dot, for its label. */
  trackAt: (dot: SetDot, i: number) => TipTrack
  bpmRange: BpmRange
  /** How long all available tracks play. */
  available: number
  /** Drop changes that haven't been built. */
  onCancel?: () => void
  onStartOver?: () => void
}

function PlanPanel({
  plan,
  onPlan,
  onDrawing,
  preview,
  trackAt,
  bpmRange,
  available,
  onCancel,
  onStartOver,
}: PanelProps) {
  const [tab, setTab] = useState<'energy' | 'bpm'>('energy')
  const { low, high } = bpmRange
  const bpmAt = (...shares: number[]) => evenly(...shares.map((s) => low + s * (high - low)))
  const auto = tab === 'bpm' && !plan.bpm

  // The tracks on the graph, with those that stand out marked.
  const dots = preview?.dots ?? []
  const line = dots.map((d) => ({ x: d.x, y: tab === 'energy' ? d.energy : d.bpm }))
  const odd =
    tab === 'energy'
      ? straysFrom(line, plan.energy)
      : plan.bpm
        ? straysFrom(line, plan.bpm, high - low)
        : tempoJumps(dots.map((d) => d.bpm))
  const tracks = line.map((p, i) => ({ ...p, odd: odd[i]! }))
  const oddCount = odd.filter(Boolean).length

  // Suggest a length the DJ has the music for.
  const suggested =
    available > 0 && available < DEFAULT_LENGTH
      ? Math.max(LENGTH_STEP, Math.floor(available / LENGTH_STEP) * LENGTH_STEP)
      : DEFAULT_LENGTH
  const length = plan.minutes ?? suggested
  const changeLength = (by: number) =>
    onPlan({
      ...plan,
      minutes: Math.min(MAX_LENGTH, Math.max(LENGTH_STEP, length + by)),
    })

  return (
    <div className="p-3 pb-1 sm:p-4 sm:pb-1">
      <div className="mb-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div
          role="tablist"
          aria-label="Curve"
          className="flex rounded-lg border border-neutral-800 p-0.5 text-sm"
        >
          {(['energy', 'bpm'] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`rounded-md px-3 py-1 transition ${
                tab === t
                  ? 'bg-neutral-800 text-neutral-100'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              {t === 'energy' ? 'Energy' : 'BPM'}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5 sm:ml-auto">
          {tab === 'energy'
            ? (Object.keys(ARC_CURVES) as ArcName[]).map((arc) => (
                <button
                  key={arc}
                  aria-pressed={plan.arc === arc}
                  className={chip(plan.arc === arc)}
                  onClick={() => onPlan({ ...plan, arc, energy: ARC_CURVES[arc] })}
                >
                  <MiniCurve points={ARC_CURVES[arc]} on={plan.arc === arc} />
                  {ARC_LABELS[arc]}
                </button>
              ))
            : (
                [
                  ['auto', 'Auto', null],
                  ['steady', 'Steady', bpmAt(0.5, 0.5, 0.5, 0.5, 0.5)],
                  ['climb', 'Climb', bpmAt(0.15, 0.32, 0.5, 0.68, 0.85)],
                ] as const
              ).map(([tempo, name, bpm]) => (
                <button
                  key={tempo}
                  aria-pressed={plan.tempo === tempo}
                  className={chip(plan.tempo === tempo)}
                  onClick={() => onPlan({ ...plan, tempo, bpm })}
                >
                  {name}
                </button>
              ))}
        </div>
      </div>

      {tab === 'energy' ? (
        <CurveEditor
          key="energy"
          label="Energy"
          points={plan.energy}
          tracks={tracks}
          trackAt={(i) => trackAt(dots[i]!, i)}
          low={0}
          high={1}
          lowLabel="Low"
          highLabel="High"
          minutes={preview?.minutes}
          format={(y) => `${Math.round(y * 100)}%`}
          onChange={(energy) => onPlan({ ...plan, arc: 'custom', energy })}
          onDrawing={onDrawing}
        />
      ) : (
        <CurveEditor
          key="bpm"
          label="BPM"
          points={plan.bpm ?? (preview ? trendOf(line) : bpmAt(0.5, 0.5, 0.5, 0.5, 0.5))}
          following={auto}
          tracks={tracks}
          trackAt={(i) => trackAt(dots[i]!, i)}
          low={low}
          high={high}
          lowLabel={String(low)}
          highLabel={String(high)}
          minutes={preview?.minutes}
          format={(y) => `${Math.round(y)} BPM`}
          showValue
          onChange={(bpm) => onPlan({ ...plan, tempo: 'custom', bpm })}
          onDrawing={onDrawing}
        />
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-neutral-400">
        <span className="flex items-center gap-1.5">
          <i className={`h-0.5 w-4 rounded ${auto ? 'bg-neutral-500' : 'bg-indigo-400'}`} />
          {auto ? 'Auto: drag to take over' : 'What you want'}
        </span>
        <span className="flex items-center gap-1.5">
          <i className="h-1.5 w-1.5 rounded-full bg-signal-500" />
          What your tracks give
        </span>
        {oddCount > 0 && (
          <span className="flex items-center gap-1.5">
            <i className="h-1.5 w-1.5 rounded-full bg-red-400" />
            {oddCount} {auto ? (oddCount === 1 ? 'big jump' : 'big jumps') : 'off your curve'}
          </span>
        )}
        {preview && (
          <span className="tabular-nums sm:ml-auto">
            {dots.length} tracks · {formatMinutes(preview.minutes)} ·{' '}
            {Math.round(preview.inKey * 100)}% in key · biggest jump {preview.biggestJump} BPM
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2.5 border-t border-neutral-800 pt-3 text-sm">
        <div role="group" aria-label="Length" className="flex items-center gap-2">
          <span className="text-neutral-400">Length</span>
          <div
            className={`flex items-center rounded-lg border ${
              plan.minutes === null
                ? 'border-neutral-800 text-neutral-500'
                : 'border-neutral-700 text-neutral-100'
            }`}
          >
            <button
              aria-label="15 minutes shorter"
              onClick={() => changeLength(-LENGTH_STEP)}
              className="px-2.5 py-1 text-neutral-400 hover:text-neutral-100"
            >
              −
            </button>
            <button
              aria-pressed={plan.minutes !== null}
              onClick={() => changeLength(0)}
              className="w-14 text-center text-xs tabular-nums"
            >
              {formatMinutes(length)}
            </button>
            <button
              aria-label="15 minutes longer"
              onClick={() => changeLength(LENGTH_STEP)}
              className="px-2.5 py-1 text-neutral-400 hover:text-neutral-100"
            >
              +
            </button>
          </div>
          <button
            aria-pressed={plan.minutes === null}
            className={chip(plan.minutes === null)}
            onClick={() => onPlan({ ...plan, minutes: null })}
          >
            All tracks
          </button>
        </div>
        <button
          role="switch"
          aria-checked={plan.matchKeys}
          onClick={() => onPlan({ ...plan, matchKeys: !plan.matchKeys })}
          className="flex items-center gap-2 text-neutral-400"
        >
          Match keys
          <span
            className={`flex h-5 w-9 items-center rounded-full p-0.5 transition ${
              plan.matchKeys ? 'bg-indigo-500' : 'bg-neutral-700'
            }`}
          >
            <i
              className={`h-4 w-4 rounded-full bg-white transition ${
                plan.matchKeys ? 'translate-x-4' : ''
              }`}
            />
          </span>
        </button>
        {(onCancel ?? onStartOver) && (
          <button
            className="ml-auto text-xs text-neutral-500 transition hover:text-neutral-200"
            onClick={onCancel ?? onStartOver}
            title={onCancel ? undefined : 'Back to all your tracks, to build from scratch'}
          >
            {onCancel ? 'Cancel changes' : 'Start over'}
          </button>
        )}
      </div>
    </div>
  )
}

export default function BuilderBar({
  open,
  onToggle,
  onAdd,
  onAddFolder,
  busy,
  status,
  history,
  build,
  ...panel
}: PanelProps & {
  open: boolean
  onToggle: () => void
  onAdd: () => void
  /** Where the browser can pick a whole folder. */
  onAddFolder?: () => void
  busy: boolean
  /** Progress of adding tracks. */
  status: string | null
  history: { canUndo: boolean; canRedo: boolean; step: (kind: 'undo' | 'redo') => void }
  build: {
    label: string
    onClick: () => void
    disabled: boolean
    title?: string
    /** The plan changed since the last build. */
    due: boolean
  }
}) {
  const { plan } = panel
  const length = plan.minutes === null ? 'All tracks' : formatMinutes(plan.minutes)
  const bar = useRef<HTMLDivElement>(null)

  // Messages, the cookie question and dragging near the edge need to stay clear of the bar.
  useEffect(() => {
    const el = bar.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const root = document.documentElement.style
    const observer = new ResizeObserver(() =>
      root.setProperty('--builder-bar', `${el.offsetHeight}px`),
    )
    observer.observe(el)
    return () => {
      observer.disconnect()
      root.removeProperty('--builder-bar')
    }
  }, [])

  return (
    <div
      ref={bar}
      className="sticky bottom-0 z-10 -mx-4 mt-auto pt-6 sm:mx-0 sm:pb-3"
      style={{ pointerEvents: 'none' }}
    >
      <section
        aria-label="Build controls"
        className="pointer-events-auto rounded-t-2xl border border-b-0 border-neutral-700/80 bg-neutral-900/[0.98] shadow-[0_-12px_40px_rgba(0,0,0,0.55)] backdrop-blur-md sm:rounded-2xl sm:border-b"
      >
        <div
          id="plan-panel"
          inert={!open}
          className={`grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${
            open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
          }`}
        >
          <div className="overflow-hidden">
            <PlanPanel {...panel} />
          </div>
        </div>
        {status && (
          <p
            className={`px-4 pt-2.5 font-mono text-xs ${
              status.startsWith('analyzing') ? 'animate-pulse text-purple-400' : 'text-signal-500'
            }`}
          >
            {status}
          </p>
        )}
        <div className="flex items-center gap-2 p-2.5 sm:px-4 sm:py-3">
          <button
            className={`${ui.ghost} max-sm:px-2.5`}
            onClick={onAdd}
            disabled={busy}
            aria-label="Add tracks"
          >
            +<span className="hidden sm:inline"> Add tracks</span>
          </button>
          {onAddFolder && (
            <button
              className={`${ui.ghost} hidden sm:block`}
              onClick={onAddFolder}
              disabled={busy}
              aria-label="Add folder"
            >
              Folder
            </button>
          )}
          <button
            onClick={onToggle}
            aria-expanded={open}
            aria-controls="plan-panel"
            aria-label={`Shape the set: ${energyLabel(plan)}, ${length}`}
            className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-sm transition sm:mx-1 sm:flex-none ${
              open
                ? 'border-indigo-500 bg-indigo-950/40 text-indigo-200'
                : 'border-neutral-800 text-neutral-200 hover:border-neutral-600'
            }`}
          >
            <MiniCurve points={plan.energy} on />
            <span className="min-w-0 truncate">
              {energyLabel(plan)}
              <span className="text-neutral-500">
                {' · '}
                {length}
              </span>
            </span>
            <span
              className={`ml-auto text-[10px] transition-transform ${open ? 'rotate-180' : ''}`}
              aria-hidden
            >
              ▲
            </span>
          </button>
          {(history.canUndo || history.canRedo) && (
            <div className="flex items-center gap-1.5 sm:ml-auto">
              <HistoryButton
                kind="undo"
                onClick={() => history.step('undo')}
                disabled={!history.canUndo}
              />
              <span className={history.canRedo ? '' : 'hidden sm:inline'}>
                <HistoryButton
                  kind="redo"
                  onClick={() => history.step('redo')}
                  disabled={!history.canRedo}
                />
              </span>
            </div>
          )}
          <button
            className={`${ui.build} max-sm:px-3 ${
              history.canUndo || history.canRedo ? '' : 'sm:ml-auto'
            } ${build.due ? 'ring-2 ring-signal-400 ring-offset-2 ring-offset-neutral-900' : ''}`}
            onClick={build.onClick}
            disabled={build.disabled}
            title={build.title}
          >
            {build.label}
          </button>
        </div>
      </section>
    </div>
  )
}
