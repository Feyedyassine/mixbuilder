import { type ReactNode } from 'react'
import { parseKeyInput } from '@/analysis/camelot'
import type { TrackFeatures } from '@/analysis/feature-schema'
import type { TransitionInfo } from '@/sequencing/sequencer'
import EditableValue from '@/ui/EditableValue'
import { EnergyValue, KeyChip, SectionWaveform, TrackCover } from '@/ui/track-visuals'

// Building blocks for the builder's track lists: the shared row content, the
// junction between two tracks, and the small buttons on a row.

/** A BPM and/or Camelot key the DJ typed in. */
export interface Correction {
  bpm?: number
  camelot?: string
}

const parseBpm = (text: string) => {
  const n = Number(text.trim().replace(',', '.'))
  return n >= 40 && n <= 250 ? Math.round(n * 10) / 10 : null
}

/**
 * Cover, title, artist, key, BPM and energy. With `onCorrect`, key and BPM can be clicked and
 * retyped. Phones put the values and the artist under the title, so the title gets the width.
 */
export function TrackCore({
  cover,
  title,
  artist,
  features,
  misfit,
  badge,
  onCorrect,
}: {
  cover?: string
  title: string
  artist?: string
  features?: TrackFeatures
  misfit?: string
  /** Short tag next to the title, e.g. "New". */
  badge?: string
  onCorrect?: (correction: Correction) => void
}) {
  const key = features && (
    <KeyChip camelot={features.key.camelot} musicalKey={onCorrect ? undefined : features.key.key} />
  )
  const bpm = features && (
    <span className="font-mono text-xs tabular-nums text-neutral-300 sm:text-sm">
      {features.tempo.bpm.toFixed(0)}
      <span className="ml-0.5 text-[9px] text-neutral-600">bpm</span>
    </span>
  )
  return (
    <>
      <span className="hidden shrink-0 sm:block">
        <TrackCover cover={cover} camelot={features?.key.camelot ?? ''} />
      </span>
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
        <div className="min-w-0 sm:flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm text-neutral-100">{title}</span>
            {badge && <Pill>{badge}</Pill>}
            {misfit && (
              <span className="shrink-0 text-signal-500" title={misfit}>
                ▲
              </span>
            )}
          </div>
          {artist && (
            <div
              className={`truncate text-xs text-neutral-500 ${features ? 'hidden sm:block' : ''}`}
            >
              {artist}
            </div>
          )}
        </div>
        {features && (
          <div className="mt-0.5 flex items-center gap-x-2 gap-y-1 max-[374px]:flex-wrap sm:mt-0 sm:gap-3">
            <div className="hidden sm:block">
              <SectionWaveform track={features} width={150} height={28} />
            </div>
            {onCorrect ? (
              <>
                <EditableValue
                  value={features.key.camelot}
                  label={`Correct key of ${title}`}
                  hint="Wrong key? Click to correct it"
                  parse={parseKeyInput}
                  onSave={(camelot) => onCorrect({ camelot })}
                  inputClassName="w-14"
                >
                  {key}
                </EditableValue>
                <EditableValue
                  value={String(Math.round(features.tempo.bpm * 10) / 10)}
                  label={`Correct BPM of ${title}`}
                  hint="Wrong BPM? Click to correct it"
                  parse={parseBpm}
                  onSave={(n) => onCorrect({ bpm: n })}
                  inputClassName="w-16"
                  numeric
                >
                  {bpm}
                </EditableValue>
              </>
            ) : (
              <>
                {key}
                {bpm}
              </>
            )}
            <span className="sm:w-14">
              <EnergyValue features={features} />
            </span>
            {artist && (
              <span className="min-w-0 truncate text-xs text-neutral-500 sm:hidden">{artist}</span>
            )}
          </div>
        )}
      </div>
    </>
  )
}

/** A preview being prepared or played, and for how long it plays. */
export interface PreviewState {
  phase: 'loading' | 'playing'
  seconds?: number
}

function PreviewIcon({ state }: { state?: PreviewState }) {
  if (!state) return <path d="M8 5v14l11-7z" />
  return <rect x="6" y="6" width="12" height="12" rx="1.5" />
}

export function TransitionConnector({
  info,
  open,
  onToggle,
  canPreview,
  onPreview,
  preview,
}: {
  info: TransitionInfo
  open: boolean
  onToggle: () => void
  canPreview: boolean
  /** Starts the preview, or stops it while it plays. */
  onPreview: () => void
  preview?: PreviewState
}) {
  const label = preview ? 'Stop preview' : 'Preview transition'
  const pct = Math.round(info.score.total * 100)
  const color =
    info.score.total >= 0.75 ? '#34d399' : info.score.total >= 0.5 ? '#f5a623' : '#f87171'
  return (
    <div className="relative bg-neutral-950/40">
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
            aria-label={label}
            aria-pressed={!!preview}
            title={preview ? 'Stop' : 'Hear the mix, in time'}
            className={`-my-1 rounded p-1 transition ${
              preview ? 'text-signal-500' : 'text-neutral-500 hover:text-neutral-200'
            } ${preview?.phase === 'loading' ? 'animate-pulse' : ''}`}
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor" aria-hidden>
              <PreviewIcon state={preview} />
            </svg>
          </button>
        )}
        <button onClick={onToggle} className="ml-auto text-neutral-600 hover:text-neutral-300">
          {open ? 'hide' : 'details'}
        </button>
      </div>
      {preview?.phase === 'playing' && preview.seconds && (
        <span
          aria-hidden
          className="preview-progress absolute bottom-0 left-0 h-0.5 bg-signal-500"
          style={{ animationDuration: `${preview.seconds}s` }}
        />
      )}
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
              aria-label={label}
              aria-pressed={!!preview}
              title={preview ? 'Stop' : 'Hear the mix, in time'}
              className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-signal-500 text-neutral-950 shadow-lg transition hover:scale-105 hover:bg-signal-400 ${
                preview?.phase === 'loading' ? 'animate-pulse' : ''
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                className={`h-6 w-6 ${preview ? '' : 'ml-0.5'}`}
                fill="currentColor"
                aria-hidden
              >
                <PreviewIcon state={preview} />
              </svg>
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/** Keeps a track where it is when the set is rebuilt. Always visible. */
export function PinButton({
  pinned,
  title,
  onToggle,
}: {
  pinned: boolean
  title: string
  onToggle: () => void
}) {
  return (
    <button
      onClick={onToggle}
      aria-pressed={pinned}
      aria-label={pinned ? `Unpin ${title}` : `Pin ${title} here`}
      title={pinned ? 'Pinned: Rebuild keeps it here' : 'Pin here, so Rebuild keeps it in place'}
      className={`rounded p-1.5 transition hover:bg-neutral-800 ${
        pinned ? 'text-signal-500' : 'text-neutral-600 hover:text-neutral-200'
      }`}
    >
      <svg
        viewBox="0 0 24 24"
        className="h-4.5 w-4.5"
        fill={pinned ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M9 4h6l-.8 6.2 3.3 2.9V15H6.5v-1.9l3.3-2.9z" />
        <path d="M12 15v5.5" fill="none" />
      </svg>
    </button>
  )
}

export function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className="rounded p-1.5 text-neutral-600 transition hover:bg-neutral-800 hover:text-neutral-200"
    >
      <svg
        viewBox="0 0 24 24"
        className="h-4.5 w-4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      >
        <path d="M7 7l10 10M17 7 7 17" />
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
