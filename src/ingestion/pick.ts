import { FS_ACCESS_ACCEPT, INPUT_ACCEPT, isSupportedAudioFile } from './supported'

export interface PickedFile {
  file: File
  handle?: FileSystemFileHandle
  /** Path within the picked folder ("Deep/x.mp3"); the filename for single files. */
  relativePath: string
  /** Name of the picked folder (folder picker only). */
  folder?: string
  /** The picked folder itself, where the browser hands it out (Chrome, Edge). */
  root?: FileSystemDirectoryHandle
  /** The track this is already known to be, even if its tags were edited since. */
  knownHash?: string
}

/** An audio file in a picked folder, not opened yet. */
export interface FolderEntry {
  name: string
  relativePath: string
  open: () => Promise<PickedFile>
}

// The File System Access API isn't in every TS lib.dom, so we access its entry
// points through a narrow typed view of window rather than global augmentation.
interface FileSystemAccessWindow {
  showOpenFilePicker?: (options?: {
    multiple?: boolean
    excludeAcceptAllOption?: boolean
    types?: { description?: string; accept: Record<string, string[]> }[]
  }) => Promise<FileSystemFileHandle[]>
  showDirectoryPicker?: (options?: {
    id?: string
    startIn?: FileSystemHandle
  }) => Promise<FileSystemDirectoryHandle>
}

function fsAccess(): FileSystemAccessWindow {
  return window as unknown as FileSystemAccessWindow
}

/** Chrome/Edge expose the File System Access API; Firefox/Safari fall back. */
export function isFileSystemAccessSupported(): boolean {
  return typeof window !== 'undefined' && typeof fsAccess().showOpenFilePicker === 'function'
}

/**
 * Whether a whole folder can be picked: natively in Chrome and Edge, or through a file
 * input in other desktop browsers (phones accept the input but can't pick a folder).
 */
export function isDirectoryPickerSupported(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof fsAccess().showDirectoryPicker === 'function') return true
  return (
    'webkitdirectory' in HTMLInputElement.prototype &&
    window.matchMedia?.('(pointer: fine)').matches === true
  )
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

/** Prompt the user to select one or more audio files. */
export async function pickAudioFiles(): Promise<PickedFile[]> {
  const showOpenFilePicker = fsAccess().showOpenFilePicker
  if (!showOpenFilePicker) return pickViaInput()

  let handles: FileSystemFileHandle[]
  try {
    handles = await showOpenFilePicker({
      multiple: true,
      types: [{ description: 'Audio', accept: FS_ACCESS_ACCEPT }],
    })
  } catch (error) {
    if (isAbort(error)) return []
    throw error
  }

  const picked = await Promise.all(
    handles.map(async (handle) => {
      const file = await handle.getFile()
      return { file, handle, relativePath: file.name }
    }),
  )
  return picked.filter(({ file }) => isSupportedAudioFile(file))
}

/** Prompt for a folder and collect its supported audio, subfolders included. */
export async function pickAudioDirectory(): Promise<PickedFile[]> {
  if (!isDirectoryPickerSupported()) return pickViaInput()
  const entries = (await chooseFolder()) ?? []
  return Promise.all(entries.map((e) => e.open()))
}

/**
 * Prompt for a folder and list its audio files without opening them. Null when the user
 * cancels. `startIn` opens the picker where that file is, if the browser can.
 */
export async function chooseFolder(startIn?: FileSystemHandle): Promise<FolderEntry[] | null> {
  const showDirectoryPicker = fsAccess().showDirectoryPicker
  if (!showDirectoryPicker) return chooseFolderViaInput()

  let root: FileSystemDirectoryHandle
  try {
    root = await showDirectoryPicker({ id: 'music', ...(startIn ? { startIn } : {}) })
  } catch (error) {
    if (isAbort(error)) return null
    throw error
  }
  const out: FolderEntry[] = []
  await listAudio(root, root, '', out)
  return out
}

async function listAudio(
  dir: FileSystemDirectoryHandle,
  root: FileSystemDirectoryHandle,
  prefix: string,
  out: FolderEntry[],
): Promise<void> {
  // values() is a standard async iterator on the directory handle.
  for await (const entry of dir.values()) {
    if (entry.kind === 'directory') {
      await listAudio(entry, root, `${prefix}${entry.name}/`, out)
    } else if (isSupportedAudioFile(entry)) {
      const relativePath = prefix + entry.name
      out.push({
        name: entry.name,
        relativePath,
        open: async () => ({
          file: await entry.getFile(),
          handle: entry,
          relativePath,
          folder: root.name,
          root,
        }),
      })
    }
  }
}

/** Safari and Firefox: a file input that takes a folder. */
async function chooseFolderViaInput(): Promise<FolderEntry[] | null> {
  const files = await chooseViaInput((input) => {
    input.webkitdirectory = true
  })
  return (
    files &&
    files.filter(isSupportedAudioFile).map((file) => {
      const [folder, ...inside] = file.webkitRelativePath.split('/')
      const relativePath = inside.join('/') || file.name
      return {
        name: file.name,
        relativePath,
        open: () => Promise.resolve({ file, relativePath, ...(folder ? { folder } : {}) }),
      }
    })
  )
}

/** Several files at once, as entries: for phones, which can't pick a folder. */
export async function chooseFiles(): Promise<FolderEntry[] | null> {
  const picked = await pickAudioFiles()
  if (picked.length === 0) return null
  return picked.map((p) => ({
    name: p.file.name,
    relativePath: p.relativePath,
    open: () => Promise.resolve(p),
  }))
}

async function pickViaInput(): Promise<PickedFile[]> {
  const files = await chooseViaInput((input) => {
    input.accept = INPUT_ACCEPT
  })
  return (files ?? [])
    .filter(isSupportedAudioFile)
    .map((file) => ({ file, relativePath: file.name }))
}

/** Null when the user cancels. */
function chooseViaInput(configure: (input: HTMLInputElement) => void): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    configure(input)
    input.addEventListener('cancel', () => resolve(null))
    input.addEventListener('change', () => resolve(Array.from(input.files ?? [])))
    input.click()
  })
}
