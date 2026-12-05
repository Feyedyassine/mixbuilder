import { expect, it } from 'vitest'
import { fitGrid, kickEnvelope, kickNudge } from '@/audio/beat-grid'
import { planMix } from '@/audio/mix-plan'
import { scheduleMix } from '@/audio/mix-player'
import { SR, clubLoop } from '@/audio/test-loops'

// The real audio graph, rendered offline: two loops at different tempos and offsets come
// out with their kicks together.

const buffer = (mono: Float32Array<ArrayBuffer>) => {
  const b = new AudioBuffer({ length: mono.length, numberOfChannels: 1, sampleRate: SR })
  b.copyToChannel(mono, 0)
  return b
}

it('plays the next track in time with the one going out', async () => {
  const out = clubLoop(124, 30, { firstBeat: 0.21 })
  const into = clubLoop(121.5, 22, { firstBeat: 0.433 })
  let plan = planMix(
    { grid: fitGrid(out, SR, 124), duration: 30, mark: 29.5 },
    { grid: fitGrid(into, SR, 121), duration: 22, mark: 0.3 },
  )
  expect(plan.synced).toBe(true)
  const nudge = kickNudge(
    { kicks: kickEnvelope(out, SR), from: plan.outFrom + plan.together },
    { kicks: kickEnvelope(into, SR), from: plan.inFrom, rate: plan.rate },
    plan.alone - plan.together,
    SR,
  )
  plan = { ...plan, inFrom: plan.inFrom - nudge * plan.rate }

  // Each track rendered alone, so their kicks can be compared.
  const render = async (a: Float32Array<ArrayBuffer>, b: Float32Array<ArrayBuffer>) => {
    const ctx = new OfflineAudioContext(1, Math.ceil((plan.end + 0.2) * SR), SR)
    scheduleMix(ctx, plan, buffer(a), buffer(b), 0, { bassSwap: false })
    return (await ctx.startRendering()).getChannelData(0)
  }
  const silence = (x: Float32Array<ArrayBuffer>) => new Float32Array(x.length)
  const heardOut = kickEnvelope(await render(out, silence(into)), SR)
  const heardIn = kickEnvelope(await render(silence(out), into), SR)

  // The offset at which the two kick lines match best, while they play together.
  const fps = SR / Math.round(SR / 1000)
  const [from, to] = [plan.together + 2 * plan.beat, plan.alone - 2 * plan.beat].map((s) =>
    Math.round(s * fps),
  )
  let best = 0
  let apart = 0
  for (let lag = -60; lag <= 60; lag++) {
    let sum = 0
    for (let n = from!; n < to!; n++) sum += heardOut[n]! * (heardIn[n + lag] ?? 0)
    if (sum > best) [best, apart] = [sum, lag]
  }
  expect(Math.abs(apart / fps)).toBeLessThan(0.005)
})
