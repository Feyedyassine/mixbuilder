import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import SetBuilder from '@/ui/SetBuilder'
import SavedSetsMenu from '@/ui/SavedSetsMenu'
import { SavedSetsProvider } from '@/state/saved-sets'
import { handOffTracks } from '@/state/track-handoff'
import type { TrackFeatures } from '@/analysis/feature-schema'
import type { TrackFile } from '@/ingestion/types'
import type { SavedSetRecord } from '@/storage/sets-store'
import { makeTrack } from '@/sequencing/fixtures'

// The editing flow a DJ goes through, on the real builder. Storage (IndexedDB) is an
// in-memory stand-in; its own tests run in a browser.

const db = vi.hoisted(() => ({
  sets: new Map<string, unknown>(),
  features: new Map<string, unknown>(),
  overrides: new Map<string, unknown>(),
}))
vi.mock('@/storage/idb-cache', () => ({
  localGet: async (hash: string) => db.features.get(hash) ?? null,
  localSet: async (hash: string, f: unknown) => void db.features.set(hash, f),
  idbRequest: async (
    store: 'sets' | 'overrides',
    _mode: string,
    run: (s: unknown) => unknown,
  ): Promise<unknown> =>
    run({
      getAll: () => [...db[store].values()],
      get: (k: string) => db[store].get(k),
      put: (v: unknown, k: string) => void db[store].set(k, v),
      delete: (k: string) => void db[store].delete(k),
    }),
}))

const NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']
const features = (i: number) =>
  makeTrack({ bpm: 120 + i * 2, camelot: `${(i % 12) + 1}A` }) as TrackFeatures

function trackFile(name: string): TrackFile {
  return {
    id: name,
    file: new File([''], `${name}.mp3`),
    name: `${name}.mp3`,
    relativePath: `${name}.mp3`,
    size: 1,
    contentHash: name,
    tags: { title: name },
  }
}

function addFiles(names: string[]) {
  act(() =>
    handOffTracks({
      tracks: names.map(trackFile),
      analyses: Object.fromEntries(
        names.map((n) => [n, features([...NAMES, 'Foxtrot'].indexOf(n))]),
      ),
    }),
  )
  names.forEach((n) => db.features.set(n, features([...NAMES, 'Foxtrot'].indexOf(n))))
}

function renderBuilder() {
  return render(
    <SavedSetsProvider>
      <SavedSetsMenu />
      <SetBuilder />
    </SavedSetsProvider>,
  )
}

const titles = (list: HTMLElement) =>
  within(list)
    .getAllByRole('button', { name: /^More for / })
    .map((b) => b.getAttribute('aria-label')!.replace('More for ', ''))
const setOrder = () => titles(screen.getByRole('list', { name: 'Set' }))
const benchOrder = () => titles(screen.getByRole('region', { name: 'Bench' }))
/** `nth` picks one when the toolbar and a message offer the same button (Undo). */
const click = (name: string | RegExp, nth?: number) =>
  fireEvent.click(
    nth === undefined
      ? screen.getByRole('button', { name })
      : screen.getAllByRole('button', { name })[nth]!,
  )
const menu = (track: string, item: string) => {
  click(`More for ${track}`)
  click(item)
}
const row = (track: string) =>
  screen.getByRole('button', { name: `More for ${track}` }).closest('[draggable]')!
const drag = (track: string, onto: string) => {
  fireEvent.dragStart(row(track))
  fireEvent.dragOver(row(onto))
  fireEvent.drop(row(onto))
}

beforeEach(() => {
  renderBuilder()
  addFiles(NAMES)
  click(/Build set/)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Object.values(db).forEach((m) => m.clear())
})

describe('editing a set', () => {
  it('keeps a dragged track in place when rebuilding', () => {
    const before = setOrder()
    drag(before[4]!, before[1]!)
    const moved = setOrder()
    expect(moved[1]).toBe(before[4])
    expect(screen.getByText(/1 locked/)).toBeInTheDocument()
    click(/Rebuild/)
    expect(setOrder()[1]).toBe(before[4])
  })

  it('undoes and redoes by button and keyboard, rebuild included', () => {
    const first = setOrder()
    drag(first[4]!, first[0]!)
    const edited = setOrder()
    menu(edited[2]!, 'Take out of the set')
    expect(setOrder()).toHaveLength(4)

    click(/^Undo$/, 0)
    expect(setOrder()).toEqual(edited)
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    expect(setOrder()).toEqual(first)
    fireEvent.keyDown(document.body, { key: 'Z', ctrlKey: true, shiftKey: true })
    expect(setOrder()).toEqual(edited)
  })

  it('leaves Ctrl+Z alone while typing', () => {
    const first = setOrder()
    drag(first[4]!, first[0]!)
    const edited = setOrder()
    fireEvent.keyDown(screen.getByPlaceholderText('Set name'), { key: 'z', ctrlKey: true })
    expect(setOrder()).toEqual(edited)
  })

  it('shows a benched track, keeps the others in order, and can put it back', () => {
    const before = setOrder()
    menu(before[2]!, 'Take out of the set')
    const rest = before.filter((t) => t !== before[2])
    expect(setOrder()).toEqual(rest)
    expect(benchOrder()).toEqual([before[2]])

    click(/Rebuild/)
    expect(setOrder()).not.toContain(before[2])
    expect(benchOrder()).toEqual([before[2]])

    const rebuilt = setOrder()
    click(`Add ${before[2]} to the set`)
    expect(setOrder().filter((t) => t !== before[2])).toEqual(rebuilt)
    expect(setOrder()).toHaveLength(5)
    expect(screen.queryByRole('region', { name: 'Bench' })).toBeNull()
  })

  it('offers files added later without disturbing the set', () => {
    const before = setOrder()
    addFiles(['Foxtrot'])
    expect(setOrder()).toEqual(before)
    expect(benchOrder()).toEqual(['Foxtrot'])
    click(/Rebuild/)
    expect(setOrder()).toContain('Foxtrot')
  })

  it('moves tracks from the menu, for phones and keyboards', () => {
    const before = setOrder()
    menu(before[3]!, 'Move to first')
    expect(setOrder()[0]).toBe(before[3])
    menu(before[0]!, 'Move up')
    expect(setOrder()[0]).toBe(before[0])
  })

  it('applies a BPM correction without losing the order', () => {
    const before = setOrder()
    drag(before[4]!, before[0]!)
    const edited = setOrder()
    menu(edited[0]!, 'Correct BPM / key')
    fireEvent.change(screen.getByLabelText('BPM'), { target: { value: '174' } })
    // Two Save buttons now: the set's and the editor's.
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' }).at(-1)!)
    expect(setOrder()).toEqual(edited)
    expect(row(edited[0]!)).toHaveTextContent('174')
  })

  it('starts over with every track, and that can be undone too', () => {
    const before = setOrder()
    menu(before[0]!, 'Take out of the set')
    const edited = setOrder()
    click('Start over')
    expect(titles(screen.getByRole('list', { name: 'Tracks' }))).toHaveLength(5)
    click(/^Undo$/, 0)
    expect(setOrder()).toEqual(edited)
  })
})

describe('saving and reopening', () => {
  const record = () => [...db.sets.values()][0] as SavedSetRecord
  const openSaved = async (name: string) => {
    fireEvent.click(await screen.findByRole('button', { name: /^Sets/ }))
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${name}`) }))
  }
  const save = async (label = 'Save') => {
    click(label)
    await screen.findByRole('button', { name: 'Saved' })
  }

  it('brings back order, locks, bench and corrections, and can still be rebuilt', async () => {
    const before = setOrder()
    drag(before[4]!, before[1]!)
    menu(before[0]!, 'Take out of the set')
    const edited = setOrder()
    await save()
    db.overrides.set(edited[0]!, { override: { bpm: 99 }, updatedAt: '' })

    cleanup() // next visit: no files loaded
    renderBuilder()
    await openSaved('My set')
    await waitFor(() => expect(setOrder()).toEqual(edited))
    expect(benchOrder()).toEqual([before[0]])
    expect(screen.getByRole('button', { name: `Unlock ${before[4]}` })).toBeInTheDocument()
    expect(row(edited[0]!)).toHaveTextContent('99')

    const lockedAt = edited.indexOf(before[4]!)
    expect(screen.getByRole('button', { name: /Rebuild/ })).toBeEnabled()
    click(/Rebuild/)
    expect(setOrder()[lockedAt]).toBe(before[4])
  })

  it('never drops tracks that aren’t analyzed in this browser', async () => {
    const before = setOrder()
    await save()
    cleanup()
    db.features.delete(before[2]!)
    renderBuilder()
    await openSaved('My set')
    await screen.findByText(/1 of 5 tracks/)
    menu(before[0]!, 'Move to last')
    await save('Update')
    expect(
      record()
        .data.tracks.map((t) => t.title)
        .sort(),
    ).toEqual([...before].sort())

    // Adding the file again slots it straight back in.
    const order = setOrder()
    addFiles([before[2]!])
    expect(setOrder()).toEqual(order)
    expect(screen.queryByText(/1 of 5 tracks/)).toBeNull()
  })

  it('asks before replacing unsaved work', async () => {
    const before = setOrder()
    await save()
    drag(before[4]!, before[0]!)
    const edited = setOrder()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await openSaved('My set')
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(setOrder()).toEqual(edited)

    confirm.mockReturnValue(true)
    await openSaved('My set')
    await waitFor(() => expect(setOrder()).toEqual(before))
  })

  it('asks before deleting a saved set', async () => {
    await save()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    click(/^Sets/)
    click('Delete My set')
    expect(confirm).toHaveBeenCalled()
    expect(db.sets.size).toBe(1)
  })
})
