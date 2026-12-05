import { analyzeAudioFile, describeAudioFile } from './analysis-service'
import type { TrackCharacter } from './feature-schema'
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

/** Complete a stored analysis made before tracks had a character. */
export async function addCharacter(file: File, hash: string): Promise<TrackCharacter | null> {
  const stored = await localGet(hash)
  if (!stored) return null
  if (stored.character) return stored.character
  const character = await describeAudioFile(file, stored.tempo.bpm)
  await localSet(hash, { ...stored, character })
  return character
}
