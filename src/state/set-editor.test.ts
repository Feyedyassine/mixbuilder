import { describe, expect, it } from 'vitest'
import {
  EMPTY_EDIT,
  addPlaced,
  applyBuild,
  bench,
  historyReducer,
  moveTo,
  startOver,
  pinnedSlots,
  togglePin,
  unbench,
  unpinAll,
  type EditHistory,
  type SetEdit,
} from '@/state/set-editor'

const built = (patch: Partial<SetEdit> = {}): SetEdit => ({
  order: ['a', 'b', 'c', 'd'],
  arc: 'journey',
  pinned: [],
  benched: [],
  ...patch,
})

describe('set edits', () => {
  it('moves a track to the target’s place in both directions', () => {
    expect(moveTo(built(), 'd', 'a').order).toEqual(['d', 'a', 'b', 'c'])
    expect(moveTo(built(), 'a', 'c').order).toEqual(['b', 'c', 'a', 'd'])
  })

  it('never pins or unpins by moving', () => {
    expect(moveTo(built(), 'd', 'a').pinned).toEqual([])
    expect(moveTo(built({ pinned: ['d'] }), 'd', 'a').pinned).toEqual(['d'])
  })

  it('takes a track out at once, and puts it back where asked', () => {
    const out = bench(built({ pinned: ['b'] }), 'b')
    expect(out).toMatchObject({ order: ['a', 'c', 'd'], pinned: [], benched: ['b'] })
    expect(addPlaced(out, ['a', 'c', 'b', 'd'])).toMatchObject({
      order: ['a', 'c', 'b', 'd'],
      benched: [],
    })
  })

  it('adds several tracks, keeping unscored ones next to their neighbour', () => {
    // 'gone' has no analysis in this browser, so the placement doesn't know about it.
    const s = built({ order: ['a', 'gone', 'b'] })
    expect(addPlaced(s, ['x', 'a', 'y', 'b', 'z']).order).toEqual(['x', 'a', 'y', 'gone', 'b', 'z'])
  })

  it('starts over with nothing pinned or left out', () => {
    expect(startOver(built({ arc: 'peak', pinned: ['a'], benched: ['z'] }))).toEqual({
      ...EMPTY_EDIT,
      arc: 'peak',
    })
  })

  it('returns the same object when nothing changes', () => {
    const s = built()
    expect(moveTo(s, 'a', 'a')).toBe(s)
    expect(unpinAll(s)).toBe(s)
    expect(unbench(s, 'a')).toBe(s)
    expect(addPlaced(s, ['a', 'b', 'c', 'd'])).toBe(s)
  })
})

describe('pinnedSlots', () => {
  it('holds each pinned track at its current position', () => {
    expect([...pinnedSlots(['a', 'b', 'c'], ['c', 'a'])]).toEqual([
      ['a', 0],
      ['c', 2],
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
    expect(commit(start, unpinAll)).toBe(start)
    let h = commit(start, (s) => togglePin(s, 'a'))
    h = historyReducer(h, { type: 'undo' })
    h = commit(h, (s) => togglePin(s, 'b'))
    expect(h.future).toEqual([])
    expect(h.present.pinned).toEqual(['b'])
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
