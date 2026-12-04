import { describe, expect, it } from 'vitest'
import { serializeSet, toTrackRef } from '@/storage/sets-store'
import { sequenceInOrder, type AnalyzedTrack } from '@/sequencing/sequencer'
import { makeTrack } from '@/sequencing/fixtures'
import type { TrackDisplay } from '@/export/build'

describe('serializeSet', () => {
  const display = new Map<string, TrackDisplay>([
    ['h1', { fileName: 'one.mp3', title: 'One', artist: 'X' }],
    ['h2', { fileName: 'two.mp3', relativePath: 'Deep/two.mp3', title: 'Two' }],
  ])
  const features = makeTrack({ bpm: 124, camelot: '8A' })
  const refFor = (h: string) => toTrackRef(h, display.get(h), features)

  it('captures ordered hashes, display info, BPM/key and arc', () => {
    const data = serializeSet({ arc: 'warmup', order: ['h1', 'h2'], locked: [], bench: [] }, refFor)
    expect(data).toEqual({
      version: 1,
      arc: 'warmup',
      tracks: [
        { hash: 'h1', fileName: 'one.mp3', title: 'One', artist: 'X', bpm: 124, camelot: '8A' },
        {
          hash: 'h2',
          fileName: 'two.mp3',
          // Only stored when it adds something beyond the file name.
          relativePath: 'Deep/two.mp3',
          title: 'Two',
          bpm: 124,
          camelot: '8A',
        },
      ],
    })
  })

  it('keeps locks and the bench', () => {
    const data = serializeSet({ arc: 'flat', order: ['h1'], locked: ['h1'], bench: ['h2'] }, refFor)
    expect(data.locked).toEqual(['h1'])
    expect(data.bench?.map((t) => t.title)).toEqual(['Two'])
  })

  it('saves a track that has no analysis here without inventing BPM or key', () => {
    expect(toTrackRef('h9', undefined)).toEqual({ hash: 'h9', fileName: '', title: 'h9' })
  })
})

describe('sequenceInOrder', () => {
  it('preserves the given order and builds n-1 transitions', () => {
    const tracks: AnalyzedTrack[] = ['8A', '2B', '9A'].map((c, i) => ({
      id: `h${i}`,
      features: makeTrack({ camelot: c }),
    }))
    const set = sequenceInOrder(tracks)
    expect(set.order.map((t) => t.id)).toEqual(['h0', 'h1', 'h2'])
    expect(set.transitions).toHaveLength(2)
  })

  it('handles an empty set', () => {
    const set = sequenceInOrder([])
    expect(set.order).toHaveLength(0)
    expect(set.transitions).toHaveLength(0)
  })
})
