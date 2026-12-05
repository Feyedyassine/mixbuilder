// Camelot-wheel mapping. Keyed by pitch class (0–11) so it's robust to enharmonic
// spellings (Essentia may return either sharps or flats).

const PITCH_CLASS: Record<string, number> = {
  C: 0,
  'B#': 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  Fb: 4,
  F: 5,
  'E#': 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
  Cb: 11,
}

// Camelot number by pitch class.
const MAJOR_NUMBER = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1]
const MINOR_NUMBER = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10]

export function pitchClassOf(note: string): number | undefined {
  return PITCH_CLASS[note.trim()]
}

/**
 * Map a key + scale to its Camelot code (e.g. C major → "8B", A minor → "8A").
 * Returns an empty string for an unrecognized note.
 */
export function toCamelot(key: string, scale: 'major' | 'minor'): string {
  const pc = pitchClassOf(key)
  if (pc === undefined) return ''
  return scale === 'major' ? `${MAJOR_NUMBER[pc]}B` : `${MINOR_NUMBER[pc]}A`
}

const NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']

/** The musical key behind a Camelot code ("8A" → A minor), or null if it isn't one. */
export function keyOfCamelot(code: string): { key: string; scale: 'major' | 'minor' } | null {
  const scale = code.endsWith('B') ? 'major' : 'minor'
  const key = NOTES.find((note) => toCamelot(note, scale) === code)
  return key ? { key, scale } : null
}

/**
 * Read a key the way a DJ might type it and return its Camelot code: "8a", "Am",
 * "F# minor", "Bb", "C maj". Null when it isn't a key.
 */
export function parseKeyInput(input: string): string | null {
  const text = input.trim()
  const code = text.toUpperCase()
  if (keyOfCamelot(code)) return code
  const m = /^([A-Ga-g])([#♯b♭]?)\s*(m|min|minor|M|maj|major)?$/.exec(text)
  if (!m) return null
  const accidental = m[2] === '♯' ? '#' : m[2] === '♭' ? 'b' : m[2]!
  const minor = m[3] === 'm' || m[3] === 'min' || m[3] === 'minor'
  return toCamelot(m[1]!.toUpperCase() + accidental, minor ? 'minor' : 'major') || null
}

/** Whether two keys mix in key: the same, next to each other, or relative major/minor. */
export function inKey(a: string, b: string): boolean {
  if (!keyOfCamelot(a) || !keyOfCamelot(b)) return false
  const apart = Math.abs(parseInt(a) - parseInt(b))
  const steps = Math.min(apart, 12 - apart)
  return steps === 0 || (steps === 1 && a.slice(-1) === b.slice(-1))
}
