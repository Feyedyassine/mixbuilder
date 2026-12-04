import { useState, type ReactNode } from 'react'
import type { TrackFeatures } from '@/analysis/feature-schema'
import type { TransitionInfo } from '@/sequencing/sequencer'
import { KeyChip, SectionWaveform, TrackCover } from '@/ui/track-visuals'

// Building blocks for the builder's track lists: the shared row content, the
// junction between two tracks, and the small menus and buttons on a row.

export function TrackCore({
  cover,
  title,
  artist,
  features,
  misfit,
}: {
  cover?: string
  title: string
  artist?: string
  features?: TrackFeatures
  misfit?: string
}) {
  return (
    <>
      {/* Phones need the width for the title. */}
      <span className="hidden shrink-0 sm:block">
        <TrackCover cover={cover} camelot={features?.key.camelot ?? ''} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm text-neutral-100">{title}</span>
          {misfit && (
            <span className="shrink-0 text-signal-500" title={misfit}>
              ▲
            </span>
          )}
        </div>
        {artist && <div className="truncate text-xs text-neutral-500">{artist}</div>}
      </div>
      {features && (
        <>
          <div className="hidden sm:block">
            <SectionWaveform track={features} width={150} height={28} />
          </div>
          <KeyChip camelot={features.key.camelot} musicalKey={features.key.key} />
          <span className="shrink-0 text-right font-mono text-sm tabular-nums text-neutral-300 sm:w-11">
            {features.tempo.bpm.toFixed(0)}
            <span className="ml-0.5 hidden text-[9px] text-neutral-600 sm:inline">bpm</span>
          </span>
        </>
      )}
    </>
  )
}

export function TransitionConnector({
  info,
  open,
  onToggle,
  canPreview,
  onPreview,
}: {
  info: TransitionInfo
  open: boolean
  onToggle: () => void
  canPreview: boolean
  onPreview: () => void
}) {
  const pct = Math.round(info.score.total * 100)
  const color =
    info.score.total >= 0.75 ? '#34d399' : info.score.total >= 0.5 ? '#f5a623' : '#f87171'
  return (
    <div className="bg-neutral-950/40">
      <div className="flex items-center gap-2 px-3 py-1 pl-10 text-xs text-neutral-500">
        <span className="text-neutral-700">↓</span>
        <span className="font-mono tabular-nums" style={{ color }}>
          {pct}%
        </span>
        {info.warnings.map((w) => (
          <span
            key={w}
            className="rounded bg-signal-500/10 px-1.5 py-0.5 text-[11px] text-signal-500"
          >
            {w}
          </span>
        ))}
        {canPreview && !open && (
          <button
            onClick={onPreview}
            className="text-neutral-500 hover:text-neutral-200"
            title="Hear the outro → intro blend"
          >
            ▶
          </button>
        )}
        <button onClick={onToggle} className="ml-auto text-neutral-600 hover:text-neutral-300">
          {open ? 'hide' : 'details'}
        </button>
      </div>
      {open && (
        <div className="flex items-center gap-4 px-3 pb-3 pl-10">
          <div className="grid flex-1 grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-neutral-400">
            {info.score.terms
              .filter((term) => term.available)
              .map((term) => (
                <div key={term.term} className="contents">
                  <span className="font-mono tabular-nums text-neutral-500">
                    {Math.round(term.score * 100)}%
                  </span>
                  <span>{term.note}</span>
                </div>
              ))}
          </div>
          {canPreview && (
            <button
              onClick={onPreview}
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-signal-500 text-neutral-950 shadow-lg transition hover:scale-105 hover:bg-signal-400"
              title="Hear the outro → intro blend"
              aria-label="Preview transition"
            >
              <svg viewBox="0 0 24 24" className="ml-0.5 h-6 w-6" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function OverrideEditor({
  bpm,
  camelot,
  onSave,
  onCancel,
}: {
  bpm: number
  camelot: string
  onSave: (bpm: string, camelot: string) => void
  onCancel: () => void
}) {
  const [b, setB] = useState(String(Math.round(bpm)))
  const [k, setK] = useState(camelot)
  const field =
    'w-16 rounded border border-neutral-800 bg-neutral-900 px-2 py-1 text-xs outline-none focus:border-neutral-600'
  return (
    <div className="flex items-center gap-2 border-t border-neutral-800/60 bg-neutral-950/60 px-3 py-2 text-xs">
      <span className="text-neutral-500">Correct</span>
      <input value={b} onChange={(e) => setB(e.target.value)} className={field} aria-label="BPM" />
      <input value={k} onChange={(e) => setK(e.target.value)} className={field} aria-label="Key" />
      <button
        className="rounded bg-signal-500 px-2 py-1 font-medium text-neutral-950 hover:bg-signal-400"
        onClick={() => onSave(b, k)}
      >
        Save
      </button>
      <button
        className="rounded px-2 py-1 text-neutral-400 hover:text-neutral-100"
        onClick={onCancel}
      >
        Cancel
      </button>
    </div>
  )
}

export function RowMenu({
  label,
  open,
  onOpenToggle,
  onClose,
  children,
}: {
  label: string
  open: boolean
  onOpenToggle: () => void
  onClose: () => void
  children: ReactNode
}) {
  return (
    <div className="relative shrink-0">
      <button
        className="rounded px-1.5 py-1 text-neutral-500 opacity-60 transition hover:bg-neutral-800 hover:text-neutral-200 group-hover:opacity-100"
        onClick={onOpenToggle}
        aria-label={label}
        aria-expanded={open}
      >
        ⋯
      </button>
      {open && (
        <Popover onClose={onClose} width="w-44">
          {children}
        </Popover>
      )}
    </div>
  )
}

/**
 * Holds a track in place through rebuilds. Always visible when on; otherwise it
 * appears on hover/focus, and phones use the row menu instead.
 */
export function LockButton({
  locked,
  title,
  onToggle,
}: {
  locked: boolean
  title: string
  onToggle: () => void
}) {
  return (
    <button
      onClick={onToggle}
      aria-pressed={locked}
      aria-label={locked ? `Unlock ${title}` : `Lock ${title} in place`}
      title={locked ? 'Locked: rebuilding keeps it here' : 'Lock in place'}
      className={`shrink-0 rounded p-1 transition hover:bg-neutral-800 ${
        locked
          ? 'text-signal-500'
          : 'hidden text-neutral-500 opacity-0 hover:text-neutral-200 focus-visible:opacity-100 group-hover:opacity-100 sm:block'
      }`}
    >
      <svg
        viewBox="0 0 24 24"
        className="h-4 w-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <rect x="5" y="11" width="14" height="9" rx="2" />
        <path d={locked ? 'M8 11V8a4 4 0 0 1 8 0v3' : 'M8 11V8a4 4 0 0 1 7.5-2'} />
      </svg>
    </button>
  )
}

export function HistoryButton({
  kind,
  onClick,
  disabled,
}: {
  kind: 'undo' | 'redo'
  onClick: () => void
  disabled: boolean
}) {
  const undo = kind === 'undo'
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={undo ? 'Undo' : 'Redo'}
      title={undo ? 'Undo (Ctrl+Z)' : 'Redo (Ctrl+Shift+Z)'}
      className="rounded-lg border border-neutral-800 p-2 text-neutral-300 transition hover:border-neutral-600 hover:text-neutral-100 disabled:opacity-30"
    >
      <svg
        viewBox="0 0 24 24"
        className={`h-4 w-4 ${undo ? '' : '-scale-x-100'}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M9 14 4 9l5-5" />
        <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
      </svg>
    </button>
  )
}

export function Pill({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 rounded bg-signal-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-signal-500">
      {children}
    </span>
  )
}

export function Popover({
  onClose,
  width,
  sheet = false,
  children,
}: {
  onClose: () => void
  width: string
  /** Wide panels: a bottom sheet on phones, where an anchored one runs off-screen. */
  sheet?: boolean
  children: ReactNode
}) {
  return (
    <>
      <div className="fixed inset-0 z-20" onClick={onClose} />
      <div
        className={`${
          sheet
            ? 'fixed inset-x-3 bottom-3 sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0'
            : 'absolute right-0'
        } z-30 mt-1 ${width} rounded-lg border border-neutral-800 bg-neutral-900 p-1 shadow-xl`}
      >
        {children}
      </div>
    </>
  )
}

export function MenuItem({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center rounded px-2 py-1.5 text-left text-sm text-neutral-300 hover:bg-neutral-800"
    >
      {children}
    </button>
  )
}
