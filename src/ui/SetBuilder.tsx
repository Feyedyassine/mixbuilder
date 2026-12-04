import { useEffect, useMemo, useRef, useState } from 'react'
import { isDirectoryPickerSupported, pickAudioDirectory, pickAudioFiles } from '@/ingestion/pick'
import { ingestFiles, type IngestProgress } from '@/ingestion/ingest'
import type { TrackFile } from '@/ingestion/types'
import { disposeAnalysisPool } from '@/analysis/analysis-service'
import { analyzeWithCache } from '@/analysis/cached-analysis'
import type { TrackFeatures } from '@/analysis/feature-schema'
import { defaultPoolSize } from '@/analysis/worker-pool'
import { runWithConcurrency } from '@/lib/concurrency'
import { useSavedSets } from '@/state/saved-sets'
import {
  applyBuild,
  bench,
  insertAt,
  lockedSlots,
  moveTo,
  startOver,
  toggleEdge,
  toggleLock,
  unbench,
  unlockAll,
  useSetEditor,
  type SetEdit,
} from '@/state/set-editor'
import {
  bestInsertIndex,
  optimizeSet,
  sequenceInOrder,
  type AnalyzedTrack,
  type TransitionInfo,
} from '@/sequencing/sequencer'
import { computeFits, type TrackFit } from '@/sequencing/fit'
import { ARC_LABELS, type ArcName } from '@/sequencing/arc'
import { setOverride } from '@/storage/overrides'
import { applyOverride } from '@/storage/feature-resolver'
import { serializeSet, toTrackRef, type SavedTrackRef } from '@/storage/sets-store'
import { buildSetExport, type TrackDisplay } from '@/export/build'
import { toM3U8 } from '@/export/m3u8'
import { toRekordboxXml } from '@/export/rekordbox'
import { toSetSheet } from '@/export/setsheet'
import { downloadText, safeFileStem } from '@/export/download'
import ArcPicker from '@/ui/ArcPicker'
import BenchList, { type BenchRow } from '@/ui/BenchList'
import Hero from '@/ui/Hero'
import {
  HistoryButton,
  LockButton,
  MenuItem,
  OverrideEditor,
  Pill,
  Popover,
  RowMenu,
  TrackCore,
  TransitionConnector,
} from '@/ui/builder-parts'
import { ui } from '@/ui/styles'
import { ArcChart, SectionLegend } from '@/ui/track-visuals'
import { playJunction, type PreviewHandle } from '@/ui/junction-preview'
import { trackEvent } from '@/lib/analytics'
import { registerTrackReceiver } from '@/state/track-handoff'
import ExportPanel, { type ExportKind } from '@/ui/ExportPanel'
import type { MusicFolder } from '@/export/paths'
import { buildSharedSet } from '@/share/build'
import { createShare, shareUrl } from '@/share/api'

type Analysis = TrackFeatures | 'analyzing' | { error: true }

interface Notice {
  text: string
  /** Offer Undo next to the message. */
  undo?: boolean
  /** Row to highlight while the message shows. */
  trackId?: string
}

const NOTICE_MS = 6000

export default function SetBuilder({
  onContentChange,
}: {
  onContentChange?: (hasContent: boolean) => void
}) {
  const [tracks, setTracks] = useState<TrackFile[]>([])
  // What an opened set remembers about its tracks, for those whose files aren't loaded.
  const [savedRefs, setSavedRefs] = useState<ReadonlyMap<string, SavedTrackRef>>(new Map())
  const [analyses, setAnalyses] = useState<Record<string, Analysis>>({})
  const { edit, canUndo, canRedo, commit, undo, redo, reset } = useSetEditor()
  const [arc, setArc] = useState<ArcName>('journey')
  const [progress, setProgress] = useState<IngestProgress | null>(null)
  const [analyzeProgress, setAnalyzeProgress] = useState<{ done: number; total: number } | null>(
    null,
  )
  const [busy, setBusy] = useState(false)
  const [cachedIds, setCachedIds] = useState<Set<string>>(new Set())
  const [setName, setSetName] = useState('My set')
  // The state as last saved or opened; anything else counts as unsaved work.
  const [saved, setSaved] = useState<{ edit: SetEdit; name: string } | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [menuId, setMenuId] = useState<string | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  // A share link is a snapshot of one running order; `for` ties it to that order so
  // any rebuild/reorder naturally shows "Share" again instead of a stale link.
  const [share, setShare] = useState<{
    for: string[]
    status: 'sharing' | 'done' | 'error'
    url?: string
    error?: string
  } | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  const [shareCopied, setShareCopied] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropId, setDropId] = useState<string | null>(null)
  const [openJunction, setOpenJunction] = useState<string | null>(null)
  const previewRef = useRef<PreviewHandle | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const sets = useSavedSets()
  const { registerReceiver } = sets

  const hasSet = edit.order !== null
  const unsaved = hasSet && (!sets.currentId || saved?.edit !== edit || saved.name !== setName)

  // ── derived views ─────────────────────────────────────────────────────────
  const files = useMemo(() => new Map(tracks.map((t) => [t.contentHash, t])), [tracks])
  const display = useMemo(() => {
    const map = new Map<string, TrackDisplay>(savedRefs)
    for (const t of tracks) {
      map.set(t.contentHash, {
        fileName: t.name,
        relativePath: t.relativePath,
        title: t.tags.title ?? t.name,
        artist: t.tags.artist,
      })
    }
    return map
  }, [tracks, savedRefs])
  const featuresOf = (id: string) => {
    const a = analyses[id]
    return isFeatures(a) ? a : undefined
  }
  const titleOf = (id: string) => display.get(id)?.title ?? id

  // The set on screen is always the edited order scored with the current analysis, so
  // every edit and BPM/key correction shows up at once. Tracks without analysis here
  // keep their place in `edit.order` and slot back in once their file is added.
  const built = useMemo(() => {
    if (!edit.order) return null
    const list = edit.order.flatMap((id): AnalyzedTrack[] => {
      const a = analyses[id]
      return isFeatures(a) ? [{ id, features: a }] : []
    })
    return sequenceInOrder(list, { arc: edit.arc })
  }, [edit.order, edit.arc, analyses])

  const libraryIds = useMemo(
    () => [...new Set([...savedRefs.keys(), ...tracks.map((t) => t.contentHash)])],
    [savedRefs, tracks],
  )
  const reserveIds = edit.order ? libraryIds.filter((id) => !edit.order!.includes(id)) : []
  const isNew = (id: string) => !edit.benched.includes(id)
  const newIds = reserveIds.filter((id) => isNew(id) && featuresOf(id))
  /** What a (re)build works with: the set plus new tracks, never the bench. */
  const pool = built
    ? [...built.order.map((t) => t.id), ...newIds]
    : libraryIds.filter((id) => isNew(id) && featuresOf(id))

  // How well each library track sits with the others, before the first build.
  const fitsById = useMemo(() => {
    const fits = new Map<string, TrackFit>()
    if (hasSet) return fits
    const active = libraryIds.flatMap((id): AnalyzedTrack[] => {
      const a = analyses[id]
      return isFeatures(a) && !edit.benched.includes(id) ? [{ id, features: a }] : []
    })
    for (const f of computeFits(active)) fits.set(f.id, f)
    return fits
  }, [hasSet, libraryIds, analyses, edit.benched])

  // ── effects ───────────────────────────────────────────────────────────────
  useEffect(() => disposeAnalysisPool, [])
  useEffect(() => () => previewRef.current?.stop(), [])

  // Tell the shell whether we're past the empty landing (moves the wordmark to
  // the header). setState-in-effect is intentional here — it syncs a layout flag.
  useEffect(() => {
    onContentChange?.(libraryIds.length > 0 || hasSet)
  }, [libraryIds.length, hasSet, onContentChange])

  // Leaving the page (FAQ link, reload, closing the tab) drops the loaded tracks and
  // any unsaved set, so ask the browser to confirm while there's something to lose.
  useEffect(() => {
    if (tracks.length === 0 && !unsaved) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [tracks.length, unsaved])

  // Take tracks a tool page already analyzed (BPM & key finder → "Build a set").
  useEffect(() => {
    registerTrackReceiver(({ tracks: incoming, analyses: incomingAnalyses }) => {
      setTracks((prev) => {
        const byHash = new Map(prev.map((t) => [t.contentHash, t]))
        for (const t of incoming) byHash.set(t.contentHash, t)
        return [...byHash.values()]
      })
      setAnalyses((prev) => ({ ...prev, ...incomingAnalyses }))
    })
    return () => registerTrackReceiver(null)
  }, [])

  // Open a saved set from the header menu, unless the DJ would rather keep working.
  useEffect(() => {
    registerReceiver(({ name, data, features }) => {
      if (
        unsaved &&
        !window.confirm(`Open “${name}”? Your current set has changes you haven't saved.`)
      ) {
        return false
      }
      const order = data.tracks.map((t) => t.hash)
      const inSet = new Set(order)
      const aside = [...(data.bench ?? []), ...data.tracks]
      const opened: SetEdit = {
        order,
        arc: data.arc,
        locked: (data.locked ?? []).filter((id) => inSet.has(id)),
        // Files already loaded belong to other work: bench them, so a rebuild of this
        // set doesn't pull them in uninvited.
        benched: [
          ...new Set([
            ...(data.bench ?? []).map((t) => t.hash),
            ...tracks.map((t) => t.contentHash),
          ]),
        ].filter((id) => !inSet.has(id)),
      }
      setSavedRefs(new Map(aside.map((t) => [t.hash, t])))
      setAnalyses((prev) => ({ ...prev, ...Object.fromEntries(features) }))
      reset(opened)
      setArc(data.arc)
      setSetName(name)
      setSaved({ edit: opened, name })
      setNotice(null)
      return true
    })
    return () => registerReceiver(null)
  }, [registerReceiver, reset, tracks, unsaved])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice])

  // Ctrl/Cmd+Z and Shift+Z (or Ctrl+Y), except while typing or on another page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target?.closest?.('input, textarea, [contenteditable]')) return
      if (!rootRef.current || rootRef.current.closest('.hidden')) return
      const key = e.key.toLowerCase()
      const back = key === 'z' && !e.shiftKey
      const forward = (key === 'z' && e.shiftKey) || key === 'y'
      if (!back && !forward) return
      e.preventDefault()
      setNotice(null)
      if (back) undo()
      else redo()
      trackEvent('set_edited', { action: back ? 'undo' : 'redo' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])

  // ── adding tracks ─────────────────────────────────────────────────────────
  const analyzePending = async (list: TrackFile[]) => {
    const pending = list.filter((t) => !isFeatures(analyses[t.contentHash]))
    if (pending.length === 0) return
    let done = 0
    let failed = 0
    let cached = 0
    const startedAt = performance.now()
    setAnalyzeProgress({ done, total: pending.length })
    try {
      await runWithConcurrency(pending, defaultPoolSize(), async (track) => {
        setAnalyses((p) => ({ ...p, [track.contentHash]: 'analyzing' }))
        try {
          const { features, source } = await analyzeWithCache(track.file, track.contentHash)
          setAnalyses((p) => ({ ...p, [track.contentHash]: features }))
          if (source !== 'fresh') cached += 1
          if (source !== 'fresh') setCachedIds((prev) => new Set(prev).add(track.contentHash))
        } catch {
          failed += 1
          setAnalyses((p) => ({ ...p, [track.contentHash]: { error: true } }))
        } finally {
          done += 1
          setAnalyzeProgress({ done, total: pending.length })
        }
      })
    } finally {
      setAnalyzeProgress(null)
      trackEvent('analysis_complete', {
        track_count: pending.length,
        failed_count: failed,
        cached_count: cached,
        duration_sec: Math.round((performance.now() - startedAt) / 1000),
      })
    }
  }

  const addTracks = async (
    pick: () => Promise<Awaited<ReturnType<typeof pickAudioFiles>>>,
    via: 'files' | 'folder',
  ) => {
    const picked = await pick()
    if (picked.length === 0) return
    trackEvent('tracks_added', { track_count: picked.length, via })
    setBusy(true)
    try {
      const ingested = await ingestFiles(picked, { onProgress: setProgress })
      setTracks((prev) => {
        const byHash = new Map(prev.map((t) => [t.contentHash, t]))
        for (const t of ingested) byHash.set(t.contentHash, t)
        return [...byHash.values()]
      })
      setProgress(null)
      await analyzePending(ingested)
    } finally {
      setBusy(false)
    }
  }

  // ── editing ───────────────────────────────────────────────────────────────
  /** Every set edit goes through here: one undo step, one event, one message. */
  const act = (action: string, change: (s: SetEdit) => SetEdit, message: Notice | null = null) => {
    commit(change)
    setNotice(message)
    trackEvent('set_edited', { action })
  }
  const step = (kind: 'undo' | 'redo') => {
    if (kind === 'undo') undo()
    else redo()
    setNotice(null)
    trackEvent('set_edited', { action: kind })
  }

  const slots = built
    ? lockedSlots(
        built.order.map((t) => t.id),
        edit.locked,
        pool.length,
      )
    : new Map<string, number>()
  const allLocked = hasSet && pool.length > 0 && slots.size === pool.length

  const buildSet = () => {
    if (pool.length < 2) return
    const result = optimizeSet(
      pool.map((id) => ({ id, features: featuresOf(id)! })),
      hasSet ? { arc, slots } : { arc, startId: edit.start, endId: edit.end },
    )
    const order = result.order.map((t) => t.id)
    // Tracks we have no analysis for can't be scored; keep them where they were.
    edit.order?.forEach((id, i) => {
      if (!featuresOf(id)) order.splice(Math.min(i, order.length), 0, id)
    })
    trackEvent('set_built', {
      track_count: pool.length,
      arc,
      pinned_start: !!edit.start,
      pinned_end: !!edit.end,
      rebuild: hasSet,
      locked_count: slots.size,
    })
    if (edit.arc === arc && edit.order?.every((id, i) => id === order[i]) && newIds.length === 0) {
      setNotice({ text: 'Same result: this is already the best order I can find.' })
      return
    }
    commit((s) => applyBuild(s, order, arc))
    setNotice(null)
  }

  // A separate set from here on: saving it won't overwrite the one that was open.
  const beginAgain = () => {
    act('start_over', startOver, { text: 'Back to all your tracks.', undo: true })
    sets.setCurrentId(null)
  }

  const moveTrack = (id: string, targetId: string | undefined) => {
    if (!edit.order || !targetId || id === targetId) return
    const place = edit.order.indexOf(targetId) + 1
    act(
      'move',
      (s) => moveTo(s, id, targetId),
      edit.locked.length === 0
        ? { text: `Locked at #${place}, so rebuilding won't move it.`, trackId: id }
        : null,
    )
  }

  const benchTrack = (id: string) =>
    act('bench', (s) => bench(s, id), {
      text: `Took “${titleOf(id)}” out of the set.`,
      undo: true,
    })

  const addToSet = (id: string) => {
    const features = featuresOf(id)
    if (!features || !built || !edit.order) return
    const at = bestInsertIndex(
      built.order,
      { id, features },
      { arc: edit.arc, locked: new Set(edit.locked) },
    )
    const next = built.order[at]
    const index = next ? edit.order.indexOf(next.id) : edit.order.length
    act('add', (s) => insertAt(s, id, index), {
      text: `Added “${titleOf(id)}” at #${index + 1}.`,
      undo: true,
      trackId: id,
    })
  }

  const correctTrack = async (id: string, bpmStr: string, camelotStr: string) => {
    const current = featuresOf(id)
    if (!current) return
    let bpm = bpmStr.trim() ? Number(bpmStr) : current.tempo.bpm
    if (!Number.isFinite(bpm)) bpm = current.tempo.bpm
    const override = { bpm, camelot: camelotStr.trim() || current.key.camelot }
    setAnalyses((p) => ({ ...p, [id]: applyOverride(current, override) }))
    setEditingId(null)
    setShare(null) // a link made before the correction shows the old values
    await setOverride(id, override).catch(() => {})
  }

  const dropOn = (targetId: string) => {
    if (dragId) moveTrack(dragId, targetId)
    setDragId(null)
    setDropId(null)
  }

  // ── save, preview, export, share ──────────────────────────────────────────
  const refFor = (id: string): SavedTrackRef => {
    const features = featuresOf(id)
    const known = savedRefs.get(id)
    return !features && known ? known : toTrackRef(id, display.get(id), features)
  }

  const saveCurrent = async () => {
    if (!edit.order) return
    const name = setName.trim() || 'My set'
    await sets.save(
      serializeSet(
        { arc: edit.arc, order: edit.order, locked: edit.locked, bench: reserveIds },
        refFor,
      ),
      name,
    )
    setSetName(name)
    setSaved({ edit, name })
    trackEvent('set_saved', { track_count: edit.order.length })
  }

  const previewJunction = (info: TransitionInfo) => {
    previewRef.current?.stop()
    const from = files.get(info.fromId)?.file
    const to = files.get(info.toId)?.file
    if (!from || !to) return
    trackEvent('transition_previewed')
    previewRef.current = playJunction(
      from,
      info.mixPoint.fromStartSec,
      to,
      info.mixPoint.toStartSec,
    )
  }

  const exportAs = (kind: ExportKind, folder: MusicFolder | null) => {
    if (!built) return
    const exp = buildSetExport(built, display, setName)
    trackEvent('set_exported', {
      format: kind,
      track_count: built.order.length,
      with_folder: !!folder,
    })
    const stem = safeFileStem(setName)
    if (kind === 'm3u8') downloadText(`${stem}.m3u8`, toM3U8(exp, folder), 'audio/x-mpegurl')
    else if (kind === 'rekordbox')
      downloadText(`${stem}.xml`, toRekordboxXml(exp, folder), 'application/xml')
    else downloadText(`${stem}.md`, toSetSheet(exp), 'text/markdown')
  }
  // Opens are tracked against set_exported to see whether people give up in the panel.
  const toggleExport = () => {
    if (!exportOpen && built) trackEvent('export_opened', { track_count: built.order.length })
    setExportOpen(!exportOpen)
  }
  // Folders the set's tracks came from (via "Add folder"), for the export hint.
  const exportFolders = [
    ...new Set((built?.order ?? []).flatMap((t) => files.get(t.id)?.folder ?? [])),
  ]

  const shareSet = async () => {
    if (!built || !edit.order) return
    const order = edit.order
    setShareCopied(false)
    setShareOpen(true)
    // Re-opening the popover for the same order reuses its link — no duplicate upload.
    if (share?.for === order && share.status !== 'error') return
    setShare({ for: order, status: 'sharing' })
    try {
      const id = await createShare(buildSharedSet(built, display, setName))
      setShare({ for: order, status: 'done', url: shareUrl(id) })
      trackEvent('set_shared', { track_count: built.order.length })
    } catch (e) {
      setShare({ for: order, status: 'error', error: (e as Error).message })
    }
  }
  const currentShare = share && share.for === edit.order ? share : null

  const copyShareLink = async (url: string) => {
    if (navigator.share && window.matchMedia?.('(pointer: coarse)').matches) {
      await navigator.share({ title: setName, url }).catch(() => {})
      return
    }
    await navigator.clipboard.writeText(url).then(
      () => setShareCopied(true),
      () => {},
    )
  }

  const status = progress
    ? `reading ${progress.done}/${progress.total}`
    : analyzeProgress
      ? `analyzing ${analyzeProgress.done}/${analyzeProgress.total}`
      : null

  if (libraryIds.length === 0 && !hasSet) {
    return (
      <Hero
        onAdd={() => void addTracks(pickAudioFiles, 'files')}
        onAddFolder={
          isDirectoryPickerSupported()
            ? () => void addTracks(pickAudioDirectory, 'folder')
            : undefined
        }
        busy={busy}
        status={status}
      />
    )
  }

  const missing = edit.order && built ? edit.order.length - built.order.length : 0
  const silent = built ? built.order.filter((t) => !files.has(t.id)).length : 0
  const setNote =
    missing > 0
      ? `${missing} of ${edit.order!.length} tracks aren't analyzed in this browser. Add the same files and they'll slot back in.`
      : silent > 0
        ? 'Add the same files again to hear previews.'
        : null
  const arcChanged = hasSet && arc !== edit.arc
  const wantsRebuild = arcChanged || newIds.length > 0

  const benchRows: BenchRow[] = reserveIds
    .map((id): BenchRow => {
      const a = analyses[id]
      return {
        id,
        title: titleOf(id),
        artist: display.get(id)?.artist,
        cover: files.get(id)?.tags.cover,
        features: featuresOf(id),
        status: isFeatures(a)
          ? 'ready'
          : a === 'analyzing'
            ? 'analyzing'
            : a
              ? 'failed'
              : 'unavailable',
        isNew: isNew(id),
      }
    })
    .sort((a, b) => Number(b.isNew) - Number(a.isNew))

  return (
    <div ref={rootRef} className="mx-auto w-full max-w-3xl">
      {/* ── Console ─────────────────────────────────────────────── */}
      <div className="mb-5 rounded-xl border border-neutral-800 bg-neutral-900/95 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            className={ui.ghost}
            onClick={() => void addTracks(pickAudioFiles, 'files')}
            disabled={busy}
          >
            + Add tracks
          </button>
          {isDirectoryPickerSupported() && (
            <button
              className={ui.ghost}
              onClick={() => void addTracks(pickAudioDirectory, 'folder')}
              disabled={busy}
            >
              Folder
            </button>
          )}
          {status && (
            <span
              className={`font-mono text-xs ${
                status.startsWith('analyzing') ? 'animate-pulse text-purple-400' : 'text-signal-500'
              }`}
            >
              {status}
            </span>
          )}
          {(hasSet || canUndo || canRedo) && (
            <div className="ml-auto flex items-center gap-1.5">
              {hasSet && (
                <button
                  className="px-2 text-xs text-neutral-500 transition hover:text-neutral-200"
                  onClick={beginAgain}
                  title="Back to all your tracks, to build from scratch"
                >
                  Start over
                </button>
              )}
              <HistoryButton kind="undo" onClick={() => step('undo')} disabled={!canUndo} />
              <HistoryButton kind="redo" onClick={() => step('redo')} disabled={!canRedo} />
            </div>
          )}
        </div>

        <div className="mt-3 flex items-end gap-3">
          <div className="min-w-0 flex-1">
            <ArcPicker value={arc} onChange={setArc} />
          </div>
          <button
            className={`${ui.build} ${wantsRebuild ? 'ring-2 ring-signal-400 ring-offset-2 ring-offset-neutral-950' : ''}`}
            onClick={buildSet}
            disabled={busy || pool.length < 2 || allLocked}
            title={
              pool.length < 2
                ? 'Add at least 2 analyzed tracks'
                : allLocked
                  ? 'Every track is locked. Unlock some to rebuild'
                  : slots.size > 0
                    ? 'Reorders everything except your locked tracks'
                    : undefined
            }
          >
            {hasSet ? 'Rebuild' : 'Build set'}
            <span className="ml-1.5 font-mono text-xs opacity-70">{pool.length}</span>
          </button>
        </div>
      </div>

      {/* ── Set header (arc band) ───────────────────────────────── */}
      {built && (
        <div className="mb-4 rounded-xl border border-neutral-800 bg-neutral-900/95 p-4">
          {setNote && <p className="mb-2 text-xs text-signal-500">{setNote}</p>}
          <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono text-lg tabular-nums text-signal-500">
              {built.transitions.length > 0 ? `${(built.totalScore * 100).toFixed(0)}%` : '—'}
            </span>
            <span className="text-sm text-neutral-400">
              flow · {ARC_LABELS[edit.arc]} · {edit.order!.length} tracks
            </span>
            <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
              <input
                value={setName}
                onChange={(e) => setSetName(e.target.value)}
                className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-2 py-1 text-sm outline-none focus:border-neutral-600 sm:w-28"
                placeholder="Set name"
              />
              <button
                className={ui.ghost}
                onClick={() => void saveCurrent()}
                disabled={!unsaved}
                title="Saved in this browser"
              >
                {!unsaved ? 'Saved' : sets.currentId ? 'Update' : 'Save'}
              </button>
              <div className="relative">
                <button
                  className={ui.ghost}
                  onClick={() => void shareSet()}
                  disabled={currentShare?.status === 'sharing' || built.order.length < 2}
                >
                  {currentShare?.status === 'sharing' ? 'Sharing…' : 'Share'}
                </button>
                {shareOpen && currentShare && currentShare.status !== 'sharing' && (
                  <Popover onClose={() => setShareOpen(false)} width="sm:w-80" sheet>
                    <div className="space-y-2 p-2">
                      {currentShare.status === 'done' && currentShare.url ? (
                        <>
                          <div className="flex gap-1">
                            <input
                              readOnly
                              value={currentShare.url}
                              onFocus={(e) => e.currentTarget.select()}
                              className="min-w-0 flex-1 rounded-lg border border-neutral-800 bg-neutral-950 px-2 py-1 font-mono text-xs text-neutral-300 outline-none"
                            />
                            <button
                              className={ui.ghost}
                              onClick={() => void copyShareLink(currentShare.url!)}
                            >
                              {shareCopied ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                          <p className="text-xs text-neutral-500">
                            Anyone with the link can view this version of the set — track titles,
                            keys and BPM, never your audio.
                          </p>
                        </>
                      ) : (
                        <p className="text-xs text-red-400">{currentShare.error}</p>
                      )}
                    </div>
                  </Popover>
                )}
              </div>
              <div className="relative">
                <button
                  className={ui.ghost}
                  onClick={toggleExport}
                  disabled={built.order.length === 0}
                >
                  Export ▾
                </button>
                {exportOpen && (
                  <Popover onClose={() => setExportOpen(false)} width="sm:w-80" sheet>
                    <ExportPanel
                      folders={exportFolders}
                      onExport={exportAs}
                      onClose={() => setExportOpen(false)}
                    />
                  </Popover>
                )}
              </div>
            </div>
          </div>
          {(edit.locked.length > 0 || arcChanged) && (
            <p className="mb-2 flex flex-wrap items-baseline gap-x-2 text-xs text-neutral-400">
              {edit.locked.length > 0 && (
                <>
                  <span>
                    {edit.locked.length} locked. Rebuild keeps{' '}
                    {edit.locked.length === 1 ? 'it' : 'them'} in place.
                  </span>
                  <button
                    className="underline underline-offset-2 hover:text-neutral-200"
                    onClick={() => act('unlock_all', unlockAll)}
                  >
                    Unlock all
                  </button>
                </>
              )}
              {arcChanged && (
                <span className="text-signal-500">Rebuild to switch to {ARC_LABELS[arc]}.</span>
              )}
            </p>
          )}
          <ArcChart
            energies={built.order.map((t) => t.features.energy.score / 10)}
            arc={edit.arc}
          />
          <SectionLegend />
        </div>
      )}

      {/* ── The set ─────────────────────────────────────────────── */}
      {built && edit.order && edit.order.length > 0 && (
        <ol
          aria-label="Set"
          className="rounded-xl border border-neutral-800 bg-neutral-900/95"
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropId(null)
          }}
        >
          {edit.order.map((id, i) => {
            const order = edit.order!
            const at = built.order.findIndex((t) => t.id === id)
            const features = built.order[at]?.features
            const tr = at > 0 ? built.transitions[at - 1] : undefined
            const disp = display.get(id)
            const locked = edit.locked.includes(id)
            const below = dragId !== null && order.indexOf(dragId) < i
            return (
              <li key={id} className="border-t border-neutral-800/60 first:border-t-0">
                {tr && (
                  <TransitionConnector
                    info={tr}
                    open={openJunction === id}
                    onToggle={() => setOpenJunction(openJunction === id ? null : id)}
                    canPreview={files.has(tr.fromId) && files.has(tr.toId)}
                    onPreview={() => previewJunction(tr)}
                  />
                )}
                <div
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer?.setData('text/plain', id) // Firefox won't drag without data
                    setDragId(id)
                  }}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (dropId !== id) setDropId(id)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    dropOn(id)
                  }}
                  onDragEnd={() => {
                    setDragId(null)
                    setDropId(null)
                  }}
                  className={`group flex cursor-grab items-center gap-2 px-3 py-2 sm:gap-3 transition-colors active:cursor-grabbing ${
                    dragId === id
                      ? 'opacity-40'
                      : notice?.trackId === id
                        ? 'bg-signal-500/10'
                        : 'hover:bg-neutral-800/70'
                  } ${
                    dragId && dropId === id && dragId !== id
                      ? below
                        ? 'shadow-[inset_0_-2px_0_#f5a623]'
                        : 'shadow-[inset_0_2px_0_#f5a623]'
                      : ''
                  }`}
                >
                  <span className="w-5 shrink-0 text-right font-mono text-xs tabular-nums text-neutral-600">
                    {i + 1}
                  </span>
                  <span className="hidden shrink-0 text-neutral-700 group-hover:text-neutral-500 sm:inline">
                    ⠿
                  </span>
                  <TrackCore
                    cover={files.get(id)?.tags.cover}
                    title={disp?.title ?? id}
                    artist={disp?.artist}
                    features={features}
                  />
                  {!features && (
                    <span className="shrink-0 font-mono text-xs text-neutral-500">
                      {analyses[id] === 'analyzing' ? 'analyzing…' : 'add the file again'}
                    </span>
                  )}
                  <LockButton
                    locked={locked}
                    title={disp?.title ?? id}
                    onToggle={() => act(locked ? 'unlock' : 'lock', (s) => toggleLock(s, id))}
                  />
                  <RowMenu
                    label={`More for ${disp?.title ?? id}`}
                    open={menuId === id}
                    onOpenToggle={() => setMenuId(menuId === id ? null : id)}
                    onClose={() => setMenuId(null)}
                  >
                    {/* Up/down keep the menu open, to move several places in a row. */}
                    {i > 0 && (
                      <MenuItem onClick={() => moveTrack(id, order[i - 1])}>Move up</MenuItem>
                    )}
                    {i < order.length - 1 && (
                      <MenuItem onClick={() => moveTrack(id, order[i + 1])}>Move down</MenuItem>
                    )}
                    {i > 0 && (
                      <MenuItem
                        onClick={() => {
                          moveTrack(id, order[0])
                          setMenuId(null)
                        }}
                      >
                        Move to first
                      </MenuItem>
                    )}
                    {i < order.length - 1 && (
                      <MenuItem
                        onClick={() => {
                          moveTrack(id, order.at(-1))
                          setMenuId(null)
                        }}
                      >
                        Move to last
                      </MenuItem>
                    )}
                    <MenuItem
                      onClick={() => {
                        act(locked ? 'unlock' : 'lock', (s) => toggleLock(s, id))
                        setMenuId(null)
                      }}
                    >
                      {locked ? 'Unlock' : 'Lock in place'}
                    </MenuItem>
                    <MenuItem
                      onClick={() => {
                        benchTrack(id)
                        setMenuId(null)
                      }}
                    >
                      Take out of the set
                    </MenuItem>
                    {features && (
                      <MenuItem
                        onClick={() => {
                          setEditingId(id)
                          setMenuId(null)
                        }}
                      >
                        Correct BPM / key
                      </MenuItem>
                    )}
                  </RowMenu>
                </div>
                {editingId === id && features && (
                  <OverrideEditor
                    bpm={features.tempo.bpm}
                    camelot={features.key.camelot}
                    onSave={(b, k) => void correctTrack(id, b, k)}
                    onCancel={() => setEditingId(null)}
                  />
                )}
              </li>
            )
          })}
        </ol>
      )}

      {benchRows.length > 0 && (
        <BenchList
          rows={benchRows}
          onAdd={addToSet}
          onSetAside={(id) => act('bench', (s) => bench(s, id))}
          onInclude={(id) => act('unbench', (s) => unbench(s, id))}
        />
      )}

      {/* ── The library, before the first build ─────────────────── */}
      {!hasSet && (
        <ol aria-label="Tracks" className="rounded-xl border border-neutral-800 bg-neutral-900/95">
          {libraryIds.map((id) => {
            const disp = display.get(id)
            const a = analyses[id]
            const fit = fitsById.get(id)
            const benched = edit.benched.includes(id)
            const feats = isFeatures(a) ? a : undefined
            const choose = (change: () => void) => () => {
              change()
              setMenuId(null)
            }
            return (
              <li
                key={id}
                className={`border-t border-neutral-800/60 first:border-t-0 ${benched ? 'opacity-45' : ''}`}
              >
                <div className="group flex items-center gap-2 px-3 py-2 sm:gap-3 transition-colors hover:bg-neutral-800/70">
                  <TrackCore
                    cover={files.get(id)?.tags.cover}
                    title={disp?.title ?? id}
                    artist={disp?.artist}
                    features={feats}
                    misfit={fit?.isMisfit ? fit.reasons.join('; ') : undefined}
                  />
                  {!feats &&
                    (a === 'analyzing' ? (
                      <span className="shrink-0 animate-pulse font-mono text-xs text-purple-400">
                        analyzing…
                      </span>
                    ) : (
                      <span className="shrink-0 font-mono text-xs text-neutral-500">
                        {a && 'error' in a ? 'failed' : '…'}
                      </span>
                    ))}
                  {feats && cachedIds.has(id) && (
                    <span className="shrink-0 text-emerald-500" title="From cache">
                      ⚡
                    </span>
                  )}
                  {edit.start === id && <Pill>1st</Pill>}
                  {edit.end === id && <Pill>last</Pill>}
                  <RowMenu
                    label={`More for ${disp?.title ?? id}`}
                    open={menuId === id}
                    onOpenToggle={() => setMenuId(menuId === id ? null : id)}
                    onClose={() => setMenuId(null)}
                  >
                    <MenuItem onClick={choose(() => commit((s) => toggleEdge(s, 'start', id)))}>
                      {edit.start === id ? '✓ ' : ''}Play first
                    </MenuItem>
                    <MenuItem onClick={choose(() => commit((s) => toggleEdge(s, 'end', id)))}>
                      {edit.end === id ? '✓ ' : ''}Play last
                    </MenuItem>
                    <MenuItem
                      onClick={choose(() =>
                        commit((s) => (benched ? unbench(s, id) : bench(s, id))),
                      )}
                    >
                      {benched ? 'Use in the set' : 'Leave out of the set'}
                    </MenuItem>
                    {feats && (
                      <MenuItem onClick={choose(() => setEditingId(id))}>
                        Correct BPM / key
                      </MenuItem>
                    )}
                  </RowMenu>
                </div>
                {editingId === id && feats && (
                  <OverrideEditor
                    bpm={feats.tempo.bpm}
                    camelot={feats.key.camelot}
                    onSave={(b, k) => void correctTrack(id, b, k)}
                    onCancel={() => setEditingId(null)}
                  />
                )}
              </li>
            )
          })}
        </ol>
      )}

      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-4 z-30 px-3">
        {notice && (
          <div className="pointer-events-auto mx-auto flex w-fit max-w-full items-center gap-3 rounded-lg border border-neutral-700 bg-neutral-900 px-4 py-2 text-sm text-neutral-200 shadow-2xl">
            <span className="min-w-0">{notice.text}</span>
            {notice.undo && (
              <button
                className="shrink-0 font-semibold text-signal-500 hover:text-signal-400"
                onClick={() => step('undo')}
              >
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function isFeatures(a: Analysis | undefined): a is TrackFeatures {
  return !!a && a !== 'analyzing' && !('error' in a)
}
