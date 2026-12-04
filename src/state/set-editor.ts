import { useCallback, useReducer } from 'react'
import type { ArcName } from '@/sequencing/arc'

// The editable state of a set, as plain ids: what's in it and in which order, what
// the DJ locked in place and what sits on the bench. Features and display info live
// elsewhere and are joined by id, so undo never brings back stale analysis.
//
// Every edit is a pure function from one SetEdit to the next. Returning the same
// object means "nothing changed" and adds no undo step.

export interface SetEdit {
  /** Null until the first build (the library view). */
  order: string[] | null
  /** The energy arc `order` was built for. */
  arc: ArcName
  /** Tracks that keep their place when the set is rebuilt. */
  locked: string[]
  /** Tracks kept out of the set and out of rebuilds. */
  benched: string[]
  /** Opening/closing track chosen before the first build; they become locks. */
  start?: string
  end?: string
}

export const EMPTY_EDIT: SetEdit = { order: null, arc: 'journey', locked: [], benched: [] }

const without = (list: string[], id: string) => list.filter((x) => x !== id)
const including = (list: string[], id: string) => (list.includes(id) ? list : [...list, id])

/** A fresh build or a rebuild. Pre-build start/end picks turn into locks. */
export function applyBuild(s: SetEdit, order: string[], arc: ArcName): SetEdit {
  const keep = new Set([...s.locked, ...(s.start ? [s.start] : []), ...(s.end ? [s.end] : [])])
  return {
    order,
    arc,
    locked: order.filter((id) => keep.has(id)),
    benched: s.benched.filter((id) => !order.includes(id)),
  }
}

/**
 * Move a track to where `targetId` is now. A hand-placed track is locked, so the
 * next rebuild respects it.
 */
export function moveTo(s: SetEdit, id: string, targetId: string): SetEdit {
  if (!s.order || id === targetId) return s
  const from = s.order.indexOf(id)
  const to = s.order.indexOf(targetId)
  if (from === -1 || to === -1) return s
  const order = [...s.order]
  order.splice(from, 1)
  order.splice(to, 0, id)
  return { ...s, order, locked: including(s.locked, id) }
}

export function toggleLock(s: SetEdit, id: string): SetEdit {
  return {
    ...s,
    locked: s.locked.includes(id) ? without(s.locked, id) : [...s.locked, id],
  }
}

export function unlockAll(s: SetEdit): SetEdit {
  return s.locked.length === 0 ? s : { ...s, locked: [] }
}

/** Take a track out: it leaves the set at once and waits on the bench. */
export function bench(s: SetEdit, id: string): SetEdit {
  if (s.benched.includes(id)) return s
  return {
    ...s,
    order: s.order && without(s.order, id),
    locked: without(s.locked, id),
    benched: [...s.benched, id],
    start: s.start === id ? undefined : s.start,
    end: s.end === id ? undefined : s.end,
  }
}

/** Back among the tracks a build may use, without placing it. */
export function unbench(s: SetEdit, id: string): SetEdit {
  return s.benched.includes(id) ? { ...s, benched: without(s.benched, id) } : s
}

/** Put a benched or new track into the set at `index`; everything else stays in order. */
export function insertAt(s: SetEdit, id: string, index: number): SetEdit {
  if (!s.order || s.order.includes(id)) return s
  const order = [...s.order]
  order.splice(index, 0, id)
  return { ...s, order, benched: without(s.benched, id) }
}

/** Back to the library with everything available, to build from scratch. */
export function startOver(s: SetEdit): SetEdit {
  return { ...EMPTY_EDIT, arc: s.arc }
}

/** Before the first build: choose (or clear) the opening/closing track. */
export function toggleEdge(s: SetEdit, edge: 'start' | 'end', id: string): SetEdit {
  const other = edge === 'start' ? 'end' : 'start'
  return {
    ...s,
    [edge]: s[edge] === id ? undefined : id,
    [other]: s[other] === id ? undefined : s[other],
  }
}

/**
 * Positions a rebuild must hold, for `poolSize` tracks in total. A locked closing
 * track stays last even when the set grows.
 */
export function lockedSlots(order: string[], locked: string[], poolSize: number) {
  const slots = new Map<string, number>()
  const last = order.length - 1
  order.forEach((id, i) => {
    if (locked.includes(id)) slots.set(id, i === last && i > 0 ? poolSize - 1 : i)
  })
  return slots
}

// ── undo history ─────────────────────────────────────────────────────────────

const MAX_STEPS = 100

export interface EditHistory {
  past: SetEdit[]
  present: SetEdit
  future: SetEdit[]
}

export type EditAction =
  | { type: 'commit'; edit: (s: SetEdit) => SetEdit }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset'; to: SetEdit }

export function historyReducer(h: EditHistory, action: EditAction): EditHistory {
  switch (action.type) {
    case 'commit': {
      const next = action.edit(h.present)
      if (next === h.present) return h
      return { past: [...h.past, h.present].slice(-MAX_STEPS), present: next, future: [] }
    }
    case 'undo': {
      const previous = h.past.at(-1)
      if (!previous) return h
      return { past: h.past.slice(0, -1), present: previous, future: [h.present, ...h.future] }
    }
    case 'redo': {
      const [next, ...future] = h.future
      if (!next) return h
      return { past: [...h.past, h.present], present: next, future }
    }
    case 'reset':
      return { past: [], present: action.to, future: [] }
  }
}

export function useSetEditor() {
  const [h, dispatch] = useReducer(historyReducer, {
    past: [],
    present: EMPTY_EDIT,
    future: [],
  })
  return {
    edit: h.present,
    canUndo: h.past.length > 0,
    canRedo: h.future.length > 0,
    commit: useCallback((edit: (s: SetEdit) => SetEdit) => dispatch({ type: 'commit', edit }), []),
    undo: useCallback(() => dispatch({ type: 'undo' }), []),
    redo: useCallback(() => dispatch({ type: 'redo' }), []),
    reset: useCallback((to: SetEdit) => dispatch({ type: 'reset', to }), []),
  }
}
