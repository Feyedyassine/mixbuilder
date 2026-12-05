// Synthetic club loops for the beat and mix tests: a kick on every beat, bass and hats
// between them, so finding the beat means telling the kick from the rest.

export const SR = 44100

/** Deterministic noise. */
const noise = (i: number) => {
  const x = Math.sin(i * 12.9898) * 43758.5453
  return x - Math.floor(x) - 0.5
}

export function clubLoop(
  bpm: number,
  seconds: number,
  {
    firstBeat = 0.1,
    kicks = true,
    bass = true,
  }: { firstBeat?: number; kicks?: boolean; bass?: boolean } = {},
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.round(seconds * SR))
  const beat = (60 / bpm) * SR
  for (let k = 0; firstBeat * SR + k * beat < out.length; k++) {
    const at = Math.round(firstBeat * SR + k * beat)
    const off = Math.round(at + beat / 2)
    for (let i = 0; i < 9000; i++) {
      if (kicks && at + i < out.length) {
        out[at + i]! +=
          0.9 *
          Math.sin(2 * Math.PI * (50 * (i / SR) + 3 * (1 - Math.exp(-i / 900)))) *
          Math.exp(-i / 4000)
      }
      if (off + i < out.length) {
        if (bass)
          out[off + i]! += 0.35 * Math.sin((2 * Math.PI * 65 * i) / SR) * Math.exp(-i / 3000)
        out[off + i]! += 0.2 * noise(off + i) * Math.exp(-i / 500)
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i]! += 0.05 * Math.sin((2 * Math.PI * 330 * i) / SR)
  return out
}
