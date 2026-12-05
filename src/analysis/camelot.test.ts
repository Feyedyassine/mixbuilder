import { describe, expect, it } from 'vitest'
import { inKey, keyOfCamelot, parseKeyInput, toCamelot } from '@/analysis/camelot'

describe('toCamelot', () => {
  // Canonical Camelot wheel: all 24 keys.
  const major: Record<string, string> = {
    C: '8B',
    'C#': '3B',
    D: '10B',
    Eb: '5B',
    E: '12B',
    F: '7B',
    'F#': '2B',
    G: '9B',
    Ab: '4B',
    A: '11B',
    Bb: '6B',
    B: '1B',
  }
  const minor: Record<string, string> = {
    C: '5A',
    'C#': '12A',
    D: '7A',
    Eb: '2A',
    E: '9A',
    F: '4A',
    'F#': '11A',
    G: '6A',
    Ab: '1A',
    A: '8A',
    Bb: '3A',
    B: '10A',
  }

  it('maps all 12 major keys', () => {
    for (const [key, code] of Object.entries(major)) {
      expect(toCamelot(key, 'major')).toBe(code)
    }
  })

  it('maps all 12 minor keys', () => {
    for (const [key, code] of Object.entries(minor)) {
      expect(toCamelot(key, 'minor')).toBe(code)
    }
  })

  it('handles enharmonic spellings', () => {
    expect(toCamelot('Db', 'major')).toBe(toCamelot('C#', 'major'))
    expect(toCamelot('G#', 'minor')).toBe(toCamelot('Ab', 'minor'))
  })

  it('returns empty for an unknown note', () => {
    expect(toCamelot('H', 'major')).toBe('')
  })
})

describe('keyOfCamelot', () => {
  it('inverts toCamelot for all 24 codes', () => {
    for (let n = 1; n <= 12; n++) {
      for (const letter of ['A', 'B']) {
        const k = keyOfCamelot(`${n}${letter}`)
        expect(k && toCamelot(k.key, k.scale)).toBe(`${n}${letter}`)
      }
    }
  })
  it('rejects anything else', () => {
    expect(keyOfCamelot('13A')).toBeNull()
    expect(keyOfCamelot('')).toBeNull()
  })
})

describe('parseKeyInput', () => {
  it.each([
    ['8a', '8A'],
    [' 12B ', '12B'],
    ['Am', '8A'],
    ['a minor', '8A'],
    ['C', '8B'],
    ['F#m', '11A'],
    ['Gbm', '11A'],
    ['B♭', '6B'],
    ['bb min', '3A'],
    ['b', '1B'],
    ['AM', '11B'],
  ])('%s → %s', (input, expected) => expect(parseKeyInput(input)).toBe(expected))

  it.each(['', 'H', '13A', '0B', 'fast', '8C'])('rejects %j', (input) =>
    expect(parseKeyInput(input)).toBeNull(),
  )
})

describe('inKey', () => {
  it('accepts the same key, its neighbours and its relative', () => {
    for (const key of ['8A', '7A', '9A', '8B']) expect(inKey('8A', key)).toBe(true)
    expect(inKey('12A', '1A')).toBe(true)
  })

  it('rejects everything else, unknown keys included', () => {
    for (const key of ['9B', '10A', '2A', '']) expect(inKey('8A', key)).toBe(false)
  })
})
