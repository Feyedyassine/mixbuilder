import type { TrackFile } from '@/ingestion/types'

// Where a saved set's files are, so a later visit can open them again (Chrome and Edge).
// Only links are kept — the browser's own file and folder handles — never audio, and
// using one still needs the browser's permission. A separate database from the features
// and sets, so adding it can't disturb tabs that are open on an older version.

const DB_NAME = 'mixbuilder-files'
const STORE = 'links'

export interface FileLink {
  hash: string
  /** Path within the folder it was added from; the file name for single files. */
  relativePath: string
  handle?: FileSystemFileHandle
  /** The folder picked with "Add folder". One permission covers everything in it. */
  root?: FileSystemDirectoryHandle
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'hash' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/** Remember where these tracks are. Those added without a handle (Safari, Firefox) are skipped. */
export async function rememberFiles(tracks: TrackFile[]): Promise<void> {
  const links = tracks.flatMap((t): FileLink[] =>
    t.handle
      ? [
          {
            hash: t.contentHash,
            relativePath: t.relativePath,
            handle: t.handle,
            ...(t.root ? { root: t.root } : {}),
          },
        ]
      : [],
  )
  if (links.length === 0) return
  const db = await open()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      for (const link of links) tx.objectStore(STORE).put(link)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

/** Known links for these tracks; those never remembered are left out. */
export async function getFileLinks(hashes: string[]): Promise<FileLink[]> {
  const db = await open()
  try {
    const store = db.transaction(STORE, 'readonly').objectStore(STORE)
    const links = await Promise.all(
      hashes.map(
        (hash) =>
          new Promise<FileLink | undefined>((resolve, reject) => {
            const req = store.get(hash) as IDBRequest<FileLink | undefined>
            req.onsuccess = () => resolve(req.result)
            req.onerror = () => reject(req.error)
          }),
      ),
    )
    return links.filter((l) => l !== undefined)
  } finally {
    db.close()
  }
}
