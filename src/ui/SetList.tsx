import { useState } from 'react'
import type { TrackFeatures } from '@/analysis/feature-schema'
import type { TransitionInfo } from '@/sequencing/sequencer'
import {
  PinButton,
  RemoveButton,
  TrackCore,
  TransitionConnector,
  type Correction,
  type PreviewState,
} from '@/ui/builder-parts'
import EditableValue from '@/ui/EditableValue'
import { useDragReorder } from '@/ui/use-drag-reorder'

// The running order. Everything a DJ does to a track is on its row: drag it or type a
// new position, pin it, correct its key or BPM, or take it out.

export interface SetRow {
  id: string
  title: string
  artist?: string
  cover?: string
  features?: TrackFeatures
  /** Shown instead of key/BPM while there's no analysis. */
  status?: string
  pinned: boolean
  /** The mix into this track from the one before. */
  transition?: TransitionInfo
  canPreview: boolean
  /** The preview of the mix into this track, while it loads or plays. */
  preview?: PreviewState
}

export default function SetList({
  rows,
  highlightId,
  onMove,
  onTogglePin,
  onRemove,
  onCorrect,
  onPreview,
}: {
  rows: SetRow[]
  highlightId?: string
  onMove: (id: string, targetId: string) => void
  onTogglePin: (id: string) => void
  onRemove: (id: string) => void
  onCorrect: (id: string, correction: Correction) => void
  onPreview: (info: TransitionInfo) => void
}) {
  const [openJunction, setOpenJunction] = useState<string | null>(null)
  const order = rows.map((r) => r.id)
  const { drag, ghostRef, rowRef, handleProps, rowProps } = useDragReorder(order, onMove)
  const dragFrom = drag ? order.indexOf(drag.id) : -1

  const positionIn = (text: string) => {
    const n = Number(text)
    return Number.isInteger(n) && n >= 1 && n <= rows.length ? n : null
  }

  return (
    <>
      <ol aria-label="Set" className="rounded-xl border border-neutral-800 bg-neutral-900/95">
        {rows.map((r, i) => (
          <li key={r.id} className="border-t border-neutral-800/60 first:border-t-0">
            {r.transition && (
              <TransitionConnector
                info={r.transition}
                open={openJunction === r.id}
                onToggle={() => setOpenJunction(openJunction === r.id ? null : r.id)}
                canPreview={r.canPreview}
                onPreview={() => onPreview(r.transition!)}
                preview={r.preview}
              />
            )}
            <div
              ref={rowRef(r.id)}
              {...rowProps(r.id)}
              data-track={r.title}
              data-id={r.id}
              className={`group flex cursor-grab select-none items-center gap-2 py-2 pl-1 pr-2 transition-colors sm:gap-3 sm:pl-2 sm:pr-3 ${
                drag?.id === r.id
                  ? 'opacity-40'
                  : highlightId === r.id
                    ? 'bg-signal-500/15'
                    : r.pinned
                      ? 'bg-signal-500/5 hover:bg-signal-500/10'
                      : 'hover:bg-neutral-800/70'
              } ${
                drag && drag.to === i && drag.to !== dragFrom
                  ? drag.to > dragFrom
                    ? 'shadow-[inset_0_-2px_0_#f5a623]'
                    : 'shadow-[inset_0_2px_0_#f5a623]'
                  : ''
              }`}
            >
              <span
                {...handleProps(r.id)}
                aria-hidden
                title="Drag to move"
                className="flex h-9 w-6 shrink-0 touch-none items-center justify-center text-neutral-600 group-hover:text-neutral-400"
              >
                ⠿
              </span>
              <span className="w-6 shrink-0 text-center font-mono text-xs tabular-nums text-neutral-500">
                <EditableValue
                  value={String(i + 1)}
                  label={`Position of ${r.title}: ${i + 1}`}
                  hint="Click to type a new position"
                  parse={positionIn}
                  onSave={(n) => onMove(r.id, order[n - 1]!)}
                  inputClassName="w-full px-0"
                  numeric
                >
                  {i + 1}
                </EditableValue>
              </span>
              <TrackCore
                cover={r.cover}
                title={r.title}
                artist={r.artist}
                features={r.features}
                onCorrect={(c) => onCorrect(r.id, c)}
              />
              {!r.features && (
                <span className="shrink-0 font-mono text-xs text-neutral-500">{r.status}</span>
              )}
              <div className="flex shrink-0 items-center">
                <PinButton pinned={r.pinned} title={r.title} onToggle={() => onTogglePin(r.id)} />
                <RemoveButton
                  label={`Take ${r.title} out of the set`}
                  onClick={() => onRemove(r.id)}
                />
              </div>
            </div>
          </li>
        ))}
      </ol>
      {drag && (
        <div
          ref={ghostRef}
          className="pointer-events-none fixed left-0 top-0 z-40 max-w-60 truncate rounded-lg border border-signal-500 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-100 shadow-2xl"
          style={{ transform: 'translate(-999px, 0)' }}
        >
          <span className="mr-2 font-mono text-xs text-signal-500">{drag.to + 1}</span>
          {rows[dragFrom]?.title}
        </div>
      )}
    </>
  )
}
