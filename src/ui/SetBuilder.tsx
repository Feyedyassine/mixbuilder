import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  chooseFiles,
  chooseFolder,
  isDirectoryPickerSupported,
  pickAudioDirectory,
  pickAudioFiles,
  type PickedFile,
} from '@/ingestion/pick'
import { findInFolder, openLinked } from '@/ingestion/reconnect'
import { ingestFiles, type IngestProgress } from '@/ingestion/ingest'
import type { TrackFile } from '@/ingestion/types'
import { disposeAnalysisPool } from '@/analysis/analysis-service'
import { analyzeWithCache, refreshStored } from '@/analysis/cached-analysis'
import { needsRefresh, type TrackFeatures } from '@/analysis/feature-schema'
import { defaultPoolSize } from '@/analysis/worker-pool'
import { runWithConcurrency } from '@/lib/concurrency'
import { useSavedSets } from '@/state/saved-sets'
import {
  addPlaced,
  applyBuild,
  bench,
  moveTo,
  pinnedSlots,
  startOver,
  togglePin,
  unbench,
  unpinAll,
  useSetEditor,
  type SetEdit,
} from '@/state/set-editor'
import {
  arrange,
  insertWhereBest,
  preparePool,
  relativeEnergy,
  sequenceInOrder,
  setMinutes,
  trackCount,
  type AnalyzedTrack,
  type TransitionInfo,
} from '@/sequencing/sequencer'
import { computeFits, type TrackFit } from '@/sequencing/fit'
import { varietyOf } from '@/sequencing/variety'
import { formatMinutes, samePlan, type SetPlan } from '@/sequencing/plan'
import { setOverride } from '@/storage/overrides'
import { applyOverride } from '@/storage/feature-resolver'
import { getFileLinks, rememberFiles, type FileLink } from '@/storage/file-links'
import { planOf, serializeSet, toTrackRef, type SavedTrackRef } from '@/storage/sets-store'
import { buildSetExport, type TrackDisplay } from '@/export/build'
import { toM3U8 } from '@/export/m3u8'
import { toRekordboxXml } from '@/export/rekordbox'
import { toSetSheet } from '@/export/setsheet'
import { downloadText, safeFileStem } from '@/export/download'
import BenchList, { type BenchRow } from '@/ui/BenchList'
import BuilderBar from '@/ui/BuilderBar'
import Hero from '@/ui/Hero'
import {
  Popover,
  RemoveButton,
  TrackCore,
  type Correction,
  type PreviewState,
} from '@/ui/builder-parts'
import type { TipTrack } from '@/ui/graph-tools'
import { bpmRangeOf, dotsOf, previewOf } from '@/ui/plan-preview'
import SetGraph from '@/ui/SetGraph'
import SetList, { type SetRow } from '@/ui/SetList'
import { ui } from '@/ui/styles'
import { SectionLegend } from '@/ui/track-visuals'
import VarietyNote from '@/ui/VarietyNote'
import { playMix, type MixPlayback } from '@/audio/mix-player'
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
const SPOT_MS = 3000
/** Of the page header, which stays on screen. */
const HEADER_PX = 56
const BENCH_ORDER: Record<BenchRow['kind'], number> = { new: 0, out: 1, spare: 2 }

/** Getting an opened set's files back, which the browser forgets between visits. */
interface Reconnect {
  /** Checking means looking for files the browser lets us open without a click. */
  phase: 'checking' | 'ready' | 'busy'
  links: FileLink[]
  /** Ask permission for the linked folders, rather than have the DJ pick one. */
  askPermission: boolean
}
const PICK_FOLDER: Reconnect = { phase: 'ready', links: [], askPermission: false }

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
  // The plan while the DJ is changing it. Rebuild makes it the set's own (`edit.plan`). It
  // only counts for the plan it started from, so undoing a build or opening a set drops it.
  const [draft, setDraft] = useState<{ from: SetPlan; plan: SetPlan } | null>(null)
  const [drawing, setDrawing] = useState(false)
  // Until the DJ decides, the panel is open before the first build and closed after.
  const [panelOpen, setPanelOpen] = useState<boolean | null>(null)
  /** The track last picked on the graph, highlighted in the list for a moment. */
  const [spotted, setSpotted] = useState<string | null>(null)
  /** Added since the last build. */
  const [newIds, setNewIds] = useState<ReadonlySet<string>>(new Set())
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
  // The set last opened from the menu: the tracks it still needs files for, and which of
  // them already have their analysis.
  const [opened, setOpened] = useState<{ needed: string[]; knownIds: Set<string> } | null>(null)
  const openedRef = useRef(opened)
  const [reconnect, setReconnect] = useState(PICK_FOLDER)
  // The mix being previewed: which transition, and whether it's loading or playing.
  const [previewing, setPreviewing] = useState<{ to: string; state: PreviewState } | null>(null)
  const previewRef = useRef<MixPlayback | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const sets = useSavedSets()
  const { registerReceiver } = sets

  const hasSet = edit.order !== null
  const plan = draft?.from === edit.plan ? draft.plan : edit.plan
  const showPanel = panelOpen ?? !hasSet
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

  const libraryIds = useMemo(
    () => [...new Set([...savedRefs.keys(), ...tracks.map((t) => t.contentHash)])],
    [savedRefs, tracks],
  )
  const reserveIds = edit.order ? libraryIds.filter((id) => !edit.order!.includes(id)) : []

  // Energy is judged against everything the DJ has here, so it means the same thing in
  // the curves, the set and the next rebuild.
  const library = useMemo(
    () =>
      libraryIds.flatMap((id): AnalyzedTrack[] => {
        const a = analyses[id]
        return isFeatures(a) ? [{ id, features: a }] : []
      }),
    [libraryIds, analyses],
  )
  const energies = useMemo(() => {
    const relative = relativeEnergy(library.map((t) => t.features))
    return new Map(library.map((t, i) => [t.id, relative[i]!]))
  }, [library])

  // The set on screen is always the edited order scored with the current analysis, so
  // every edit and BPM/key correction shows up at once. Tracks without analysis here
  // keep their place in `edit.order` and slot back in once their file is added.
  const built = useMemo(() => {
    if (!edit.order) return null
    const list = edit.order.flatMap((id): AnalyzedTrack[] => {
      const a = analyses[id]
      return isFeatures(a) ? [{ id, features: a }] : []
    })
    return sequenceInOrder(list, energies)
  }, [edit.order, analyses, energies])

  const variety = useMemo(
    () => (built ? varietyOf(built.order.map((t) => t.features)) : null),
    [built],
  )

  // What a (re)build picks from: everything the DJ didn't take out.
  const pool = useMemo(
    () =>
      preparePool(
        library.filter((t) => !edit.benched.includes(t.id)),
        energies,
      ),
    [library, energies, edit.benched],
  )
  const pinnedHere = useMemo(
    () => edit.pinned.filter((id) => pool.ids.includes(id)),
    [edit.pinned, pool],
  )
  /** The set a plan gives. `quick` is for redrawing while a curve is being dragged. */
  const setFor = useCallback(
    (wanted: SetPlan, quick = false) => {
      const count = Math.max(trackCount(pool, wanted), pinnedHere.length)
      const current = (edit.order ?? []).filter((id) => pool.ids.includes(id))
      return arrange(pool, {
        plan: wanted,
        count,
        slots: pinnedSlots(current, pinnedHere, count),
        ...(quick ? { iterations: 6000 } : {}),
      })
    },
    [pool, pinnedHere, edit.order],
  )
  const shownPlan = useDeferredValue(plan)
  const preview = useMemo(() => {
    if (!showPanel || busy || pool.ids.length < 2) return null
    const order = setFor(shownPlan, drawing)
    const byId = new Map(library.map((t) => [t.id, t.features]))
    return previewOf(
      order.map((id) => ({ id, features: byId.get(id)! })),
      order.map((id) => energies.get(id)!),
    )
  }, [showPanel, busy, pool, setFor, shownPlan, drawing, library, energies])
  const bpmRange = useMemo(
    () =>
      bpmRangeOf(
        library.map((t) => t.features.tempo.bpm),
        edit.plan.bpm,
      ),
    [library, edit.plan.bpm],
  )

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

  // Tell the shell whether we're past the empty landing (moves the wordmark to
  // the header). setState-in-effect is intentional here — it syncs a layout flag.
  useEffect(() => {
    onContentChange?.(libraryIds.length > 0 || hasSet)
  }, [libraryIds.length, hasSet, onContentChange])

  // Leaving the page (FAQ link, reload, closing the tab) drops the loaded tracks and
  // any unsaved set, so ask the browser to confirm while there's something to lose. An
  // opened set's own files don't count: opening it again gets them back.
  const atRisk = unsaved || tracks.some((t) => !savedRefs.has(t.contentHash))
  useEffect(() => {
    if (!atRisk) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [atRisk])

  // Take tracks a tool page already analyzed (BPM & key finder → "Build a set").
  useEffect(() => {
    registerTrackReceiver(({ tracks: incoming, analyses: incomingAnalyses }) => {
      setTracks((prev) => mergeTracks(prev, incoming))
      setNewIds((prev) => new Set([...prev, ...incoming.map((t) => t.contentHash)]))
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
      const belongs = new Set(aside.map((t) => t.hash))
      const opened: SetEdit = {
        order,
        plan: planOf(data),
        pinned: (data.pinned ?? []).filter((id) => inSet.has(id)),
        // Files already loaded belong to other work, so they aren't "new" to this set.
        benched: [
          ...new Set([
            ...(data.out ?? (data.bench ?? []).map((t) => t.hash)),
            ...tracks.map((t) => t.contentHash).filter((id) => !belongs.has(id)),
          ]),
        ].filter((id) => !inSet.has(id)),
      }
      setSavedRefs(new Map(aside.map((t) => [t.hash, t])))
      setAnalyses((prev) => ({ ...prev, ...Object.fromEntries(features) }))
      reset(opened)
      setDraft(null)
      setPanelOpen(null)
      setNewIds(new Set())
      setSetName(name)
      setSaved({ edit: opened, name })
      setNotice(null)
      const loaded = new Set(tracks.map((t) => t.contentHash))
      openedRef.current = {
        needed: aside.map((t) => t.hash).filter((id) => !loaded.has(id)),
        knownIds: new Set(features.keys()),
      }
      setOpened(openedRef.current)
      setReconnect({ ...PICK_FOLDER, phase: 'checking' })
      return true
    })
    return () => registerReceiver(null)
  }, [registerReceiver, reset, tracks, unsaved])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!spotted) return
    const timer = setTimeout(() => setSpotted(null), SPOT_MS)
    return () => clearTimeout(timer)
  }, [spotted])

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
  const analyzeTracks = useCallback(async (pending: TrackFile[]) => {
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
  }, [])

  /**
   * Give the open set its files back: previews work again and gaps get analyzed. Does
   * nothing if another set was opened while the files were being read.
   */
  const attachFiles = useCallback(
    async (found: PickedFile[], isKnown: (id: string) => boolean) => {
      const set = openedRef.current
      const ingested = await ingestFiles(found)
      if (openedRef.current !== set) return
      setTracks((prev) => mergeTracks(prev, ingested))
      void rememberFiles(ingested).catch(() => {})
      await analyzeTracks(ingested.filter((t) => !isKnown(t.contentHash)))
    },
    [analyzeTracks],
  )

  // On opening a set, quietly get back whatever the browser already allows.
  useEffect(() => {
    if (!opened) return
    const isCurrent = () => openedRef.current === opened
    void (async () => {
      let links: FileLink[] = []
      try {
        links = await getFileLinks(opened.needed)
        const found = await openLinked(links, false)
        if (found.length > 0 && isCurrent()) {
          await attachFiles(found, (id) => opened.knownIds.has(id))
          trackEvent('tracks_reconnected', { via: 'auto', track_count: found.length })
        }
      } catch {
        // The button still offers to pick the folder.
      }
      if (isCurrent()) {
        setReconnect({ phase: 'ready', links, askPermission: links.some((l) => l.root) })
      }
    })()
  }, [opened, attachFiles])

  // Tracks of the set analyzed by an older version get what's new (variety, intros and
  // outros by the arrangement) in the background, as long as nothing else is going on.
  // Three at a time on computers; a decoded track takes a lot of memory, so phones do one.
  const describing = useRef(0)
  const described = useRef(new Set<string>())
  const [describeRound, setDescribeRound] = useState(0)
  useEffect(() => {
    if (busy) return
    const atOnce = window.matchMedia?.('(pointer: fine)').matches ? 3 : 1
    const waiting = (edit.order ?? [])
      .filter((id) => {
        const a = analyses[id]
        return isFeatures(a) && needsRefresh(a) && !described.current.has(id)
      })
      .flatMap((id) => files.get(id) ?? [])
    for (const { file, contentHash: id } of waiting.slice(0, atOnce - describing.current)) {
      describing.current += 1
      described.current.add(id)
      void refreshStored(file, id)
        .then((parts) => {
          if (!parts) return
          setAnalyses((p) => {
            const a = p[id]
            return isFeatures(a) ? { ...p, [id]: { ...a, ...parts } } : p
          })
        })
        .catch(() => {})
        .finally(() => {
          describing.current -= 1
          setDescribeRound((n) => n + 1)
        })
    }
  }, [busy, edit.order, analyses, files, describeRound])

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
      setTracks((prev) => mergeTracks(prev, ingested))
      if (hasSet) {
        const added = ingested.map((t) => t.contentHash).filter((id) => !libraryIds.includes(id))
        setNewIds((prev) => new Set([...prev, ...added]))
      }
      setProgress(null)
      if (sets.currentId) void rememberFiles(ingested).catch(() => {})
      await analyzeTracks(ingested.filter((t) => !featuresOf(t.contentHash)))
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

  const canBuild = pool.ids.length >= 2
  const allPinned = hasSet && canBuild && pinnedHere.length >= Math.max(2, trackCount(pool, plan))

  const buildSet = () => {
    if (!canBuild) return
    const order = setFor(plan)
    trackEvent('set_built', {
      track_count: order.length,
      arc: plan.arc,
      bpm_curve: plan.tempo,
      match_keys: plan.matchKeys,
      length_min: plan.minutes ?? 0,
      rebuild: hasSet,
      pinned_count: pinnedHere.length,
    })
    // Tracks we have no analysis for can't be scored; keep them where they were.
    edit.order?.forEach((id, i) => {
      if (!featuresOf(id)) order.splice(Math.min(i, order.length), 0, id)
    })
    const unchanged =
      samePlan(edit.plan, plan) &&
      edit.order?.length === order.length &&
      edit.order.every((id, i) => id === order[i])
    setPanelOpen(null)
    if (unchanged) {
      setNotice({ text: 'Same result: this is already the best set I can find.' })
      return
    }
    commit((s) => applyBuild(s, order, plan))
    window.scrollTo({ top: 0, behavior: 'smooth' })
    setDraft(null)
    setNewIds(new Set())
    setNotice(null)
  }

  // A separate set from here on: saving it won't overwrite the one that was open.
  const beginAgain = () => {
    act('start_over', startOver, { text: 'Back to all your tracks.', undo: true })
    setPanelOpen(null)
    sets.setCurrentId(null)
  }

  const moveTrack = (id: string, targetId: string) => {
    if (id !== targetId) act('move', (s) => moveTo(s, id, targetId))
  }

  const takeOut = (id: string) =>
    act('take_out', (s) => bench(s, id), {
      text: `Took “${titleOf(id)}” out of the set.`,
      undo: true,
    })

  const addToSet = (ids: string[]) => {
    if (!built) return
    const extras = ids.flatMap((id): AnalyzedTrack[] => {
      const features = featuresOf(id)
      return features ? [{ id, features }] : []
    })
    const placed = insertWhereBest(built.order, extras, {
      plan: edit.plan,
      pinned: new Set(edit.pinned),
      energies,
    })
    const only = extras.length === 1 ? extras[0]!.id : undefined
    const position = only ? addPlaced(edit, placed).order!.indexOf(only) + 1 : 0
    act(only ? 'add' : 'add_all', (s) => addPlaced(s, placed), {
      text: only
        ? `Added “${titleOf(only)}” at #${position}.`
        : `Added ${extras.length} tracks where they fit best. Rebuild reorders everything.`,
      undo: true,
      trackId: only,
    })
  }

  const correctTrack = async (id: string, { bpm, camelot }: Correction) => {
    const current = featuresOf(id)
    if (!current) return
    const override = {
      bpm: bpm ?? current.tempo.bpm,
      camelot: camelot ?? current.key.camelot,
    }
    setAnalyses((p) => ({ ...p, [id]: applyOverride(current, override) }))
    setShare(null) // a link made before the correction shows the old values
    trackEvent('set_edited', { action: bpm === undefined ? 'correct_key' : 'correct_bpm' })
    await setOverride(id, override).catch(() => {})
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
        {
          plan: edit.plan,
          order: edit.order,
          pinned: edit.pinned,
          bench: reserveIds,
          out: edit.benched,
        },
        refFor,
      ),
      name,
    )
    setSetName(name)
    setSaved({ edit, name })
    // So the next visit can open the files again. Nothing to do where it can't.
    void rememberFiles(tracks).catch(() => {})
    trackEvent('set_saved', { track_count: edit.order.length })
  }

  /** From the button: one permission question, or pick the folder the tracks are in. */
  const reconnectTracks = async () => {
    const set = openedRef.current
    const order = new Set(edit.order)
    const needed = [...new Set([...order, ...libraryIds])].filter((id) => !files.has(id))
    const links = reconnect.links.filter((l) => needed.includes(l.hash))
    const via = reconnect.askPermission && links.some((l) => l.root) ? 'permission' : 'folder'
    setNotice(null)
    setReconnect((r) => ({ ...r, phase: 'busy' }))
    let message: string | null = null
    try {
      let found: PickedFile[]
      if (via === 'permission') {
        found = await openLinked(links, true)
        if (found.length === 0) {
          message = 'Couldn’t open your tracks. Reconnect again to pick their folder.'
        }
      } else {
        const startIn = links.find((l) => l.handle)?.handle
        const entries = await (isDirectoryPickerSupported() ? chooseFolder(startIn) : chooseFiles())
        if (!entries) {
          // Chrome refuses some folders outright, Downloads among them.
          message = 'No folder picked. You can also select the tracks with + Add tracks.'
          return
        }
        found = await findInFolder(
          entries,
          needed.map((id) => ({
            hash: id,
            fileName: display.get(id)?.fileName ?? '',
            durationSec: featuresOf(id)?.durationSec,
          })),
        )
        if (found.length === 0) message = 'None of this set’s tracks are in there.'
      }
      trackEvent('tracks_reconnected', {
        via,
        track_count: found.length,
        failed_count: needed.length - found.length,
      })
      if (found.length === 0) return
      const inSet = needed.filter((id) => order.has(id)).length
      const foundInSet = found.filter((f) => f.knownHash && order.has(f.knownHash)).length
      if (foundInSet < inSet) {
        message = `Found ${foundInSet} of ${inSet} tracks. Reconnect again to look in another folder.`
      }
      await attachFiles(found, (id) => !!featuresOf(id))
    } catch {
      message = 'That didn’t work. Reconnect again to pick the folder.'
    } finally {
      if (openedRef.current === set) {
        // Whatever happened, the next try lets the DJ choose.
        setReconnect((r) => ({ ...r, phase: 'ready', askPermission: false }))
        if (message) setNotice({ text: message })
      }
    }
  }

  /** Names a dot on a graph. The plan's graph may show tracks that aren't in the set yet. */
  const tipFor = (id: string, position: number): TipTrack => ({
    position,
    title: titleOf(id),
    features: featuresOf(id)!,
    ...(edit.order && !edit.order.includes(id) ? { note: 'Not in your set yet' } : {}),
  })

  /** From a dot on the graph to its row, in the middle of what the bar leaves free. */
  const goToTrack = (id: string) => {
    const row = rootRef.current?.querySelector(`[data-id="${CSS.escape(id)}"]`)
    if (!row) return
    const bar = getComputedStyle(document.documentElement).getPropertyValue('--builder-bar')
    const free = window.innerHeight - (parseFloat(bar) || 0)
    const { top, height } = row.getBoundingClientRect()
    window.scrollTo({
      top: window.scrollY + top + height / 2 - (HEADER_PX + free) / 2,
      behavior: 'smooth',
    })
    setSpotted(id)
    trackEvent('set_graph_used', { action: 'go_to_track' })
  }

  const stopPreview = useCallback(() => {
    previewRef.current?.stop()
    previewRef.current = null
    setPreviewing(null)
  }, [])

  /** Play the mix into a track; the same button stops it. */
  const previewJunction = (info: TransitionInfo) => {
    const playing = previewing?.to === info.toId
    stopPreview()
    if (playing) return
    const [from, to] = [info.fromId, info.toId].map((id) => {
      const file = files.get(id)?.file
      const features = featuresOf(id)
      return file && features ? { file, features } : null
    })
    if (!from || !to) return
    const playback = playMix(from, to)
    previewRef.current = playback
    setPreviewing({ to: info.toId, state: { phase: 'loading' } })
    const current = () => previewRef.current === playback
    playback.started.then(
      (started) => {
        if (!started || !current()) return
        setPreviewing({ to: info.toId, state: { phase: 'playing', seconds: started.seconds } })
        trackEvent('transition_previewed', { synced: started.synced })
      },
      () => {
        if (!current()) return
        stopPreview()
        setNotice({ text: 'Couldn’t play this mix. Is the file still there?' })
      },
    )
    void playback.ended.then(() => {
      if (current()) stopPreview()
    })
  }

  // A preview is of the order it was started in.
  useEffect(() => stopPreview, [edit.order, stopPreview])

  const exportAs = (kind: ExportKind, folder: MusicFolder | null) => {
    if (!built) return
    const exp = buildSetExport(built, display, setName, edit.plan)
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
      const id = await createShare(buildSharedSet(built, display, setName, edit.plan))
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
  const withoutFile = (edit.order ?? []).filter((id) => !files.has(id)).length
  const planChanged = !samePlan(plan, edit.plan)

  const statusOf = (id: string) => {
    const a = analyses[id]
    if (isFeatures(a)) return undefined
    if (a === 'analyzing') return 'analyzing…'
    return a ? 'couldn’t analyze' : 'add the file again'
  }
  const rowBase = (id: string) => ({
    id,
    title: titleOf(id),
    artist: display.get(id)?.artist,
    cover: files.get(id)?.tags.cover,
    features: featuresOf(id),
    status: statusOf(id),
  })
  const transitionInto = new Map((built?.transitions ?? []).map((t) => [t.toId, t]))
  const setRows = (edit.order ?? []).map((id): SetRow => {
    const transition = transitionInto.get(id)
    return {
      ...rowBase(id),
      pinned: edit.pinned.includes(id),
      transition,
      canPreview: !!transition && files.has(transition.fromId) && files.has(transition.toId),
      ...(previewing?.to === id ? { preview: previewing.state } : {}),
    }
  })
  const benchRows = reserveIds
    .map((id): BenchRow => ({
      ...rowBase(id),
      kind: edit.benched.includes(id) ? 'out' : newIds.has(id) ? 'new' : 'spare',
    }))
    .sort((a, b) => BENCH_ORDER[a.kind] - BENCH_ORDER[b.kind])

  return (
    <div ref={rootRef} className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
      {/* ── The set at a glance ─────────────────────────────────── */}
      {built && (
        <div className="mb-4 rounded-xl border border-neutral-800 bg-neutral-900/95 p-4">
          {withoutFile > 0 && reconnect.phase !== 'checking' && (
            <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-signal-500/10 px-3 py-2">
              <p className="min-w-0 flex-1 basis-52 text-xs text-neutral-300">
                {missing > 0
                  ? `${missing} of ${edit.order!.length} tracks aren't analyzed in this browser.`
                  : 'Previews need your files.'}
              </p>
              <button
                className={ui.build}
                onClick={() => void reconnectTracks()}
                disabled={busy || reconnect.phase === 'busy'}
              >
                {reconnect.phase === 'busy' ? 'Reconnecting…' : 'Reconnect my tracks'}
              </button>
            </div>
          )}
          <div className="relative mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono text-lg tabular-nums text-signal-500">
              {built.transitions.length > 0 ? `${(built.totalScore * 100).toFixed(0)}%` : '—'}
            </span>
            <span className="text-sm text-neutral-400">
              flow ·{' '}
              <b className="font-medium text-neutral-200">
                {formatMinutes(setMinutes(built.order.map((t) => t.features)))}
              </b>{' '}
              · {edit.order!.length} tracks
              {variety && (
                <>
                  {' '}
                  · <VarietyNote variety={variety} />
                </>
              )}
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
          {edit.pinned.length > 0 && (
            <p className="mb-2 flex flex-wrap items-baseline gap-x-2 text-xs text-neutral-400">
              <span>
                {edit.pinned.length} pinned. Rebuild keeps{' '}
                {edit.pinned.length === 1 ? 'it' : 'them'} in place.
              </span>
              <button
                className="underline underline-offset-2 hover:text-neutral-200"
                onClick={() => act('unpin_all', unpinAll)}
              >
                Unpin all
              </button>
            </p>
          )}
          <SetGraph
            dots={dotsOf(built.order, built.energies)}
            target={edit.plan.energy}
            trackAt={(id) => tipFor(id, edit.order!.indexOf(id) + 1)}
            onSelect={goToTrack}
          />
          <SectionLegend />
        </div>
      )}

      {/* ── The set ─────────────────────────────────────────────── */}
      {setRows.length > 0 && (
        <SetList
          rows={setRows}
          highlightId={spotted ?? notice?.trackId}
          onMove={moveTrack}
          onTogglePin={(id) =>
            act(edit.pinned.includes(id) ? 'unpin' : 'pin', (s) => togglePin(s, id))
          }
          onRemove={takeOut}
          onCorrect={(id, c) => void correctTrack(id, c)}
          onPreview={previewJunction}
        />
      )}

      {benchRows.length > 0 && (
        <BenchList
          rows={benchRows}
          onAdd={addToSet}
          onCorrect={(id, c) => void correctTrack(id, c)}
        />
      )}

      {/* ── The library, before the first build ─────────────────── */}
      {!hasSet && (
        <ol aria-label="Tracks" className="rounded-xl border border-neutral-800 bg-neutral-900/95">
          {libraryIds.map((id) => {
            const row = rowBase(id)
            const fit = fitsById.get(id)
            const leftOut = edit.benched.includes(id)
            return (
              <li key={id} className="border-t border-neutral-800/60 first:border-t-0">
                <div className="group flex items-center gap-2 px-3 py-2 transition-colors hover:bg-neutral-800/70 sm:gap-3">
                  <div
                    className={`flex min-w-0 flex-1 items-center gap-2 sm:gap-3 ${leftOut ? 'opacity-40' : ''}`}
                  >
                    <TrackCore
                      cover={row.cover}
                      title={row.title}
                      artist={row.artist}
                      features={row.features}
                      misfit={fit?.isMisfit ? fit.reasons.join('; ') : undefined}
                      onCorrect={(c) => void correctTrack(id, c)}
                    />
                    {row.status && (
                      <span
                        className={`shrink-0 font-mono text-xs ${
                          analyses[id] === 'analyzing'
                            ? 'animate-pulse text-purple-400'
                            : 'text-neutral-500'
                        }`}
                      >
                        {row.status}
                      </span>
                    )}
                    {row.features && cachedIds.has(id) && (
                      <span className="shrink-0 text-emerald-500" title="From cache">
                        ⚡
                      </span>
                    )}
                  </div>
                  <div className="flex w-16 shrink-0 justify-end">
                    {leftOut ? (
                      <button
                        className={ui.ghost}
                        onClick={() => act('use', (s) => unbench(s, id))}
                        aria-label={`Use ${row.title} in the set`}
                      >
                        Use
                      </button>
                    ) : (
                      <RemoveButton
                        label={`Leave ${row.title} out`}
                        onClick={() => act('leave_out', (s) => bench(s, id))}
                      />
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
      )}

      <BuilderBar
        open={showPanel}
        onToggle={() => setPanelOpen(!showPanel)}
        onAdd={() => void addTracks(pickAudioFiles, 'files')}
        onAddFolder={
          isDirectoryPickerSupported()
            ? () => void addTracks(pickAudioDirectory, 'folder')
            : undefined
        }
        busy={busy}
        status={status}
        history={{ canUndo, canRedo, step }}
        build={{
          label: hasSet ? 'Rebuild' : 'Build set',
          onClick: buildSet,
          disabled: busy || !canBuild || allPinned,
          title: !canBuild
            ? 'Add at least 2 analyzed tracks'
            : allPinned
              ? 'Every track is pinned. Unpin some to rebuild'
              : pinnedHere.length > 0
                ? 'Picks and orders everything except your pinned tracks'
                : undefined,
          due: hasSet && planChanged,
        }}
        plan={plan}
        onPlan={(next) => setDraft({ from: edit.plan, plan: next })}
        onDrawing={setDrawing}
        preview={preview}
        trackAt={(dot, i) => tipFor(dot.id, i + 1)}
        bpmRange={bpmRange}
        available={setMinutes(library.map((t) => t.features))}
        onCancel={planChanged && hasSet ? () => setDraft(null) : undefined}
        onStartOver={hasSet ? beginAgain : undefined}
      />

      <div
        role="status"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--builder-bar,0px)+0.5rem)] z-30 px-3"
      >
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

function mergeTracks(current: TrackFile[], incoming: TrackFile[]): TrackFile[] {
  const byHash = new Map(current.map((t) => [t.contentHash, t]))
  for (const t of incoming) byHash.set(t.contentHash, t)
  return [...byHash.values()]
}

function isFeatures(a: Analysis | undefined): a is TrackFeatures {
  return !!a && a !== 'analyzing' && !('error' in a)
}
