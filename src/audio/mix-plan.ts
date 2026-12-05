import type { BeatGrid } from './beat-grid'

// When what plays in a preview of the mix from one track into the next. Pure timing,
// so it can be checked to the millisecond; mix-player.ts turns it into sound.
//
// The next track plays at the outgoing one's tempo, its first beat on a beat of the
// outgoing track, 16 beats before the outro ends: 8 beats of the outgoing track alone,
// 16 together (the bass swapping halfway), then 8 of the new one.

const LEAD = 8
const OVERLAP = 16
const TAIL = 8
/** Beyond this tempo difference a preview in time would sound wrong: just blend them. */
const MAX_STRETCH = 0.06
/** Seconds of each part when the beats can't be matched. */
const PLAIN = { lead: 4, overlap: 8, tail: 4 }

/** A slice of a track: what the grid was fitted to and where the music stops or starts. */
export interface Excerpt {
  grid: BeatGrid
  /** Seconds of audio available. */
  duration: number
  /** Outgoing: where its music ends. Incoming: where it begins. In excerpt seconds. */
  mark: number
}

export interface MixPlan {
  /** Beats matched; otherwise a plain blend. */
  synced: boolean
  /** Playback speed of the incoming track (1 = as recorded). */
  rate: number
  /** Where each track starts playing in its excerpt, in seconds. */
  outFrom: number
  inFrom: number
  /** Moments of the preview, in seconds from its start. */
  together: number
  swap: number
  alone: number
  end: number
  /** Length of a beat in the preview, in seconds. */
  beat: number
}

const usable = (e: Excerpt) => e.grid.steady

/** What to cut from each track (in track seconds) so every kind of preview fits. */
export function excerptWindows(track: {
  bpm: number
  durationSec: number
  /** Where the outro's music ends, and where the intro's begins. */
  outroEnd: number
  introStart: number
}) {
  const beat = 60 / track.bpm
  const before = Math.max((LEAD + OVERLAP + 2) * beat, PLAIN.lead + PLAIN.overlap)
  const after = Math.max(
    ((OVERLAP + TAIL + 2) * beat) / (1 - MAX_STRETCH),
    PLAIN.overlap + PLAIN.tail,
  )
  return {
    outgoing: {
      from: Math.max(0, track.outroEnd - before - 1),
      to: Math.min(track.durationSec, track.outroEnd + 1),
    },
    incoming: {
      from: Math.max(0, track.introStart - 0.5),
      to: Math.min(track.durationSec, track.introStart + after + 1),
    },
  }
}

export function planMix(outgoing: Excerpt, incoming: Excerpt): MixPlan {
  const rate = outgoing.grid.bpm / incoming.grid.bpm
  if (usable(outgoing) && usable(incoming) && Math.abs(rate - 1) <= MAX_STRETCH) {
    const beat = 60 / outgoing.grid.bpm
    const g = outgoing.grid.firstBeat
    // The last beat before the music ends, counting back from there keeps the phrase.
    const last = Math.floor((outgoing.mark - g) / beat + 0.25)
    const mixAt = Math.max(0, last - OVERLAP)
    const lead = Math.min(LEAD, mixAt)
    // The incoming track's first beat at or after where its music begins.
    const inBeat = (60 / incoming.grid.bpm) * 1
    const inFirst =
      incoming.grid.firstBeat +
      Math.max(0, Math.ceil((incoming.mark - incoming.grid.firstBeat) / inBeat - 0.25)) * inBeat
    const needed = (OVERLAP + TAIL) * inBeat
    if (mixAt - lead >= 0 && inFirst + needed <= incoming.duration) {
      const together = lead * beat
      return {
        synced: true,
        rate,
        outFrom: g + (mixAt - lead) * beat,
        inFrom: inFirst,
        together,
        swap: together + (OVERLAP / 2) * beat,
        alone: together + OVERLAP * beat,
        end: together + (OVERLAP + TAIL) * beat,
        beat,
      }
    }
  }
  const outFrom = Math.max(0, outgoing.mark - PLAIN.lead - PLAIN.overlap)
  const together = Math.min(PLAIN.lead, outgoing.mark - outFrom)
  return {
    synced: false,
    rate: 1,
    outFrom,
    inFrom: incoming.mark,
    together,
    swap: together + PLAIN.overlap / 2,
    alone: together + PLAIN.overlap,
    end: together + PLAIN.overlap + PLAIN.tail,
    beat: 0.5,
  }
}
