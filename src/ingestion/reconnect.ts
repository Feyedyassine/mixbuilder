import { runWithConcurrency } from '@/lib/concurrency'
import type { FileLink } from '@/storage/file-links'
import { computeContentHash } from './hash'
import type { FolderEntry, PickedFile } from './pick'

// Getting a reopened set's files back. The browser forgets them between visits; Chrome
// and Edge keep links we can reopen with permission.
//
// Permission is only ever requested for folders, where one question covers everything
// and can be answered with "Allow on every visit". Files that were added one by one get
// one question each (checked in Chrome 158), so for those the DJ points us at the folder
// instead, and from then on the set has a folder link too.
//
// DJ software writes tags into the files, which changes their fingerprint. A file still
// in the same place is taken to be the same track, and so is one in a chosen folder with
// the same name and length.

// Not in TypeScript's DOM types yet.
interface WithPermission {
  queryPermission?: (d: { mode: 'read' }) => Promise<PermissionState>
  requestPermission?: (d: { mode: 'read' }) => Promise<PermissionState>
}

async function allowed(handle: FileSystemHandle, ask: boolean): Promise<boolean> {
  const h = handle as FileSystemHandle & WithPermission
  if (!h.queryPermission) return false
  if ((await h.queryPermission({ mode: 'read' })) === 'granted') return true
  return ask && (await h.requestPermission?.({ mode: 'read' })) === 'granted'
}

async function openInside(
  root: FileSystemDirectoryHandle,
  relativePath: string,
): Promise<PickedFile> {
  const parts = relativePath.split('/')
  const name = parts.pop()!
  let dir = root
  for (const part of parts) dir = await dir.getDirectoryHandle(part)
  const handle = await dir.getFileHandle(name)
  return { file: await handle.getFile(), handle, relativePath, folder: root.name, root }
}

/**
 * Open linked files. Without `ask`, only what the browser already allows; with it (from
 * a click), each folder is asked for once. Files that moved are left out.
 */
export async function openLinked(links: FileLink[], ask: boolean): Promise<PickedFile[]> {
  const folders: { root: FileSystemDirectoryHandle; ok: boolean }[] = []
  const found: PickedFile[] = []
  for (const link of links) {
    try {
      if (link.root) {
        let folder
        for (const f of folders) if (await f.root.isSameEntry(link.root)) folder = f
        if (!folder) {
          folder = { root: link.root, ok: await allowed(link.root, ask) }
          folders.push(folder)
        }
        if (folder.ok) {
          const picked = await openInside(folder.root, link.relativePath)
          found.push({ ...picked, knownHash: link.hash })
        }
      } else if (link.handle && (await allowed(link.handle, false))) {
        const file = await link.handle.getFile()
        const { handle, relativePath, hash } = link
        found.push({ file, handle, relativePath, knownHash: hash })
      }
    } catch {
      // Moved, renamed or deleted since; the folder picker can still find it.
    }
  }
  return found
}

export interface WantedTrack {
  hash: string
  /** Empty for sets saved from a share link, which carry no file names. */
  fileName: string
  /** From its analysis, when there is one in this browser. */
  durationSec?: number
}

/** Files to fingerprint when names don't settle it, so a huge library stays quick. */
const MAX_UNNAMED = 300
/** Decoders disagree slightly on length; different songs rarely share one this closely. */
const SAME_LENGTH_SEC = 1

/** A file's length from its header, without decoding it. */
function readDuration(file: File): Promise<number | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const audio = new Audio()
    const finish = (sec?: number) => {
      URL.revokeObjectURL(url)
      resolve(sec)
    }
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => finish(audio.duration)
    audio.onerror = () => finish()
    setTimeout(finish, 5000) // some phones never load it without a tap
    audio.src = url
  })
}

/**
 * Pick a set's tracks out of a folder: by content, so renamed copies are found and
 * unrelated files with the same name aren't; then by name and length, for files whose
 * tags were edited. Files with other names are only read if some are still missing.
 */
export async function findInFolder(
  entries: FolderEntry[],
  wanted: WantedTrack[],
): Promise<PickedFile[]> {
  const missing = new Map(wanted.map((w) => [w.hash, w]))
  const names = new Set(wanted.map((w) => w.fileName.toLowerCase()))
  const isNamed = (e: FolderEntry) => names.has(e.name.toLowerCase())
  const found: PickedFile[] = []

  /** Returns the files that matched nothing. */
  const matchByContent = async (group: FolderEntry[]) => {
    const rest: PickedFile[] = []
    await runWithConcurrency(group, 6, async (entry) => {
      if (missing.size === 0) return
      try {
        const picked = await entry.open()
        const hash = await computeContentHash(picked.file)
        if (missing.delete(hash)) found.push({ ...picked, knownHash: hash })
        else rest.push(picked)
      } catch {
        // Unreadable file: skip it.
      }
    })
    return rest
  }

  const edited = await matchByContent(entries.filter(isNamed))
  for (const { hash, fileName, durationSec } of [...missing.values()]) {
    if (durationSec === undefined) continue
    for (const picked of edited) {
      if (picked.file.name.toLowerCase() !== fileName.toLowerCase()) continue
      const length = await readDuration(picked.file)
      if (length === undefined || Math.abs(length - durationSec) > SAME_LENGTH_SEC) continue
      missing.delete(hash)
      found.push({ ...picked, knownHash: hash })
      break
    }
  }
  await matchByContent(entries.filter((e) => !isNamed(e)).slice(0, MAX_UNNAMED))
  return found
}
