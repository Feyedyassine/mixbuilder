import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computeContentHash } from '@/ingestion/hash'
import { ingestFiles } from '@/ingestion/ingest'
import { chooseFolder, type FolderEntry } from '@/ingestion/pick'
import { findInFolder, openLinked } from '@/ingestion/reconnect'
import { getFileLinks, rememberFiles } from '@/storage/file-links'

// A DJ's music folder, saved and opened again. The browser's private file system stands
// in for the disk: same handles, really stored in IndexedDB, minus the native dialogs.

let root: FileSystemDirectoryHandle
const asks = vi.fn<(name: string) => PermissionState>()
const granted = new Set<string>()

async function write(dir: FileSystemDirectoryHandle, name: string, content: string) {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable()
  await w.write(content)
  await w.close()
}

beforeEach(async () => {
  const disk = await navigator.storage.getDirectory()
  root = await disk.getDirectoryHandle(`Techno-${crypto.randomUUID()}`, { create: true })
  await write(root, 'a.mp3', `a ${root.name}`)
  await write(await root.getDirectoryHandle('Deep', { create: true }), 'b.mp3', `b ${root.name}`)
  granted.clear()
  asks.mockReset().mockReturnValue('granted')
  const proto = FileSystemHandle.prototype as unknown as Record<string, unknown>
  vi.spyOn(proto as { queryPermission: () => unknown }, 'queryPermission').mockImplementation(
    async function (this: FileSystemHandle) {
      return granted.has(this.name) ? 'granted' : 'prompt'
    },
  )
  vi.spyOn(proto as { requestPermission: () => unknown }, 'requestPermission').mockImplementation(
    async function (this: FileSystemHandle) {
      return asks(this.name)
    },
  )
  vi.stubGlobal('showDirectoryPicker', async () => root)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Add the folder and save: what the first visit leaves behind. */
async function firstVisit({ asFiles = false } = {}) {
  const entries = (await chooseFolder())!
  const tracks = await ingestFiles(await Promise.all(entries.map((e) => e.open())))
  await rememberFiles(asFiles ? tracks.map((t) => ({ ...t, root: undefined })) : tracks)
  return tracks.map((t) => t.contentHash)
}

describe('reopening a saved set’s files', () => {
  it('asks once for the folder, then opens everything in it', async () => {
    const hashes = await firstVisit()
    const links = await getFileLinks([...hashes, 'never-seen'])
    expect(links).toHaveLength(2)

    expect(await openLinked(links, false)).toEqual([])
    expect(asks).not.toHaveBeenCalled()

    const found = await openLinked(links, true)
    expect(asks.mock.calls).toEqual([[root.name]])
    expect(found.map((f) => f.relativePath).sort()).toEqual(['Deep/b.mp3', 'a.mp3'])
    expect(found.map((f) => f.knownHash).sort()).toEqual([...hashes].sort())
  })

  it('needs no click once the browser allows the folder on every visit', async () => {
    const links = await getFileLinks(await firstVisit())
    granted.add(root.name)
    expect(await openLinked(links, false)).toHaveLength(2)
    expect(asks).not.toHaveBeenCalled()
  })

  it('asks only once when the answer is no', async () => {
    const links = await getFileLinks(await firstVisit())
    asks.mockReturnValue('denied')
    expect(await openLinked(links, true)).toEqual([])
    expect(asks).toHaveBeenCalledTimes(1)
  })

  it('never asks file by file for tracks that were added one by one', async () => {
    const links = await getFileLinks(await firstVisit({ asFiles: true }))
    expect(links).toHaveLength(2)
    expect(await openLinked(links, true)).toEqual([])
    expect(asks).not.toHaveBeenCalled()
  })

  it('still knows a track after its tags were edited, and skips one that moved', async () => {
    const hashes = await firstVisit()
    const links = await getFileLinks(hashes)
    await write(root, 'a.mp3', 'same song, new tags')
    await (await root.getDirectoryHandle('Deep')).removeEntry('b.mp3')

    const [track, ...others] = await ingestFiles(await openLinked(links, true))
    expect(others).toEqual([])
    expect(hashes).toContain(track!.contentHash)
    expect(await track!.file.text()).toBe('same song, new tags')
  })

  it('turns tracks added one by one into a folder link once the folder is picked', async () => {
    const hashes = await firstVisit({ asFiles: true })
    const wanted = hashes.map((hash) => ({ hash, fileName: '' }))
    await rememberFiles(await ingestFiles(await findInFolder((await chooseFolder())!, wanted)))

    expect(await openLinked(await getFileLinks(hashes), true)).toHaveLength(2)
    expect(asks).toHaveBeenCalledTimes(1)
  })
})

const file = (name: string, content: BlobPart) => new File([content], name)
const entry = (f: File, folder = ''): FolderEntry => ({
  name: f.name,
  relativePath: folder + f.name,
  open: vi.fn(async () => ({ file: f, relativePath: folder + f.name })),
})
const hashOf = (content: string) => computeContentHash(new Blob([content]))
/** A silent WAV: 8 kHz, 8-bit mono, so one byte is one sample. */
function silence(sec: number): ArrayBuffer {
  const rate = 8000
  const bytes = new Uint8Array(44 + sec * rate).fill(128, 44)
  const view = new DataView(bytes.buffer)
  const text = (at: number, s: string) => bytes.set(new TextEncoder().encode(s), at)
  text(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate, true)
  view.setUint16(32, 1, true)
  view.setUint16(34, 8, true)
  text(36, 'data')
  view.setUint32(40, sec * rate, true)
  return bytes.buffer
}
const pathsByHash = (found: Awaited<ReturnType<typeof findInFolder>>) =>
  Object.fromEntries(found.map((f) => [f.knownHash, f.relativePath]))

describe('findInFolder', () => {
  it('tells same-named files apart by content and leaves the rest of the library unread', async () => {
    const hash = await hashOf('the one')
    const other = entry(file('unrelated.mp3', 'x'))
    const found = await findInFolder(
      [entry(file('A.mp3', 'another'), 'Old/'), entry(file('a.MP3', 'the one'), 'New/'), other],
      [{ hash, fileName: 'a.mp3' }],
    )
    expect(pathsByHash(found)).toEqual({ [hash]: 'New/a.MP3' })
    expect(other.open).not.toHaveBeenCalled()
  })

  it('finds renamed files, and tracks saved without a file name', async () => {
    const [a, b] = [await hashOf('a'), await hashOf('b')]
    const found = await findInFolder(
      [entry(file('renamed.mp3', 'a')), entry(file('b.mp3', 'b'))],
      [
        { hash: a, fileName: 'a.mp3' },
        { hash: b, fileName: '' },
      ],
    )
    expect(pathsByHash(found)).toEqual({ [a]: 'renamed.mp3', [b]: 'b.mp3' })
  })

  it('accepts a file whose tags were edited only if its length still matches', async () => {
    const found = await findInFolder(
      [entry(file('edited.wav', silence(3))), entry(file('01.wav', silence(2)))],
      [
        { hash: 'edited', fileName: 'edited.wav', durationSec: 3.2 },
        { hash: 'other', fileName: '01.wav', durationSec: 5 },
      ],
    )
    expect(pathsByHash(found)).toEqual({ edited: 'edited.wav' })
  })

  it('skips files that cannot be read', async () => {
    const hash = await hashOf('a')
    const broken = { ...entry(file('a.mp3', 'a')), open: () => Promise.reject(new Error('gone')) }
    const found = await findInFolder(
      [broken, entry(file('a.mp3', 'a'), 'Copy/')],
      [{ hash, fileName: 'a.mp3' }],
    )
    expect(pathsByHash(found)).toEqual({ [hash]: 'Copy/a.mp3' })
  })
})
