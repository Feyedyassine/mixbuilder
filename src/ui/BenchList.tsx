import { useState } from 'react'
import type { TrackFeatures } from '@/analysis/feature-schema'
import { MenuItem, Pill, RowMenu, TrackCore } from '@/ui/builder-parts'
import { ui } from '@/ui/styles'

// Everything that isn't in the set, always visible under it: tracks the DJ took out
// (benched) and tracks added after the build (new — the next rebuild may use them).

export interface BenchRow {
  id: string
  title: string
  artist?: string
  cover?: string
  features?: TrackFeatures
  status: 'ready' | 'analyzing' | 'failed' | 'unavailable'
  isNew: boolean
}

const STATUS_TEXT = {
  analyzing: 'analyzing…',
  failed: 'couldn’t analyze',
  unavailable: 'add the file again',
}

export default function BenchList({
  rows,
  onAdd,
  onSetAside,
  onInclude,
}: {
  rows: BenchRow[]
  /** Put the track where it fits best. */
  onAdd: (id: string) => void
  /** Keep a new track out of the next rebuild. */
  onSetAside: (id: string) => void
  /** Let the next rebuild use a benched track. */
  onInclude: (id: string) => void
}) {
  const [menuId, setMenuId] = useState<string | null>(null)
  const fresh = rows.filter((r) => r.isNew).length

  return (
    <section aria-label="Bench" className="mt-5">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2 px-1">
        <h2 className="text-sm font-semibold text-neutral-200">Not in this set</h2>
        <span className="font-mono text-xs text-neutral-500">{rows.length}</span>
        <span className="text-xs text-neutral-500">
          {fresh > 0
            ? `Rebuild uses the new ${fresh === 1 ? 'track' : 'tracks'}, or add them one by one.`
            : 'Add puts a track where it fits best.'}
        </span>
      </div>
      <ol className="rounded-xl border border-neutral-800 bg-neutral-900/70">
        {rows.map((r) => (
          <li
            key={r.id}
            className="group flex items-center gap-2 border-t border-neutral-800/60 px-3 py-2 first:border-t-0 sm:gap-3"
          >
            <TrackCore cover={r.cover} title={r.title} artist={r.artist} features={r.features} />
            {r.isNew && <Pill>New</Pill>}
            {r.status === 'ready' ? (
              <>
                <button
                  className={ui.ghost}
                  onClick={() => onAdd(r.id)}
                  aria-label={`Add ${r.title} to the set`}
                >
                  Add
                </button>
                <RowMenu
                  label={`More for ${r.title}`}
                  open={menuId === r.id}
                  onOpenToggle={() => setMenuId(menuId === r.id ? null : r.id)}
                  onClose={() => setMenuId(null)}
                >
                  <MenuItem
                    onClick={() => {
                      if (r.isNew) onSetAside(r.id)
                      else onInclude(r.id)
                      setMenuId(null)
                    }}
                  >
                    {r.isNew ? 'Leave out of rebuilds' : 'Use in next rebuild'}
                  </MenuItem>
                </RowMenu>
              </>
            ) : (
              <span className="shrink-0 font-mono text-xs text-neutral-500">
                {STATUS_TEXT[r.status]}
              </span>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}
