import { describe, expect, it } from 'vitest'
import {
  EMPTY_EDIT,
  applyBuild,
  bench,
  historyReducer,
  insertAt,
  lockedSlots,
  moveTo,
  toggleEdge,
  toggleLock,
  unbench,
  unlockAll,
  type EditHistory,
  type SetEdit,
} from '@/state/set-editor'

const built = (patch: Partial<SetEdit> = {}): SetEdit => ({
  order: ['a', 'b', 'c', 'd'],
  arc: 'journey',
  locked: [],
  benched: [],
  ...patch,
})

describe('set edits', () => {
  it('moves a track to the target’s place in both directions, and locks it', () => {
    expect(moveTo(built(), 'd', 'a')).toMatchObject({ order: ['d', 'a', 'b', 'c'], locked: ['d'] })
    expect(moveTo(built(), 'a', 'c')).toMatchObject({ order: ['b', 'c', 'a', 'd'], locked: ['a'] })
  })

  it('takes a track out at once, and puts it back where asked', () => {
    const out = bench(built({ locked: ['b'] }), 'b')
    expect(out).toMatchObject({ order: ['a', 'c', 'd'], locked: [], benched: ['b'] })
    expect(insertAt(out, 'b', 2)).toMatchObject({ order: ['a', 'c', 'b', 'd'], benched: [] })
  })

  it('turns the chosen opening and closing tracks into locks on the first build', () => {
    let s = toggleEdge(EMPTY_EDIT, 'start', 'c')
    s = toggleEdge(s, 'end', 'a')
    s = applyBuild(s, ['c', 'b', 'a'], 'peak')
    expect(s).toEqual({ order: ['c', 'b', 'a'], arc: 'peak', locked: ['c', 'a'], benched: [] })
  })

  it('never lets one track be both the opening and the closing one', () => {
    const s = toggleEdge(toggleEdge(EMPTY_EDIT, 'start', 'a'), 'end', 'a')
    expect([s.start, s.end]).toEqual([undefined, 'a'])
  })

  it('returns the same object when nothing changes', () => {
    const s = built()
    expect(moveTo(s, 'a', 'a')).toBe(s)
    expect(unlockAll(s)).toBe(s)
    expect(unbench(s, 'a')).toBe(s)
    expect(insertAt(s, 'a', 0)).toBe(s)
  })
})

describe('lockedSlots', () => {
  it('holds locked positions', () => {
    expect([...lockedSlots(['a', 'b', 'c'], ['b'], 3)]).toEqual([['b', 1]])
  })

  it('keeps a locked closing track last when the set grows', () => {
    expect([...lockedSlots(['a', 'b', 'c'], ['a', 'c'], 5)]).toEqual([
      ['a', 0],
      ['c', 4],
    ])
  })
})

describe('undo history', () => {
  const start: EditHistory = { past: [], present: built(), future: [] }
  const commit = (h: EditHistory, edit: (s: SetEdit) => SetEdit) =>
    historyReducer(h, { type: 'commit', edit })

  it('undoes and redoes every kind of edit', () => {
    let h = commit(start, (s) => moveTo(s, 'd', 'a'))
    h = commit(h, (s) => bench(s, 'b'))
    h = commit(h, (s) => applyBuild(s, ['c', 'a', 'd'], 'flat'))
    const last = h.present
    h = historyReducer(h, { type: 'undo' })
    h = historyReducer(h, { type: 'undo' })
    h = historyReducer(h, { type: 'undo' })
    expect(h.present).toBe(start.present)
    for (let i = 0; i < 3; i++) h = historyReducer(h, { type: 'redo' })
    expect(h.present).toBe(last)
  })

  it('ignores edits that change nothing, and drops redo after a new edit', () => {
    expect(commit(start, unlockAll)).toBe(start)
    let h = commit(start, (s) => toggleLock(s, 'a'))
    h = historyReducer(h, { type: 'undo' })
    h = commit(h, (s) => toggleLock(s, 'b'))
    expect(h.future).toEqual([])
    expect(h.present.locked).toEqual(['b'])
  })

  it('forgets history when another set is opened', () => {
    const h = commit(start, (s) => bench(s, 'a'))
    const opened = built({ order: ['x', 'y'] })
    expect(historyReducer(h, { type: 'reset', to: opened })).toEqual({
      past: [],
      present: opened,
      future: [],
    })
  })
})
