/** A local audio file selected by the user, normalized across picker paths. */
export interface TrackFile {
  /** Stable identity = content hash; also the feature-cache key. */
  id: string
  /** The underlying File (stays on device; only derived features are ever uploaded). */
  file: File
  /** Original filename. */
  name: string
  /**
   * Path within the folder the user picked, '/'-separated (e.g. "Deep/x.mp3"),
   * or just the filename when files were picked individually. Exports join it
   * onto the user's music-folder path.
   */
  relativePath: string
  /** Name of the folder picked with "Add folder", when that's how it was added. */
  folder?: string
  /** Size in bytes. */
  size: number
  /** Content hash (first+last chunk + size). */
  contentHash: string
  /** Best-effort tags for display only — never trusted for analysis (per PRD F1). */
  tags: TrackTags
  /**
   * File System Access handle when available, so the file can be re-read across a
   * session (e.g. junction preview) without re-prompting. Undefined on the
   * `<input>` fallback path.
   */
  handle?: FileSystemFileHandle
  /** The folder picked with "Add folder", where the browser hands it out. */
  root?: FileSystemDirectoryHandle
}

/** Metadata read from the file's tags. All optional; display-only. */
export interface TrackTags {
  title?: string
  artist?: string
  /** BPM as tagged by the DJ's library — shown, never used for sequencing. */
  bpm?: number
  /** Key as tagged — shown, never used for sequencing. */
  key?: string
  /** Genre as tagged (the file's own tag, not detected) — for catalog metadata. */
  genre?: string
  /** Object URL of embedded cover art, if the file has any (client-side only). */
  cover?: string
}
