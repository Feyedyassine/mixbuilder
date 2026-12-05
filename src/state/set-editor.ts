import { useCallback, useReducer } from 'react'
import { DEFAULT_PLAN, type SetPlan } from '@/sequencing/plan'

// The editable state of a set, as plain ids: what's in it and in which order, what
// the DJ pinned in place and what sits on the bench. Features and display info live
// elsewhere and are joined by id, so undo never brings back stale analysis.
//
// Every edit is a pure function from one SetEdit to the next. Returning the same
// object means "nothing changed" and adds no undo step.

export interface SetEdit {
  /** Null until the first build (the library view). */
  order: string[] | null
  /** The curves, keys and length `order` was built for. */
  plan: SetPlan
  /** Tracks that keep their place when the set is rebuilt. */
  pinned: string[]
  /** Tracks the DJ took out, or left out before the first build. Rebuild won't use them. */
  benched: string[]
}

export const EMPTY_EDIT: SetEdit = { order: null, plan: DEFAULT_PLAN, pinned: [], benched: [] }

const without = (list: string[], id: string) => list.filter((x) => x !== id)

/** A fresh build or a rebuild. */
export function applyBuild(s: SetEdit, order: string[], plan: SetPlan): SetEdit {
  return { ...s, order, plan, pinned: s.pinned.filter((id) => order.includes(id)) }
}

/** Move a track to where `targetId` is now. Pinning is a separate choice: pins don't change. */
export function moveTo(s: SetEdit, id: string, targetId: string): SetEdit {
  if (!s.order || id === targetId) return s
  const from = s.order.indexOf(id)
  const to = s.order.indexOf(targetId)
  if (from === -1 || to === -1) return s
  const order = [...s.order]
  order.splice(from, 1)
  order.splice(to, 0, id)
  return { ...s, order }
}

export function togglePin(s: SetEdit, id: string): SetEdit {
  return {
    ...s,
    pinned: s.pinned.includes(id) ? without(s.pinned, id) : [...s.pinned, id],
  }
}

export function unpinAll(s: SetEdit): SetEdit {
  return s.pinned.length === 0 ? s : { ...s, pinned: [] }
}

/** Take a track out: it leaves the set at once and waits on the bench. */
export function bench(s: SetEdit, id: string): SetEdit {
  if (s.benched.includes(id)) return s
  return {
    ...s,
    order: s.order && without(s.order, id),
    pinned: without(s.pinned, id),
    benched: [...s.benched, id],
  }
}

/** Before the first build: use a left-out track after all. */
export function unbench(s: SetEdit, id: string): SetEdit {
  return s.benched.includes(id) ? { ...s, benched: without(s.benched, id) } : s
}

/**
 * Add tracks to the set. `placed` is the order of the scored tracks including the new
 * ones; tracks that have no analysis here aren't in it and keep their neighbour.
 */
export function addPlaced(s: SetEdit, placed: string[]): SetEdit {
  if (!s.order) return s
  const order = [...s.order]
  placed.forEach((id, i) => {
    if (order.includes(id)) return
    const before = placed[i - 1]
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id)
  })
  if (order.length === s.order.length) return s
  return { ...s, order, benched: s.benched.filter((id) => !order.includes(id)) }
}

/** Back to the library with everything available, to build from scratch. */
export function startOver(s: SetEdit): SetEdit {
  return { ...EMPTY_EDIT, plan: s.plan }
}

/**
 * Where a rebuild to `count` tracks must hold the pinned ones: at their current position,
 * except that the closing track stays last and a shorter set moves the rest up.
 */
export function pinnedSlots(order: string[], pinned: string[], count: number): Map<string, number> {
  const slots = new Map<string, number>()
  const taken = new Set<number>()
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]!
    if (!pinned.includes(id)) continue
    let slot = i > 0 && i === order.length - 1 ? count - 1 : Math.min(i, count - 1)
    while (taken.has(slot)) slot--
    if (slot < 0) break
    taken.add(slot)
    slots.set(id, slot)
  }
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
