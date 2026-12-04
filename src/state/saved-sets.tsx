import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { TrackFeatures } from '@/analysis/feature-schema'
import { applyOverride } from '@/storage/feature-resolver'
import { localGet } from '@/storage/idb-cache'
import { getOverride } from '@/storage/overrides'
import {
  deleteSet,
  listSets,
  loadSet,
  renameSet,
  requestPersistentStorage,
  saveSet,
  type SavedSetData,
  type SetSummary,
} from '@/storage/sets-store'

/** Payload handed to whoever renders the built set (SetBuilder) when one is opened. */
export interface OpenedSet {
  name: string
  data: SavedSetData
  /** Analysis available in this browser, with the DJ's BPM/key corrections applied. */
  features: Map<string, TrackFeatures>
}

/** Returns false to decline (the DJ chose to keep working on the current set). */
type SetReceiver = (s: OpenedSet) => boolean

interface SavedSetsValue {
  sets: SetSummary[]
  currentId: string | null
  setCurrentId: (id: string | null) => void
  refresh: () => Promise<void>
  open: (id: string) => Promise<void>
  remove: (id: string) => Promise<void>
  rename: (id: string, name: string) => Promise<void>
  save: (data: SavedSetData, name: string) => Promise<void>
  registerReceiver: (fn: SetReceiver | null) => void
}

const Ctx = createContext<SavedSetsValue | null>(null)

/**
 * Owns the saved-sets list so it can be reached from the header (any screen,
 * including the empty landing) as well as the builder. Opening a set does the data
 * work here and hands the result to a receiver the builder registers.
 */
export function SavedSetsProvider({ children }: { children: ReactNode }) {
  const [sets, setSets] = useState<SetSummary[]>([])
  const [currentId, setCurrentId] = useState<string | null>(null)
  const receiverRef = useRef<SetReceiver | null>(null)

  const refresh = useCallback(async () => {
    setSets(await listSets().catch(() => []))
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
  }, [refresh])

  const open = useCallback(async (id: string) => {
    const record = await loadSet(id)
    if (!record) return
    const features = new Map<string, TrackFeatures>()
    for (const { hash } of [...record.data.tracks, ...(record.data.bench ?? [])]) {
      const cached = await localGet(hash)
      if (cached) features.set(hash, applyOverride(cached, await getOverride(hash)))
    }
    const accepted = receiverRef.current?.({ name: record.name, data: record.data, features })
    if (accepted) setCurrentId(id)
  }, [])

  const remove = useCallback(
    async (id: string) => {
      await deleteSet(id)
      setCurrentId((c) => (c === id ? null : c))
      await refresh()
    },
    [refresh],
  )

  const rename = useCallback(
    async (id: string, name: string) => {
      await renameSet(id, name)
      await refresh()
    },
    [refresh],
  )

  const save = useCallback(
    async (data: SavedSetData, name: string) => {
      const id = await saveSet(name, data, currentId ?? undefined)
      setCurrentId(id)
      void requestPersistentStorage()
      await refresh()
    },
    [currentId, refresh],
  )

  const registerReceiver = useCallback((fn: SetReceiver | null) => {
    receiverRef.current = fn
  }, [])

  const value = useMemo(
    () => ({
      sets,
      currentId,
      setCurrentId,
      refresh,
      open,
      remove,
      rename,
      save,
      registerReceiver,
    }),
    [sets, currentId, refresh, open, remove, rename, save, registerReceiver],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components -- provider + hook colocated by design
export function useSavedSets(): SavedSetsValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useSavedSets must be used within SavedSetsProvider')
  return v
}
