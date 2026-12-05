import { analyzeAudioFile, refreshAudioFile } from './analysis-service'
import { needsRefresh, type TrackCharacter, type TrackFeatures } from './feature-schema'
import { localGet, localSet } from '@/storage/idb-cache'
import { getOverride } from '@/storage/overrides'
import { applyOverride, resolveFeatures, type ResolvedFeatures } from '@/storage/feature-resolver'

// Bridges analysis and storage: resolve a track's features through the local
// cache, only decoding + running the worker on a miss. Any saved manual BPM/key
// correction is re-applied on top.

export async function analyzeWithCache(file: File, hash: string): Promise<ResolvedFeatures> {
  const resolved = await resolveFeatures(
    { hash, analyze: () => analyzeAudioFile(file) },
    { localGet, localSet },
  )
  const override = await getOverride(hash).catch(() => null)
  return override ? { ...resolved, features: applyOverride(resolved.features, override) } : resolved
}

/**
 * Bring a stored analysis up to date (character, sections) and keep it. Returns what changed,
 * or null when there's nothing stored. Corrections stay as they were: they sit on top.
 */
export async function refreshStored(file: File, hash: string): Promise<RefreshedParts | null> {
  const stored = await localGet(hash)
  if (!stored) return null
  const parts: RefreshedParts = needsRefresh(stored)
    ? await refreshAudioFile(file, stored)
    : {
        sections: stored.sections,
        sectionsVersion: stored.sectionsVersion ?? 1,
        character: stored.character!,
      }
  if (needsRefresh(stored)) await localSet(hash, { ...stored, ...parts })
  return parts
}

export interface RefreshedParts {
  sections: TrackFeatures['sections']
  sectionsVersion: number
  character: TrackCharacter
}
