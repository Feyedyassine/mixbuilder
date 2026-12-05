import type { TrackFeatures } from '@/analysis/feature-schema'
import { introSection, outroSection } from '@/sequencing/scoring'
import { fitGrid, kickEnvelope, kickNudge } from './beat-grid'
import { excerptWindows, planMix, type Excerpt, type MixPlan } from './mix-plan'

// Plays the mix from one track into the next with the Web Audio API: each track decoded
// once, cut to the bits a preview needs, and played on a shared clock so the beats stay
// together. Decoding is the slow part (a second or two), so cut bits are kept for the
// tracks used last; the next mix along shares one of them.

const SAMPLE_RATE = 44100
/** Tracks kept ready. A decoded bit of stereo audio is around 10 MB. */
const KEEP = 6
/** Bass cut on the track going out after the swap, in dB, and where it starts. */
const BASS_CUT = -30
const BASS_HZ = 180

export interface Track {
  file: File
  features: TrackFeatures
}

interface Cut {
  audio: AudioBuffer
  excerpt: Excerpt
  kicks: Float64Array
}

interface Cuts {
  outgoing: Cut
  incoming: Cut
}

const cache = new Map<File, Promise<Cuts>>()

function cut(full: AudioBuffer, from: number, to: number): AudioBuffer {
  const start = Math.floor(from * full.sampleRate)
  const end = Math.min(full.length, Math.ceil(to * full.sampleRate))
  const part = new AudioBuffer({
    length: Math.max(1, end - start),
    numberOfChannels: full.numberOfChannels,
    sampleRate: full.sampleRate,
  })
  for (let c = 0; c < full.numberOfChannels; c++) {
    part.copyToChannel(full.getChannelData(c).subarray(start, end), c)
  }
  return part
}

function mono(audio: AudioBuffer): Float32Array {
  const out = new Float32Array(audio.length)
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const data = audio.getChannelData(c)
    for (let i = 0; i < out.length; i++) out[i]! += data[i]! / audio.numberOfChannels
  }
  return out
}

async function decodeCuts({ file, features }: Track): Promise<Cuts> {
  const full = await new OfflineAudioContext(2, 1, SAMPLE_RATE).decodeAudioData(
    await file.arrayBuffer(),
  )
  const windows = excerptWindows({
    bpm: features.tempo.bpm,
    durationSec: full.duration,
    outroEnd: outroSection(features).endSec,
    introStart: introSection(features).startSec,
  })
  const make = (w: { from: number; to: number }, markSec: number): Cut => {
    const audio = cut(full, w.from, w.to)
    const signal = mono(audio)
    return {
      audio,
      kicks: kickEnvelope(signal, audio.sampleRate),
      excerpt: {
        grid: fitGrid(signal, audio.sampleRate, features.tempo.bpm),
        duration: audio.duration,
        mark: markSec - w.from,
      },
    }
  }
  return {
    outgoing: make(windows.outgoing, outroSection(features).endSec),
    incoming: make(windows.incoming, introSection(features).startSec),
  }
}

/** A track's cut bits, from the cache when possible. */
function cutsOf(track: Track): Promise<Cuts> {
  let cuts = cache.get(track.file)
  if (cuts) cache.delete(track.file)
  else cuts = decodeCuts(track)
  cache.set(track.file, cuts)
  cuts.catch(() => cache.delete(track.file))
  while (cache.size > KEEP) cache.delete(cache.keys().next().value!)
  return cuts
}

/**
 * Wire up a planned mix on any audio context, starting at `at` on its clock. Returns the
 * sources, to stop them early.
 */
export function scheduleMix(
  ctx: BaseAudioContext,
  plan: MixPlan,
  outgoing: AudioBuffer,
  incoming: AudioBuffer,
  at: number,
  { bassSwap = true }: { bassSwap?: boolean } = {},
): AudioBufferSourceNode[] {
  const t = (s: number) => at + s
  const fade = plan.beat * 4
  const swapRamp = plan.beat / 4
  const cut = bassSwap ? BASS_CUT : 0

  const voice = (audio: AudioBuffer, rate: number) => {
    const source = new AudioBufferSourceNode(ctx, { buffer: audio, playbackRate: rate })
    const bass = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: BASS_HZ, gain: 0 })
    const level = new GainNode(ctx, { gain: 0 })
    source.connect(bass).connect(level).connect(ctx.destination)
    return { source, bass: bass.gain, level: level.gain }
  }

  const a = voice(outgoing, 1)
  a.level.setValueAtTime(1, t(0))
  a.level.setValueAtTime(1, t(plan.alone - fade))
  a.level.linearRampToValueAtTime(0, t(plan.alone))
  a.bass.setValueAtTime(0, t(plan.swap - swapRamp))
  a.bass.linearRampToValueAtTime(cut, t(plan.swap + swapRamp))
  a.source.start(t(0), plan.outFrom, plan.alone)

  const b = voice(incoming, plan.rate)
  b.bass.setValueAtTime(cut, t(0))
  b.bass.setValueAtTime(cut, t(plan.swap - swapRamp))
  b.bass.linearRampToValueAtTime(0, t(plan.swap + swapRamp))
  b.level.setValueAtTime(0, t(plan.together))
  b.level.linearRampToValueAtTime(1, t(plan.together + fade))
  b.level.setValueAtTime(1, t(plan.end - plan.beat * 2))
  b.level.linearRampToValueAtTime(0, t(plan.end))
  b.source.start(t(plan.together), plan.inFrom, (plan.end - plan.together) * plan.rate)

  return [a.source, b.source]
}

/** Plan the mix between two tracks: decodes both (or takes them from the cache). */
export async function prepareMix(outgoing: Track, incoming: Track) {
  const [from, to] = await Promise.all([cutsOf(outgoing), cutsOf(incoming)])
  let plan = planMix(from.outgoing.excerpt, to.incoming.excerpt)
  if (plan.synced) {
    const nudge = kickNudge(
      { kicks: from.outgoing.kicks, from: plan.outFrom + plan.together },
      { kicks: to.incoming.kicks, from: plan.inFrom, rate: plan.rate },
      plan.alone - plan.together,
      SAMPLE_RATE,
    )
    plan = { ...plan, inFrom: Math.max(0, plan.inFrom - nudge * plan.rate) }
  }
  return {
    plan,
    outgoing: from.outgoing.audio,
    incoming: to.incoming.audio,
  }
}

let shared: AudioContext | null = null

export interface MixPlayback {
  /** Once it plays: its length in seconds and whether the beats are matched. Null if stopped first. */
  started: Promise<{ seconds: number; synced: boolean } | null>
  /** When it has played to the end. */
  ended: Promise<void>
  stop: () => void
}

/** Play the mix. Call from a click: browsers only allow sound that a person started. */
export function playMix(outgoing: Track, incoming: Track): MixPlayback {
  const ctx = (shared ??= new AudioContext())
  void ctx.resume()
  let sources: AudioBufferSourceNode[] = []
  let stopped = false
  let finish = () => {}
  const ended = new Promise<void>((resolve) => (finish = resolve))
  const stop = () => {
    stopped = true
    for (const s of sources) {
      try {
        s.stop()
      } catch {
        // Not started yet.
      }
      s.disconnect()
    }
    sources = []
    finish()
  }
  const started = prepareMix(outgoing, incoming).then(
    ({ plan, outgoing: a, incoming: b }) => {
      if (stopped) return null
      sources = scheduleMix(ctx, plan, a, b, ctx.currentTime + 0.05)
      sources[1]!.onended = finish
      return { seconds: plan.end, synced: plan.synced }
    },
    (error: unknown) => {
      finish()
      throw error
    },
  )
  return { started, ended, stop }
}
