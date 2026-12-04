import type { TrackFeatures } from '@/analysis/feature-schema'
import { TrackCore, type Correction } from '@/ui/builder-parts'
import { ui } from '@/ui/styles'

// Everything that isn't in the set, always visible under it: tracks the DJ took out and
// tracks added after the build. Nothing here is used until it's added.

export interface BenchRow {
  id: string
  title: string
  artist?: string
  cover?: string
  features?: TrackFeatures
  /** Shown instead of Add while the track can't be used. */
  status?: string
  isNew: boolean
}

export default function BenchList({
  rows,
  onAdd,
  onCorrect,
}: {
  rows: BenchRow[]
  /** Put tracks where they fit best. */
  onAdd: (ids: string[]) => void
  onCorrect: (id: string, correction: Correction) => void
}) {
  const ready = rows.filter((r) => r.features).map((r) => r.id)

  return (
    <section aria-label="Not in this set" className="mt-5">
      <div className="mb-2 flex items-center gap-x-3 px-1">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-neutral-200">
            Not in this set{' '}
            <span className="ml-1 font-mono text-xs font-normal text-neutral-500">
              {rows.length}
            </span>
          </h2>
          <p className="text-xs text-neutral-500">Add puts a track where it fits best.</p>
        </div>
        {ready.length > 1 && (
          <button className={ui.ghost} onClick={() => onAdd(ready)}>
            Add all {ready.length}
          </button>
        )}
      </div>
      <ol className="rounded-xl border border-neutral-800 bg-neutral-900/70">
        {rows.map((r) => (
          <li
            key={r.id}
            className="group flex items-center gap-2 border-t border-neutral-800/60 px-3 py-2 first:border-t-0 sm:gap-3"
          >
            <TrackCore
              cover={r.cover}
              title={r.title}
              artist={r.artist}
              features={r.features}
              badge={r.isNew ? 'New' : undefined}
              onCorrect={(c) => onCorrect(r.id, c)}
            />
            {r.features ? (
              <button
                className={ui.ghost}
                onClick={() => onAdd([r.id])}
                aria-label={`Add ${r.title} to the set`}
              >
                Add
              </button>
            ) : (
              <span className="shrink-0 font-mono text-xs text-neutral-500">{r.status}</span>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}
