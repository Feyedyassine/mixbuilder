import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { evenly } from '@/sequencing/arc'
import { makeTrack } from '@/sequencing/fixtures'
import SetGraph from '@/ui/SetGraph'

// Four tracks on a flat curve, the third far below it. Real pointer events and layout.

const onSelect = vi.fn()
const ENERGY = [0.5, 0.55, 0.1, 0.5]

function graph() {
  render(
    <div style={{ width: 800 }}>
      <style>
        {'.relative{position:relative;height:64px;width:100%}.absolute{position:absolute}'}
      </style>
      <SetGraph
        dots={ENERGY.map((energy, i) => ({ id: `t${i}`, x: 0.125 + i / 4, energy, bpm: 124 }))}
        target={evenly(0.5, 0.5)}
        trackAt={(id) => ({
          position: Number(id.slice(1)) + 1,
          title: `Song ${id}`,
          features: makeTrack({ bpm: 124, camelot: '8A' }),
        })}
        onSelect={onSelect}
      />
      <p>elsewhere</p>
    </div>,
  )
  return screen.getByRole('img')
}

/** At the given share of the graph's width. */
async function fire(el: HTMLElement, type: string, at: number, pointerType = 'mouse') {
  const box = el.getBoundingClientRect()
  const init = { bubbles: true, clientX: box.left + at * box.width, clientY: box.top + 20 }
  el.dispatchEvent(
    type === 'click'
      ? new MouseEvent(type, init)
      : new PointerEvent(type, { ...init, pointerType }),
  )
  await settle()
}
const tip = () => screen.queryByRole('tooltip')

/** React draws pointer moves a little later than clicks. */
const settle = () => new Promise((r) => setTimeout(r, 50))

afterEach(() => {
  cleanup()
  onSelect.mockClear()
})

describe('SetGraph', () => {
  it('names the track under the mouse and goes to it on click', async () => {
    const el = graph()
    expect(tip()).toBeNull()
    await fire(el, 'pointermove', 0.6)
    expect(tip()).toHaveTextContent(/3\.\s*Song t2/)
    expect(tip()).toHaveTextContent(/Energy \d+ · 124 BPM · 8A/)
    await fire(el, 'pointerdown', 0.6)
    await fire(el, 'click', 0.6)
    expect(onSelect).toHaveBeenCalledWith('t2')
    // React listens for leaving through `pointerout`.
    await fire(el, 'pointerout', 0.6)
    expect(tip()).toBeNull()
  })

  it('lets a finger look first: the same track tapped again goes there', async () => {
    const el = graph()
    const tap = async (at: number) => {
      await fire(el, 'pointerdown', at, 'touch')
      await fire(el, 'pointerup', at, 'touch')
      await fire(el, 'pointerout', at, 'touch')
      await fire(el, 'click', at)
    }
    await tap(0.1)
    expect(tip()).toHaveTextContent('Song t0')
    await tap(0.9)
    expect(tip()).toHaveTextContent('Song t3')
    expect(onSelect).not.toHaveBeenCalled()
    await tap(0.9)
    expect(onSelect).toHaveBeenCalledWith('t3')
    await fire(screen.getByText('elsewhere'), 'pointerdown', 0.5, 'touch')
    expect(tip()).toBeNull()
  })

  it('points out the track that strays from the curve', () => {
    const el = graph()
    expect(screen.getByText('1 track strays from your energy curve')).toBeInTheDocument()
    expect(el).toHaveAccessibleName(/4 tracks, 1 far from your curve/)
    expect(el.querySelectorAll('circle[fill="#f87171"]')).toHaveLength(1)
  })
})
