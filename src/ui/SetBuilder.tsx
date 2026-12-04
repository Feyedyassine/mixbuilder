import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
  optimizeSet,
  sequenceInOrder,
  type AnalyzedTrack,
  type SequencedSet,
  type TransitionInfo,
} from '@/sequencing/sequencer'
import { computeFits, type TrackFit } from '@/sequencing/fit'
import { ARC_LABELS, type ArcName } from '@/sequencing/arc'
import { setOverride } from '@/storage/overrides'
import { applyOverride } from '@/storage/feature-resolver'
import { serializeSet } from '@/storage/sets-store'
import { buildSetExport, type TrackDisplay } from '@/export/build'
import { toM3U8 } from '@/export/m3u8'
import { toRekordboxXml } from '@/export/rekordbox'
import { toSetSheet } from '@/export/setsheet'
import { downloadText, safeFileStem } from '@/export/download'
import ArcPicker from '@/ui/ArcPicker'
import HowItWorks from '@/ui/HowItWorks'
import { ArcChart, KeyChip, SectionLegend, SectionWaveform, TrackCover } from '@/ui/track-visuals'
import { playJunction, type PreviewHandle } from '@/ui/junction-preview'
import { trackEvent } from '@/lib/analytics'
import { registerTrackReceiver } from '@/state/track-handoff'
import MobileNotice from '@/ui/MobileNotice'
import ExportPanel, { type ExportKind } from '@/ui/ExportPanel'
import type { MusicFolder } from '@/export/paths'
import { buildSharedSet } from '@/share/build'
import { createShare, shareUrl } from '@/share/api'

type Analysis = TrackFeatures | 'analyzing' | { error: true }

export default function SetBuilder({
  onContentChange,
}: {
  onContentChange?: (hasContent: boolean) => void
}) {
  const [tracks, setTracks] = useState<TrackFile[]>([])
  const [analyses, setAnalyses] = useState<Record<string, Analysis>>({})
  const [benched, setBenched] = useState<Set<string>>(new Set())
  const [arc, setArc] = useState<ArcName>('journey')
  const [anchors, setAnchors] = useState<{ start?: string; end?: string }>({})
  const [progress, setProgress] = useState<IngestProgress | null>(null)
  const [analyzeProgress, setAnalyzeProgress] = useState<{ done: number; total: number } | null>(
    null,
  )
  const [busy, setBusy] = useState(false)
  const [built, setBuilt] = useState<SequencedSet | null>(null)
  const [builtDisplay, setBuiltDisplay] = useState<Map<string, TrackDisplay>>(new Map())
  const [cachedIds, setCachedIds] = useState<Set<string>>(new Set())
  const [setName, setSetName] = useState('My set')
  const [loadNote, setLoadNote] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [menuId, setMenuId] = useState<string | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  // A share link is a snapshot of one built set; `for` ties it to that object so
  // any rebuild/reorder naturally shows "Share" again instead of a stale link.
  const [share, setShare] = useState<{
    for: SequencedSet
    status: 'sharing' | 'done' | 'error'
    url?: string
    error?: string
  } | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  const [shareCopied, setShareCopied] = useState(false)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [openJunction, setOpenJunction] = useState<number | null>(null)
  // Set was built, then anchors/bench/overrides changed — a Rebuild would apply them.
  const [dirty, setDirty] = useState(false)
  const previewRef = useRef<PreviewHandle | null>(null)
  const sets = useSavedSets()
  const { registerReceiver } = sets

  useEffect(() => disposeAnalysisPool, [])
  useEffect(() => () => previewRef.current?.stop(), [])

  // Tell the shell whether we're past the empty landing (moves the wordmark to
  // the header). setState-in-effect is intentional here — it syncs a layout flag.
  useEffect(() => {
    onContentChange?.(tracks.length > 0 || built !== null)
  }, [tracks.length, built, onContentChange])

  // Leaving the page (FAQ link, reload, closing the tab) drops the loaded tracks and
  // any unsaved set, so ask the browser to confirm while there's something to lose.
  useEffect(() => {
    if (tracks.length === 0 && !built) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [tracks.length, built])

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

  // Apply a set opened from the header menu to our local built-set state.
  useEffect(() => {
    registerReceiver((s) => {
      setBuilt(s.built)
      setBuiltDisplay(s.display)
      setSetName(s.name)
      setLoadNote(s.note)
      setDirty(false)
    })
    return () => registerReceiver(null)
  }, [registerReceiver])

  const { active, fitsById } = useMemo(() => {
    const activeTracks: AnalyzedTrack[] = tracks
      .filter((t) => !benched.has(t.contentHash))
      .map((t) => ({ track: t, a: analyses[t.contentHash] }))
      .filter((x): x is { track: TrackFile; a: TrackFeatures } => isFeatures(x.a))
      .map((x) => ({ id: x.track.contentHash, features: x.a }))
    const fits = new Map<string, TrackFit>()
    for (const f of computeFits(activeTracks)) fits.set(f.id, f)
    return { active: activeTracks, fitsById: fits }
  }, [tracks, analyses, benched])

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

  const buildSet = () => {
    if (active.length < 2) return
    const has = (id?: string) => id && active.some((t) => t.id === id)
    trackEvent('set_built', {
      track_count: active.length,
      arc,
      pinned_start: !!has(anchors.start),
      pinned_end: !!has(anchors.end),
    })
    setBuilt(
      optimizeSet(active, {
        arc,
        startId: has(anchors.start) ? anchors.start : undefined,
        endId: has(anchors.end) ? anchors.end : undefined,
      }),
    )
    setBuiltDisplay(displayById)
    sets.setCurrentId(null)
    setLoadNote(null)
    setDirty(false)
  }

  const saveCurrent = async () => {
    if (!built) return
    await sets.save(serializeSet(built, builtDisplay), setName)
    trackEvent('set_saved', { track_count: built.order.length })
  }

  const reorderBuilt = (from: number, to: number) => {
    if (!built) return
    const order = [...built.order]
    const [moved] = order.splice(from, 1)
    if (!moved) return
    order.splice(to, 0, moved)
    setBuilt(sequenceInOrder(order, { arc: built.arc }))
  }

  const toggleBench = (id: string) => {
    if (built) setDirty(true)
    setBenched((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAnchor = (which: 'start' | 'end', id: string) => {
    if (built) setDirty(true)
    setAnchors((prev) => ({ ...prev, [which]: prev[which] === id ? undefined : id }))
  }

  const applyTrackOverride = async (track: TrackFile, bpmStr: string, camelotStr: string) => {
    const current = analyses[track.contentHash]
    if (!isFeatures(current)) return
    let bpm = bpmStr.trim() ? Number(bpmStr) : current.tempo.bpm
    if (!Number.isFinite(bpm)) bpm = current.tempo.bpm
    const override = { bpm, camelot: camelotStr.trim() || current.key.camelot }
    setAnalyses((p) => ({ ...p, [track.contentHash]: applyOverride(current, override) }))
    setEditingId(null)
    if (built) setDirty(true)
    await setOverride(track.contentHash, override).catch(() => {})
  }

  const previewJunction = (info: TransitionInfo) => {
    previewRef.current?.stop()
    const from = tracks.find((t) => t.contentHash === info.fromId)?.file
    const to = tracks.find((t) => t.contentHash === info.toId)?.file
    if (!from || !to) return
    trackEvent('transition_previewed')
    previewRef.current = playJunction(
      from,
      info.mixPoint.fromStartSec,
      to,
      info.mixPoint.toStartSec,
    )
  }

  const displayById = new Map<string, TrackDisplay>()
  for (const t of tracks) {
    displayById.set(t.contentHash, {
      fileName: t.name,
      relativePath: t.relativePath,
      title: t.tags.title ?? t.name,
      artist: t.tags.artist,
    })
  }
  const coverFor = (hash: string) => tracks.find((t) => t.contentHash === hash)?.tags.cover

  const exportAs = (kind: ExportKind, folder: MusicFolder | null) => {
    if (!built) return
    const exp = buildSetExport(built, builtDisplay, setName)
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
  // Folders the built set's tracks came from (via "Add folder"), for the export hint.
  const exportFolders = built
    ? [
        ...new Set(
          built.order.flatMap((t) => tracks.find((f) => f.contentHash === t.id)?.folder ?? []),
        ),
      ]
    : []

  const shareSet = async () => {
    if (!built) return
    setShareCopied(false)
    setShareOpen(true)
    // Re-opening the popover for the same set reuses its link — no duplicate upload.
    if (share?.for === built && share.status !== 'error') return
    setShare({ for: built, status: 'sharing' })
    try {
      const id = await createShare(buildSharedSet(built, builtDisplay, setName))
      setShare({ for: built, status: 'done', url: shareUrl(id) })
      trackEvent('set_shared', { track_count: built.order.length })
    } catch (e) {
      setShare({ for: built, status: 'error', error: (e as Error).message })
    }
  }
  const currentShare = share && share.for === built ? share : null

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

  const dropOn = (to: number) => {
    if (dragIndex !== null && dragIndex !== to) reorderBuilt(dragIndex, to)
    setDragIndex(null)
  }

  const status = progress
    ? `reading ${progress.done}/${progress.total}`
    : analyzeProgress
      ? `analyzing ${analyzeProgress.done}/${analyzeProgress.total}`
      : null

  if (tracks.length === 0 && !built) {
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

  return (
    <div className="mx-auto w-full max-w-3xl">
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
          {(progress || analyzeProgress) && (
            <span
              className={`font-mono text-xs ${
                analyzeProgress && !progress ? 'animate-pulse text-purple-400' : 'text-signal-500'
              }`}
            >
              {progress
                ? `reading ${progress.done}/${progress.total}`
                : `analyzing ${analyzeProgress!.done}/${analyzeProgress!.total}`}
            </span>
          )}
        </div>

        <div className="mt-3 flex items-end gap-3">
          <div className="min-w-0 flex-1">
            <ArcPicker value={arc} onChange={setArc} />
          </div>
          <button
            className={`${ui.build} ${built && dirty ? 'ring-2 ring-signal-400 ring-offset-2 ring-offset-neutral-950' : ''}`}
            onClick={buildSet}
            disabled={busy || active.length < 2}
            title={active.length < 2 ? 'Add at least 2 analyzed tracks' : undefined}
          >
            {built ? 'Rebuild' : 'Build set'}
            <span className="ml-1.5 font-mono text-xs opacity-70">{active.length}</span>
          </button>
        </div>
      </div>

      {/* ── Set header (arc band) ───────────────────────────────── */}
      {built && (
        <div className="mb-4 rounded-xl border border-neutral-800 bg-neutral-900/95 p-4">
          {loadNote && <p className="mb-2 text-xs text-signal-500">{loadNote}</p>}
          <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono text-lg tabular-nums text-signal-500">
              {(built.totalScore * 100).toFixed(0)}%
            </span>
            <span className="text-sm text-neutral-400">
              flow · {ARC_LABELS[built.arc]} · {built.order.length} tracks
            </span>
            {dirty && (
              <span className="animate-pulse text-xs text-signal-500">
                · changes pending — Rebuild to apply
              </span>
            )}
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
                title="Saved in this browser"
              >
                {sets.currentId ? 'Update' : 'Save'}
              </button>
              <div className="relative">
                <button
                  className={ui.ghost}
                  onClick={() => void shareSet()}
                  disabled={currentShare?.status === 'sharing'}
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
                <button className={ui.ghost} onClick={toggleExport}>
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
          <ArcChart
            energies={built.order.map((t) => t.features.energy.score / 10)}
            arc={built.arc}
          />
          <SectionLegend />
        </div>
      )}

      {/* ── Unified track list ──────────────────────────────────── */}
      {built ? (
        <ol className="rounded-xl border border-neutral-800 bg-neutral-900/95">
          {built.order.map((t, i) => {
            const tr = i > 0 ? built.transitions[i - 1] : null
            const disp = builtDisplay.get(t.id)
            const tf = tracks.find((x) => x.contentHash === t.id)
            return (
              <li key={`${t.id}-${i}`} className="border-t border-neutral-800/60 first:border-t-0">
                {tr && (
                  <TransitionConnector
                    info={tr}
                    open={openJunction === i}
                    onToggle={() => setOpenJunction(openJunction === i ? null : i)}
                    canPreview={
                      tracks.some((x) => x.contentHash === tr.fromId) &&
                      tracks.some((x) => x.contentHash === tr.toId)
                    }
                    onPreview={() => previewJunction(tr)}
                  />
                )}
                <div
                  draggable
                  onDragStart={() => setDragIndex(i)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => dropOn(i)}
                  onDragEnd={() => setDragIndex(null)}
                  className={`group flex cursor-grab items-center gap-3 px-3 py-2 transition-colors active:cursor-grabbing ${
                    dragIndex === i ? 'opacity-40' : 'hover:bg-neutral-800/70'
                  }`}
                >
                  <span className="w-5 shrink-0 text-right font-mono text-xs tabular-nums text-neutral-600">
                    {i + 1}
                  </span>
                  <span className="shrink-0 text-neutral-700 group-hover:text-neutral-500">⠿</span>
                  <TrackCore
                    cover={coverFor(t.id)}
                    title={disp?.title ?? t.id}
                    artist={disp?.artist}
                    features={t.features}
                  />
                  {anchors.start === t.id && <Pill>1st</Pill>}
                  {anchors.end === t.id && <Pill>last</Pill>}
                  <RowMenu
                    open={menuId === t.id}
                    isStart={anchors.start === t.id}
                    isEnd={anchors.end === t.id}
                    isBenched={benched.has(t.id)}
                    canEdit={!!tf}
                    onOpenToggle={() => setMenuId(menuId === t.id ? null : t.id)}
                    onClose={() => setMenuId(null)}
                    onPinStart={() => {
                      toggleAnchor('start', t.id)
                      setMenuId(null)
                    }}
                    onPinEnd={() => {
                      toggleAnchor('end', t.id)
                      setMenuId(null)
                    }}
                    onBench={() => {
                      toggleBench(t.id)
                      setMenuId(null)
                    }}
                    onEdit={() => {
                      setEditingId(t.id)
                      setMenuId(null)
                    }}
                  />
                </div>
                {editingId === t.id && tf && (
                  <OverrideEditor
                    bpm={t.features.tempo.bpm}
                    camelot={t.features.key.camelot}
                    onSave={(b, k) => void applyTrackOverride(tf, b, k)}
                    onCancel={() => setEditingId(null)}
                  />
                )}
              </li>
            )
          })}
        </ol>
      ) : (
        tracks.length > 0 && (
          <ol className="rounded-xl border border-neutral-800 bg-neutral-900/95">
            {tracks.map((t) => {
              const a = analyses[t.contentHash]
              const fit = fitsById.get(t.contentHash)
              const isBenched = benched.has(t.contentHash)
              const feats = isFeatures(a) ? a : undefined
              return (
                <li
                  key={t.contentHash}
                  className={`border-t border-neutral-800/60 first:border-t-0 ${isBenched ? 'opacity-45' : ''}`}
                >
                  <div className="group flex items-center gap-3 px-3 py-2 transition-colors hover:bg-neutral-800/70">
                    <TrackCore
                      cover={t.tags.cover}
                      title={t.tags.title ?? t.name}
                      artist={t.tags.artist}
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
                    {feats && cachedIds.has(t.contentHash) && (
                      <span className="shrink-0 text-emerald-500" title="From cache">
                        ⚡
                      </span>
                    )}
                    {anchors.start === t.contentHash && <Pill>1st</Pill>}
                    {anchors.end === t.contentHash && <Pill>last</Pill>}
                    <RowMenu
                      open={menuId === t.contentHash}
                      isStart={anchors.start === t.contentHash}
                      isEnd={anchors.end === t.contentHash}
                      isBenched={isBenched}
                      canEdit={!!feats}
                      onOpenToggle={() =>
                        setMenuId(menuId === t.contentHash ? null : t.contentHash)
                      }
                      onClose={() => setMenuId(null)}
                      onPinStart={() => {
                        toggleAnchor('start', t.contentHash)
                        setMenuId(null)
                      }}
                      onPinEnd={() => {
                        toggleAnchor('end', t.contentHash)
                        setMenuId(null)
                      }}
                      onBench={() => {
                        toggleBench(t.contentHash)
                        setMenuId(null)
                      }}
                      onEdit={() => {
                        setEditingId(t.contentHash)
                        setMenuId(null)
                      }}
                    />
                  </div>
                  {editingId === t.contentHash && feats && (
                    <OverrideEditor
                      bpm={feats.tempo.bpm}
                      camelot={feats.key.camelot}
                      onSave={(b, k) => void applyTrackOverride(t, b, k)}
                      onCancel={() => setEditingId(null)}
                    />
                  )}
                </li>
              )
            })}
          </ol>
        )
      )}
    </div>
  )
}

// ── empty-state hero (collapses to the header once tracks are added) ─────────
function Hero({
  onAdd,
  onAddFolder,
  busy,
  status,
}: {
  onAdd: () => void
  onAddFolder?: () => void
  busy: boolean
  status: string | null
}) {
  return (
    <div className="flex w-full max-w-2xl flex-col items-center gap-6 py-4">
      <div className="flex max-w-xl flex-col items-center gap-3 text-center">
        <h1 className="text-5xl font-semibold tracking-tight text-neutral-100 sm:text-6xl">
          mix<span className="text-signal-500">builder</span>
        </h1>
        <p className="text-lg text-neutral-300">
          Turn your tracks into a set that flows.{' '}
          <span className="text-signal-500">100% free to use.</span>
        </p>
        <p className="text-sm text-neutral-500">
          mixbuilder analyzes each track&apos;s BPM, key, energy and structure, then sequences your
          playlist into a mixed set — warm-up to peak to close.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          className="rounded-lg bg-signal-500 px-5 py-2.5 font-semibold text-neutral-950 transition hover:bg-signal-400 disabled:opacity-40"
          onClick={onAdd}
          disabled={busy}
        >
          Add tracks
        </button>
        {onAddFolder && (
          <button
            className="rounded-lg border border-neutral-700 px-5 py-2.5 font-semibold text-neutral-200 transition hover:border-neutral-500 hover:text-neutral-100 disabled:opacity-40"
            onClick={onAddFolder}
            disabled={busy}
          >
            Add folder
          </button>
        )}
      </div>
      <div
        className={`h-4 font-mono text-xs ${
          status?.startsWith('analyzing') ? 'animate-pulse text-purple-400' : 'text-signal-500'
        }`}
      >
        {status}
      </div>
      <MobileNotice />
      <div className="w-full">
        <HowItWorks />
      </div>
    </div>
  )
}

// ── shared visual core ───────────────────────────────────────────────────────
function TrackCore({
  cover,
  title,
  artist,
  features,
  misfit,
}: {
  cover?: string
  title: string
  artist?: string
  features?: TrackFeatures
  misfit?: string
}) {
  return (
    <>
      <TrackCover cover={cover} camelot={features?.key.camelot ?? ''} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm text-neutral-100">{title}</span>
          {misfit && (
            <span className="shrink-0 text-signal-500" title={misfit}>
              ▲
            </span>
          )}
        </div>
        {artist && <div className="truncate text-xs text-neutral-500">{artist}</div>}
      </div>
      {features && (
        <>
          <div className="hidden sm:block">
            <SectionWaveform track={features} width={150} height={28} />
          </div>
          <KeyChip camelot={features.key.camelot} musicalKey={features.key.key} />
          <span className="w-11 shrink-0 text-right font-mono text-sm tabular-nums text-neutral-300">
            {features.tempo.bpm.toFixed(0)}
            <span className="ml-0.5 text-[9px] text-neutral-600">bpm</span>
          </span>
        </>
      )}
    </>
  )
}

function isFeatures(a: Analysis | undefined): a is TrackFeatures {
  return !!a && a !== 'analyzing' && !('error' in a)
}

function TransitionConnector({
  info,
  open,
  onToggle,
  canPreview,
  onPreview,
}: {
  info: TransitionInfo
  open: boolean
  onToggle: () => void
  canPreview: boolean
  onPreview: () => void
}) {
  const pct = Math.round(info.score.total * 100)
  const color =
    info.score.total >= 0.75 ? '#34d399' : info.score.total >= 0.5 ? '#f5a623' : '#f87171'
  return (
    <div className="bg-neutral-950/40">
      <div className="flex items-center gap-2 px-3 py-1 pl-10 text-xs text-neutral-500">
        <span className="text-neutral-700">↓</span>
        <span className="font-mono tabular-nums" style={{ color }}>
          {pct}%
        </span>
        {info.warnings.map((w) => (
          <span
            key={w}
            className="rounded bg-signal-500/10 px-1.5 py-0.5 text-[11px] text-signal-500"
          >
            {w}
          </span>
        ))}
        {canPreview && !open && (
          <button
            onClick={onPreview}
            className="text-neutral-500 hover:text-neutral-200"
            title="Hear the outro → intro blend"
          >
            ▶
          </button>
        )}
        <button onClick={onToggle} className="ml-auto text-neutral-600 hover:text-neutral-300">
          {open ? 'hide' : 'details'}
        </button>
      </div>
      {open && (
        <div className="flex items-center gap-4 px-3 pb-3 pl-10">
          <div className="grid flex-1 grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-neutral-400">
            {info.score.terms
              .filter((term) => term.available)
              .map((term) => (
                <div key={term.term} className="contents">
                  <span className="font-mono tabular-nums text-neutral-500">
                    {Math.round(term.score * 100)}%
                  </span>
                  <span>{term.note}</span>
                </div>
              ))}
          </div>
          {canPreview && (
            <button
              onClick={onPreview}
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-signal-500 text-neutral-950 shadow-lg transition hover:scale-105 hover:bg-signal-400"
              title="Hear the outro → intro blend"
              aria-label="Preview transition"
            >
              <svg viewBox="0 0 24 24" className="ml-0.5 h-6 w-6" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function OverrideEditor({
  bpm,
  camelot,
  onSave,
  onCancel,
}: {
  bpm: number
  camelot: string
  onSave: (bpm: string, camelot: string) => void
  onCancel: () => void
}) {
  const [b, setB] = useState(String(Math.round(bpm)))
  const [k, setK] = useState(camelot)
  const field =
    'w-16 rounded border border-neutral-800 bg-neutral-900 px-2 py-1 text-xs outline-none focus:border-neutral-600'
  return (
    <div className="flex items-center gap-2 border-t border-neutral-800/60 bg-neutral-950/60 px-3 py-2 text-xs">
      <span className="text-neutral-500">Correct</span>
      <input value={b} onChange={(e) => setB(e.target.value)} className={field} aria-label="BPM" />
      <input value={k} onChange={(e) => setK(e.target.value)} className={field} aria-label="Key" />
      <button
        className="rounded bg-signal-500 px-2 py-1 font-medium text-neutral-950 hover:bg-signal-400"
        onClick={() => onSave(b, k)}
      >
        Save
      </button>
      <button
        className="rounded px-2 py-1 text-neutral-400 hover:text-neutral-100"
        onClick={onCancel}
      >
        Cancel
      </button>
    </div>
  )
}

// Per-row overflow menu — same actions on crate rows and set rows, so anchors /
// bench / key correction work before AND after a build (then Rebuild applies them).
function RowMenu({
  open,
  isStart,
  isEnd,
  isBenched,
  canEdit,
  onOpenToggle,
  onClose,
  onPinStart,
  onPinEnd,
  onBench,
  onEdit,
}: {
  open: boolean
  isStart: boolean
  isEnd: boolean
  isBenched: boolean
  canEdit: boolean
  onOpenToggle: () => void
  onClose: () => void
  onPinStart: () => void
  onPinEnd: () => void
  onBench: () => void
  onEdit: () => void
}) {
  return (
    <div className="relative shrink-0">
      <button
        className="rounded px-1.5 py-1 text-neutral-500 opacity-60 transition hover:bg-neutral-800 hover:text-neutral-200 group-hover:opacity-100"
        onClick={onOpenToggle}
      >
        ⋯
      </button>
      {open && (
        <Popover onClose={onClose} width="w-40">
          <MenuItem onClick={onPinStart}>{isStart ? '✓ ' : ''}Pin as first</MenuItem>
          <MenuItem onClick={onPinEnd}>{isEnd ? '✓ ' : ''}Pin as last</MenuItem>
          <MenuItem onClick={onBench}>{isBenched ? 'Restore to set' : 'Bench'}</MenuItem>
          {canEdit && <MenuItem onClick={onEdit}>Correct BPM / key</MenuItem>}
        </Popover>
      )}
    </div>
  )
}

// ── little primitives ────────────────────────────────────────────────────────
function Pill({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 rounded bg-signal-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-signal-500">
      {children}
    </span>
  )
}

function Popover({
  onClose,
  width,
  sheet = false,
  children,
}: {
  onClose: () => void
  width: string
  /** Wide panels: a bottom sheet on phones, where an anchored one runs off-screen. */
  sheet?: boolean
  children: ReactNode
}) {
  return (
    <>
      <div className="fixed inset-0 z-20" onClick={onClose} />
      <div
        className={`${
          sheet
            ? 'fixed inset-x-3 bottom-3 sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0'
            : 'absolute right-0'
        } z-30 mt-1 ${width} rounded-lg border border-neutral-800 bg-neutral-900 p-1 shadow-xl`}
      >
        {children}
      </div>
    </>
  )
}

function MenuItem({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center rounded px-2 py-1.5 text-left text-sm text-neutral-300 hover:bg-neutral-800"
    >
      {children}
    </button>
  )
}

const ui = {
  ghost:
    'rounded-lg border border-neutral-800 px-3 py-1.5 text-sm text-neutral-300 transition hover:border-neutral-600 hover:text-neutral-100 disabled:opacity-40',
  build:
    'rounded-lg bg-signal-500 px-4 py-1.5 text-sm font-semibold text-neutral-950 transition hover:bg-signal-400 disabled:cursor-not-allowed disabled:bg-neutral-800 disabled:text-neutral-500',
}
