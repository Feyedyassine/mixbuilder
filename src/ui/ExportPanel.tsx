import { useState, type FormEvent } from 'react'
import { parseMusicFolder, type MusicFolder } from '@/export/paths'
import { loadMusicFolderInput, saveMusicFolderInput } from '@/storage/music-folder'
import { trackEvent } from '@/lib/analytics'
import { TIP_URL, tipClicked } from '@/lib/tip'

// Export options. Formats come first and download in one click. Browsers can't see
// where files live, so a playlist only points at the real files if the user pastes
// their music folder's path (remembered). We ask for it only where its absence
// breaks the import: rekordbox XML needs absolute paths. An M3U8 works without it
// when saved next to the tracks, so that gets a tip after the download instead.

export type ExportKind = 'm3u8' | 'rekordbox' | 'sheet'

type Platform = 'windows' | 'mac' | 'other'

function platform(): Platform {
  const ua = navigator.userAgent
  return /Windows/i.test(ua) ? 'windows' : /Macintosh|Mac OS X/i.test(ua) ? 'mac' : 'other'
}

const EXAMPLE: Record<Platform, string> = {
  windows: 'C:\\Users\\you\\Music',
  mac: '/Users/you/Music',
  other: '/home/you/Music',
}

const COPY_TIP: Record<Platform, string> = {
  windows: 'In File Explorer, Shift + right-click the folder → “Copy as path”.',
  mac: 'In Finder, right-click the folder, hold Option → “Copy … as Pathname”.',
  other: 'Copy the folder’s full path from your file manager.',
}

const FORMATS: { kind: ExportKind; title: string; detail: string }[] = [
  { kind: 'rekordbox', title: 'Rekordbox XML', detail: 'Playlist with BPM and key' },
  { kind: 'm3u8', title: 'M3U8 playlist', detail: 'Serato, Traktor, VirtualDJ and more' },
  { kind: 'sheet', title: 'Set sheet', detail: 'Printable tracklist with keys and mix notes' },
]

/** Names the folder when the tracks all came from one "Add folder". */
const folderPhrase = (folders: string[]) =>
  folders.length === 1 ? `your “${folders[0]}” folder` : 'the folder your tracks are in'

type View =
  | { name: 'formats' }
  /** Editing the remembered folder path. */
  | { name: 'folder' }
  /** Rekordbox was picked without a folder path. */
  | { name: 'rekordbox' }
  | { name: 'done'; kind: 'm3u8' | 'rekordbox'; linked: boolean }

const primary =
  'rounded-lg bg-signal-500 px-3 py-1.5 text-sm font-semibold text-neutral-950 transition hover:bg-signal-400 disabled:cursor-not-allowed disabled:opacity-40'
const quiet = 'text-xs text-neutral-400 underline underline-offset-2 hover:text-neutral-200'

export default function ExportPanel({
  folders,
  onExport,
  onClose,
}: {
  /** Names of the folders the set's tracks were added from (via "Add folder"). */
  folders: string[]
  onExport: (kind: ExportKind, folder: MusicFolder | null) => void
  onClose: () => void
}) {
  const [input, setInput] = useState(loadMusicFolderInput)
  const [view, setView] = useState<View>({ name: 'formats' })
  const folder = parseMusicFolder(input)

  const change = (value: string) => {
    setInput(value)
    saveMusicFolderInput(value)
  }

  const run = (kind: ExportKind, withFolder: MusicFolder | null) => {
    onExport(kind, withFolder)
    if (kind === 'sheet') onClose()
    else setView({ name: 'done', kind, linked: !!withFolder })
  }

  const pick = (kind: ExportKind) => {
    if (kind === 'rekordbox' && !folder) {
      trackEvent('export_folder_prompted')
      setView({ name: 'rekordbox' })
      return
    }
    run(kind, folder)
  }

  if (view.name === 'done') {
    return (
      <div className="space-y-3 p-3" role="status">
        <p className="text-sm font-semibold text-neutral-100">Downloaded</p>
        <p className="text-xs text-neutral-400">
          {view.kind === 'rekordbox'
            ? 'In rekordbox, open Preferences → Advanced → Database → rekordbox xml and choose this file. Your set then shows up in the sidebar.'
            : view.linked
              ? 'Import it into your DJ software. It points straight at your files.'
              : `Move this file into ${folderPhrase(folders)} before you import it, so your DJ software can find the tracks.`}
        </p>
        {view.kind === 'rekordbox' && !view.linked && (
          <p className="text-xs text-signal-500">
            Tracks will show as missing until you relocate them in rekordbox.
          </p>
        )}
        <div className="flex items-center gap-3">
          <button className={primary} onClick={onClose}>
            Done
          </button>
          <button className={quiet} onClick={() => setView({ name: 'formats' })}>
            Export another format
          </button>
        </div>
        {/* Right after a set is done is when a thank-you comes most naturally. */}
        <p className="border-t border-neutral-800 pt-2 text-[11px] text-neutral-500">
          Enjoyed it?{' '}
          <a
            href={TIP_URL}
            target="_blank"
            rel="noreferrer"
            onClick={() => tipClicked('export')}
            className="text-signal-500 underline underline-offset-2 hover:text-signal-400"
          >
            Buy me a coffee ☕
          </a>
        </p>
      </div>
    )
  }

  if (view.name === 'rekordbox' || view.name === 'folder') {
    const forRekordbox = view.name === 'rekordbox'
    const submit = (e: FormEvent) => {
      e.preventDefault()
      if (!folder) return
      if (forRekordbox) run('rekordbox', folder)
      else setView({ name: 'formats' })
    }
    return (
      <form className="space-y-3 p-3" onSubmit={submit}>
        <FolderField
          value={input}
          onChange={change}
          valid={!!folder}
          folders={folders}
          title={
            forRekordbox ? 'Rekordbox needs to know where your tracks are' : 'Your music folder'
          }
        />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={primary} disabled={!folder}>
            {forRekordbox ? 'Download' : 'Save'}
          </button>
          {forRekordbox ? (
            <button type="button" className={quiet} onClick={() => run('rekordbox', null)}>
              Download without it
            </button>
          ) : (
            <button type="button" className={quiet} onClick={() => setView({ name: 'formats' })}>
              Back
            </button>
          )}
        </div>
        {forRekordbox && (
          <p className="text-[11px] text-neutral-500">
            Without it, your tracks will show as missing until you relocate them in rekordbox.
          </p>
        )}
      </form>
    )
  }

  return (
    <div className="p-1">
      {FORMATS.map((f) => (
        <button
          key={f.kind}
          className="block w-full rounded-lg px-2 py-1.5 text-left transition hover:bg-neutral-800"
          onClick={() => pick(f.kind)}
        >
          <span className="block text-sm text-neutral-200">{f.title}</span>
          <span className="block text-[11px] text-neutral-500">{f.detail}</span>
        </button>
      ))}
      <div className="mt-1 flex items-baseline gap-2 border-t border-neutral-800 px-2 pb-1 pt-2 text-[11px] text-neutral-500">
        {folder ? (
          <>
            <span className="min-w-0 truncate" title={input}>
              Links to {input}
            </span>
            <button className={`${quiet} shrink-0`} onClick={() => setView({ name: 'folder' })}>
              Change
            </button>
          </>
        ) : (
          <button className={quiet} onClick={() => setView({ name: 'folder' })}>
            Link playlists to your music folder
          </button>
        )}
      </div>
    </div>
  )
}

function FolderField({
  value,
  onChange,
  valid,
  folders,
  title,
}: {
  value: string
  onChange: (value: string) => void
  valid: boolean
  folders: string[]
  title: string
}) {
  const os = platform()
  return (
    <div>
      <label htmlFor="music-folder" className="text-sm font-semibold text-neutral-100">
        {title}
      </label>
      <p className="mt-1 text-xs text-neutral-400">
        Paste the full path of {folderPhrase(folders)}. You only do this once. {COPY_TIP[os]}
      </p>
      <input
        id="music-folder"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={EXAMPLE[os]}
        autoFocus
        spellCheck={false}
        autoComplete="off"
        className="mt-2 w-full rounded-lg border border-neutral-800 bg-neutral-950 px-2 py-1.5 font-mono text-xs text-neutral-200 outline-none focus:border-neutral-600"
      />
      {value.trim() && !valid && (
        <p className="mt-1 text-[11px] text-red-400">Paste the full path, e.g. {EXAMPLE[os]}</p>
      )}
    </div>
  )
}
