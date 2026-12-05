import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import SetBuilder from '@/ui/SetBuilder'
import SavedSetsMenu from '@/ui/SavedSetsMenu'
import { SavedSetsProvider } from '@/state/saved-sets'
import { handOffTracks } from '@/state/track-handoff'
import type { TrackFeatures } from '@/analysis/feature-schema'
import type { TrackFile } from '@/ingestion/types'
import type { FileLink } from '@/storage/file-links'
import type { SavedSetRecord } from '@/storage/sets-store'
import { makeTrack } from '@/sequencing/fixtures'

// The editing flow a DJ goes through, on the real builder. Storage (IndexedDB) is an
// in-memory stand-in; its own tests run in a browser.

const db = vi.hoisted(() => ({
  sets: new Map<string, unknown>(),
  features: new Map<string, unknown>(),
  overrides: new Map<string, unknown>(),
  links: new Map<string, FileLink>(),
}))
vi.mock('@/storage/file-links', () => ({
  rememberFiles: async (tracks: TrackFile[]) =>
    tracks.forEach(({ contentHash: hash, relativePath, handle, root }) => {
      if (handle) db.links.set(hash, { hash, relativePath, handle, root })
    }),
  getFileLinks: async (hashes: string[]) => hashes.flatMap((h) => db.links.get(h) ?? []),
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

// Decoding needs a browser. Each track's groove differs from the others'.
const service = vi.hoisted(() => ({ describe: vi.fn() }))
vi.mock('@/analysis/analysis-service', () => ({
  analyzeAudioFile: vi.fn(),
  refreshAudioFile: service.describe,
  disposeAnalysisPool: vi.fn(),
}))

// Real audio needs a browser; here a preview is a promise the test controls.
const mixes = vi.hoisted(() => ({ play: vi.fn() }))
vi.mock('@/audio/mix-player', () => ({ playMix: mixes.play }))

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

const labels = (list: HTMLElement, pattern: RegExp) =>
  within(list)
    .queryAllByRole('button', { name: pattern })
    .map((b) => pattern.exec(b.getAttribute('aria-label')!)![1]!)
const setOrder = () => labels(screen.getByRole('list', { name: 'Set' }), /^Position of (.+): \d+$/)
const aside = () => screen.queryByRole('region', { name: 'Not in this set' })
const asideOrder = () => labels(aside()!, /^Add (.+) to the set$/)
/** `nth` picks one when the toolbar and a message offer the same button (Undo). */
const click = (name: string | RegExp, nth?: number) =>
  fireEvent.click(
    nth === undefined
      ? screen.getByRole('button', { name })
      : screen.getAllByRole('button', { name })[nth]!,
  )
const row = (track: string) => document.querySelector<HTMLElement>(`[data-track="${track}"]`)!
const takeOut = (track: string) => click(`Take ${track} out of the set`)
/** Click a value on a row, type, and press Enter. */
const retype = (button: RegExp, text: string) => {
  click(button)
  const field = document.activeElement as HTMLInputElement
  fireEvent.change(field, { target: { value: text } })
  fireEvent.keyDown(field, { key: 'Enter' })
  return field
}
const moveTo = (track: string, position: number) =>
  retype(new RegExp(`^Position of ${track}:`), String(position))

beforeEach(() => {
  service.describe.mockReset().mockImplementation(async (file: File, f: TrackFeatures) => ({
    sections: f.sections,
    sectionsVersion: 2,
    character: {
      tone: [0, 0, 0],
      rhythm: NAMES.map((n) => (file.name.startsWith(n) ? 2 : 0)),
    },
  }))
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
  it('rebuilds around a pinned track', () => {
    const before = setOrder()
    moveTo(before[4]!, 2)
    click(`Pin ${before[4]} here`)
    click(/Rebuild/)
    expect(setOrder()[1]).toBe(before[4])
  })

  it('moves a track without pinning it, so a rebuild is free to place it', () => {
    const before = setOrder()
    moveTo(before[4]!, 1)
    expect(setOrder()[0]).toBe(before[4])
    expect(screen.queryByText(/pinned/)).toBeNull()
    click(/Rebuild/)
    expect(setOrder()).toEqual(before)
  })

  it('keeps a pinned track pinned when you move it', () => {
    const before = setOrder()
    click(`Pin ${before[4]} here`)
    moveTo(before[4]!, 2)
    click(/Rebuild/)
    expect(setOrder()[1]).toBe(before[4])
  })

  it('shows a pin on every row; pinning them all leaves nothing to rebuild', () => {
    const before = setOrder()
    before.forEach((t) => click(`Pin ${t} here`))
    expect(screen.getByText(/5 pinned/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Rebuild/ })).toBeDisabled()
    click('Unpin all')
    expect(screen.getByRole('button', { name: /Rebuild/ })).toBeEnabled()
  })

  it('undoes and redoes by button and keyboard', () => {
    const first = setOrder()
    moveTo(first[4]!, 1)
    const edited = setOrder()
    takeOut(edited[2]!)
    expect(setOrder()).toHaveLength(4)

    click(/^Undo$/, 0)
    expect(setOrder()).toEqual(edited)
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    expect(setOrder()).toEqual(first)
    fireEvent.keyDown(document.body, { key: 'Z', ctrlKey: true, shiftKey: true })
    expect(setOrder()).toEqual(edited)
  })

  it('leaves Ctrl+Z alone while typing', () => {
    moveTo(setOrder()[4]!, 1)
    const edited = setOrder()
    fireEvent.keyDown(screen.getByPlaceholderText('Set name'), { key: 'z', ctrlKey: true })
    expect(setOrder()).toEqual(edited)
  })

  it('keeps a removed track in view, out of rebuilds, until it is added back', () => {
    const before = setOrder()
    takeOut(before[2]!)
    expect(setOrder()).toEqual(before.filter((t) => t !== before[2]))
    expect(asideOrder()).toEqual([before[2]])

    click(/Rebuild/)
    expect(setOrder()).not.toContain(before[2])

    const rebuilt = setOrder()
    click(`Add ${before[2]} to the set`)
    expect(setOrder().filter((t) => t !== before[2])).toEqual(rebuilt)
    expect(setOrder()).toHaveLength(5)
    expect(aside()).toBeNull()
  })

  it('leaves the set alone when files are added, until you add them or rebuild', () => {
    const before = setOrder()
    addFiles(['Foxtrot'])
    expect(setOrder()).toEqual(before)
    expect(asideOrder()).toEqual(['Foxtrot'])
    expect(within(aside()!).getByText('New')).toBeInTheDocument()
    click(/Rebuild/)
    expect(setOrder()).toHaveLength(6)
    expect(aside()).toBeNull()
  })

  it('adds everything waiting in one step, and undoes it in one', () => {
    const before = setOrder()
    takeOut(before[0]!)
    takeOut(before[3]!)
    const short = setOrder()
    click('Add all 2')
    expect(setOrder()).toHaveLength(5)
    expect(setOrder().filter((t) => short.includes(t))).toEqual(short)
    click(/^Undo$/, 0)
    expect(setOrder()).toEqual(short)
  })

  it('corrects BPM and key by clicking them, without touching the order', () => {
    const before = setOrder()
    const track = before[0]!
    retype(new RegExp(`^Correct BPM of ${track}`), '174')
    retype(new RegExp(`^Correct key of ${track}`), 'f# minor')
    expect(row(track)).toHaveTextContent('174')
    expect(row(track)).toHaveTextContent('11A')
    expect(setOrder()).toEqual(before)
  })

  it('shows each track’s energy next to its key and BPM', () => {
    for (const track of setOrder()) expect(row(track)).toHaveTextContent(/bpm(10|[1-9])energy/)
  })

  it('finds a track from the graph', () => {
    const graph = screen.getByRole('img', { name: /^Energy of the set/ })
    const last = setOrder()[4]!
    // jsdom has no layout: everything is at 0, so press far to the right.
    fireEvent.pointerDown(graph, { clientX: 690 })
    expect(screen.getByRole('tooltip')).toHaveTextContent(last)
    fireEvent.click(graph, { clientX: 690 })
    expect(row(last).className).toContain('bg-signal-500/15')
  })

  it('holds on to a typo instead of saving it', () => {
    const track = setOrder()[0]!
    const field = retype(new RegExp(`^Correct key of ${track}`), '13Z')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(row(track)).not.toHaveTextContent('13Z')
  })

  it('starts over with every track, and that can be undone too', () => {
    takeOut(setOrder()[0]!)
    const edited = setOrder()
    click('Start over')
    expect(labels(screen.getByRole('list', { name: 'Tracks' }), /^Leave (.+) out$/)).toHaveLength(5)
    click(/^Undo$/, 0)
    expect(setOrder()).toEqual(edited)
  })

  it('builds without the tracks you leave out', () => {
    click('Start over')
    click('Leave Bravo out')
    click('Leave Delta out')
    click('Use Delta in the set')
    click(/Build set/)
    expect([...setOrder()].sort()).toEqual(['Alpha', 'Charlie', 'Delta', 'Echo'])
    expect(asideOrder()).toEqual(['Bravo'])
  })
})

describe('shaping the set', () => {
  const shape = () => screen.getByRole('button', { name: /^Shape the set/ })
  const isOpen = () => shape().getAttribute('aria-expanded') === 'true'
  const isDue = () => screen.getByRole('button', { name: 'Rebuild' }).className.includes('ring-2')
  const openPanel = () => fireEvent.click(shape())

  it('closes the controls once the set is built, and opens them to start over', () => {
    expect(isOpen()).toBe(false)
    click('Start over')
    expect(isOpen()).toBe(true)
    click('Build set')
    expect(isOpen()).toBe(false)
  })

  it('changes nothing until Rebuild, and undo brings the old shape back', () => {
    const before = setOrder()
    openPanel()
    click('Warm-up')
    expect(setOrder()).toEqual(before)
    expect(isDue()).toBe(true)
    click('Rebuild')
    expect(isDue()).toBe(false)
    expect(shape()).toHaveAccessibleName('Shape the set: Warm-up, All tracks')
    click(/^Undo$/, 0)
    expect(setOrder()).toEqual(before)
    expect(shape()).toHaveAccessibleName('Shape the set: Journey, All tracks')
  })

  it('draws a curve with the keyboard, and can drop it again', () => {
    openPanel()
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Energy, point 1 of 5' }), {
      key: 'ArrowUp',
    })
    expect(shape()).toHaveAccessibleName(/Your curve/)
    expect(isDue()).toBe(true)
    click('Cancel changes')
    expect(shape()).toHaveAccessibleName(/Journey/)
    expect(isDue()).toBe(false)
  })

  it('keeps a curve you are drawing when you undo something else', () => {
    moveTo(setOrder()[4]!, 1)
    openPanel()
    click('Warm-up')
    click(/^Undo$/, 0)
    expect(isDue()).toBe(true)
  })

  it('follows the tracks’ own tempo until a point is moved', () => {
    openPanel()
    fireEvent.click(screen.getByRole('tab', { name: 'BPM' }))
    expect(screen.getByText(/Auto: drag to take over/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(screen.getByRole('slider', { name: 'BPM, point 5 of 5' }), { key: 'ArrowUp' })
    expect(screen.getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'false')
    expect(isDue()).toBe(true)
  })

  it('picks tracks for a length and keeps the rest at hand', () => {
    openPanel()
    // Five 5-minute tracks: the suggestion is what fits, one step down leaves some out.
    fireEvent.click(screen.getByRole('button', { name: '15 minutes shorter' }))
    click('Rebuild')
    const short = setOrder()
    expect(short.length).toBeLessThan(5)
    expect([...short, ...asideOrder()].sort()).toEqual(NAMES)
    expect(within(aside()!).queryByText('Left out')).toBeNull()

    // A track taken out by hand stays out, the others may come back.
    takeOut(short[0]!)
    openPanel()
    click('All tracks')
    click('Rebuild')
    expect(setOrder()).toHaveLength(4)
    expect(asideOrder()).toEqual([short[0]])
    expect(within(aside()!).getByText('Left out')).toBeInTheDocument()
  })

  it('keeps the pinned closing track last when the set gets shorter', () => {
    const closing = setOrder()[4]!
    click(`Pin ${closing} here`)
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: '15 minutes shorter' }))
    click('Rebuild')
    expect(setOrder().length).toBeLessThan(5)
    expect(setOrder().at(-1)).toBe(closing)
  })
})

describe('variety', () => {
  const note = () => screen.findByLabelText(/^Variety: /, {}, { timeout: 4000 })

  it('appears once the tracks analyzed before it existed have caught up', async () => {
    expect(screen.queryByLabelText(/^Variety/)).toBeNull()
    expect(await note()).toHaveTextContent(/varied/i)
    expect(service.describe).toHaveBeenCalledTimes(5)
    // Kept for next time.
    expect([...db.features.values()].every((f) => !!(f as TrackFeatures).character)).toBe(true)
  })

  it.each([
    ['three tracks at once on a computer', true, 3],
    ['one at a time on a phone', false, 1],
  ])('measures %s', async (_where, matches, atOnce) => {
    cleanup()
    db.features.clear()
    vi.stubGlobal('matchMedia', () => ({ matches }))
    service.describe.mockReset().mockReturnValue(new Promise(() => {}))
    renderBuilder()
    addFiles(NAMES)
    click(/Build set/)
    await waitFor(() => expect(service.describe).toHaveBeenCalledTimes(atOnce))
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(service.describe).toHaveBeenCalledTimes(atOnce)
    vi.unstubAllGlobals()
  })

  it('explains itself when asked', async () => {
    fireEvent.click(await note())
    const details = document.getElementById('variety-details')!
    expect(details).toHaveTextContent(/Sound.*Very consistent/)
    expect(details).toHaveTextContent(/Rhythm.*Very varied/)
    expect(details).toHaveTextContent(/Mood.*Almost all minor keys/)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(document.getElementById('variety-details')).toBeNull()
  })

  it('stays away when a file can’t be read', async () => {
    cleanup()
    service.describe.mockReset().mockRejectedValue(new Error('no audio'))
    db.features.clear()
    renderBuilder()
    addFiles(NAMES)
    click(/Build set/)
    await waitFor(() => expect(service.describe).toHaveBeenCalledTimes(5))
    expect(screen.queryByLabelText(/^Variety/)).toBeNull()
  })
})

describe('previews', () => {
  const playback = () => {
    let start: (s: { seconds: number; synced: boolean } | null) => void = () => {}
    let end = () => {}
    const p = {
      started: new Promise<{ seconds: number; synced: boolean } | null>((r) => (start = r)),
      ended: new Promise<void>((r) => (end = r)),
      stop: vi.fn(() => end()),
    }
    return { p, start: (s = { seconds: 16, synced: true }) => start(s), end: () => end() }
  }
  const buttons = () =>
    screen.queryAllByRole('button', { name: /^(Preview transition|Stop preview)$/ })

  it('plays the mix, shows it, and stops it with the same button', async () => {
    const first = playback()
    mixes.play.mockReset().mockReturnValue(first.p)
    fireEvent.click(buttons()[0]!)
    expect(mixes.play).toHaveBeenCalledTimes(1)
    const [from, to] = mixes.play.mock.calls[0]!
    expect([from.file.name, to.file.name]).toEqual([`${setOrder()[0]}.mp3`, `${setOrder()[1]}.mp3`])
    expect(buttons()[0]).toHaveAccessibleName('Stop preview')
    await act(async () => first.start())
    expect(document.querySelector('.preview-progress')).toHaveStyle({ animationDuration: '16s' })
    fireEvent.click(buttons()[0]!)
    expect(first.p.stop).toHaveBeenCalled()
    expect(buttons()[0]).toHaveAccessibleName('Preview transition')
  })

  it('goes back to ▶ when the mix ends, and one preview replaces another', async () => {
    const [one, two] = [playback(), playback()]
    mixes.play.mockReset().mockReturnValueOnce(one.p).mockReturnValueOnce(two.p)
    fireEvent.click(buttons()[0]!)
    fireEvent.click(buttons()[1]!)
    expect(one.p.stop).toHaveBeenCalled()
    expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual([
      'Preview transition',
      'Stop preview',
      'Preview transition',
      'Preview transition',
    ])
    await act(async () => two.end())
    expect(buttons().every((b) => b.getAttribute('aria-label') === 'Preview transition')).toBe(true)
  })

  it('stops when the order changes', () => {
    const one = playback()
    mixes.play.mockReset().mockReturnValue(one.p)
    fireEvent.click(buttons()[0]!)
    moveTo(setOrder()[4]!, 1)
    expect(one.p.stop).toHaveBeenCalled()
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

  it('brings back order, pins, removed tracks and corrections, and can still be rebuilt', async () => {
    const before = setOrder()
    moveTo(before[4]!, 2)
    click(`Pin ${before[4]} here`)
    takeOut(before[0]!)
    const edited = setOrder()
    await save()
    db.overrides.set(edited[0]!, { override: { bpm: 99 }, updatedAt: '' })

    cleanup() // next visit: no files loaded
    renderBuilder()
    await openSaved('My set')
    await waitFor(() => expect(setOrder()).toEqual(edited))
    expect(asideOrder()).toEqual([before[0]])
    expect(screen.getByRole('button', { name: `Unpin ${before[4]}` })).toBeInTheDocument()
    expect(row(edited[0]!)).toHaveTextContent('99')

    const pinnedAt = edited.indexOf(before[4]!)
    expect(screen.getByRole('button', { name: /Rebuild/ })).toBeEnabled()
    click(/Rebuild/)
    expect(setOrder()[pinnedAt]).toBe(before[4])
  })

  it('never drops tracks that aren’t analyzed in this browser', async () => {
    const before = setOrder()
    await save()
    // Let the background work finish, or it would save the analysis again.
    await screen.findByLabelText(/^Variety/, {}, { timeout: 4000 })
    cleanup()
    db.features.delete(before[2]!)
    renderBuilder()
    await openSaved('My set')
    await screen.findByText(/1 of 5 tracks/)
    moveTo(before[0]!, 5)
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

  it('remembers the shape, the length and the tracks that weren’t needed', async () => {
    click(/^Shape the set/)
    click('Warm-up')
    fireEvent.click(screen.getByRole('switch', { name: 'Match keys' }))
    fireEvent.click(screen.getByRole('button', { name: '15 minutes shorter' }))
    click('Rebuild')
    const short = setOrder()
    await save()

    cleanup()
    renderBuilder()
    await openSaved('My set')
    await waitFor(() => expect(setOrder()).toEqual(short))
    click(/^Shape the set: Warm-up, 15 min/)
    expect(screen.getByRole('switch', { name: 'Match keys' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    click('All tracks')
    click('Rebuild')
    expect(setOrder()).toHaveLength(5)
  })

  it('asks before replacing unsaved work', async () => {
    const before = setOrder()
    await save()
    moveTo(before[4]!, 1)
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

  // Chrome and Edge: files come with handles that can be reopened with permission.
  describe('getting the files back', () => {
    /** The folder the tracks are in, as the browser hands it out on a later visit. */
    const musicFolder = (answer: PermissionState, state: PermissionState = 'prompt') => {
      const handle = (name: string) => ({
        kind: 'file',
        name,
        getFile: async () => new File([name], name),
        queryPermission: async () => state,
      })
      const root = {
        kind: 'directory',
        name: 'Techno',
        isSameEntry: async (other: unknown) => other === root,
        queryPermission: async () => state,
        requestPermission: vi.fn(async () => (state = answer)),
        getFileHandle: async (name: string) => handle(name),
      }
      return { root: root as typeof root & FileSystemDirectoryHandle, handle }
    }
    const comeBack = async (links: Pick<FileLink, 'handle' | 'root'>) => {
      const order = setOrder()
      await save()
      cleanup()
      order.forEach((id) => db.links.set(id, { hash: id, relativePath: `${id}.mp3`, ...links }))
      renderBuilder()
      await openSaved('My set')
      await waitFor(() => expect(setOrder()).toEqual(order))
      return order
    }
    const previews = () => screen.queryAllByLabelText('Preview transition').length
    const warnsOnLeaving = () =>
      !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

    it('takes one click and one permission for a folder', async () => {
      const { root } = musicFolder('granted')
      const order = await comeBack({ root })
      expect(previews()).toBe(0)
      fireEvent.click(await screen.findByRole('button', { name: 'Reconnect my tracks' }))
      await waitFor(() => expect(previews()).toBe(order.length - 1))
      expect(root.requestPermission).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('button', { name: /^Reconnect/ })).toBeNull()
      expect(setOrder()).toEqual(order)
      expect(aside()).toBeNull()
      expect(warnsOnLeaving()).toBe(false)
    })

    it('takes no click at all once the browser allows it on every visit', async () => {
      const { root } = musicFolder('granted', 'granted')
      const order = await comeBack({ root })
      await waitFor(() => expect(previews()).toBe(order.length - 1))
      expect(root.requestPermission).not.toHaveBeenCalled()
    })

    it('lets the DJ pick the folder after a no', async () => {
      const { root } = musicFolder('denied')
      await comeBack({ root })
      fireEvent.click(await screen.findByRole('button', { name: 'Reconnect my tracks' }))
      await screen.findByText(/pick their folder/)

      const pick = vi.fn().mockRejectedValue(new DOMException('', 'AbortError'))
      vi.stubGlobal('showDirectoryPicker', pick)
      click('Reconnect my tracks')
      await screen.findByText(/No folder picked/)
      expect(pick).toHaveBeenCalledTimes(1)
      expect(root.requestPermission).toHaveBeenCalledTimes(1)
      vi.unstubAllGlobals()
    })

    it('opens the picker where the files are when they were added one by one', async () => {
      const file = musicFolder('granted').handle('x.mp3') as unknown as FileSystemFileHandle
      await comeBack({ handle: file })
      const pick = vi.fn().mockResolvedValue({ name: 'Empty', async *values() {} })
      vi.stubGlobal('showDirectoryPicker', pick)
      fireEvent.click(await screen.findByRole('button', { name: 'Reconnect my tracks' }))
      await screen.findByText(/None of this set’s tracks/)
      expect(pick).toHaveBeenCalledWith({ id: 'music', startIn: file })
      expect(screen.getByRole('button', { name: 'Reconnect my tracks' })).toBeEnabled()
      vi.unstubAllGlobals()
    })
  })
})
