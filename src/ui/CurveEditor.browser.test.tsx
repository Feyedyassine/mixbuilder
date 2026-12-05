import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from 'vitest/browser'
import { evenly, type CurvePoint } from '@/sequencing/arc'
import { makeTrack } from '@/sequencing/fixtures'
import CurveEditor from '@/ui/CurveEditor'

// Real pointer events on a real layout.

const TRACKS = [0.2, 0.5, 0.8].map((x) => ({ x, y: 0.5, odd: x === 0.5 }))

const onDrawing = vi.fn()
let now: CurvePoint[] | undefined

function Editor() {
  const [points, setPoints] = useState(evenly(0.5, 0.5, 0.5, 0.5, 0.5))
  return (
    <div style={{ width: 600 }}>
      {/* The classes' sizes, as the stylesheet isn't loaded here. */}
      <style>
        {'.relative{position:relative;height:176px;width:100%}.absolute{position:absolute}'}
      </style>
      <CurveEditor
        label="Energy"
        points={points}
        tracks={TRACKS}
        trackAt={(i) => ({ position: i + 1, title: `Track ${i + 1}`, features: makeTrack() })}
        low={0}
        high={1}
        lowLabel="Low"
        highLabel="High"
        format={String}
        onChange={(next) => {
          now = next
          setPoints(next)
        }}
        onDrawing={onDrawing}
      />
    </div>
  )
}

const chart = () => screen.getAllByRole('slider')[0]!.parentElement!
/** Press, move and release inside the chart, in pixels from its corner. */
async function drag(from: [number, number], to: [number, number]) {
  const box = chart().getBoundingClientRect()
  const fire = (type: string, [x, y]: [number, number]) =>
    chart().dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 1,
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: box.left + x,
        clientY: box.top + y,
      }),
    )
  chart().setPointerCapture = () => {}
  fire('pointerdown', from)
  await settle()
  fire('pointermove', to)
  await settle()
  fire('pointerup', to)
  await settle()
}

/** React draws pointer moves a little later than clicks. */
const settle = () => new Promise((r) => setTimeout(r, 50))

afterEach(() => {
  cleanup()
  onDrawing.mockClear()
  now = undefined
})

describe('CurveEditor', () => {
  it('grabs the nearest point, even when you miss it', async () => {
    render(<Editor />)
    await drag([300, 120], [300, 16])
    expect(now![2]!.y).toBeCloseTo(1)
    expect(now!.filter((p) => p.y !== 0.5)).toHaveLength(1)
    expect(onDrawing.mock.calls).toEqual([[true], [false]])
  })

  it('keeps points in order and the ends at the ends', async () => {
    render(<Editor />)
    await drag([300, 80], [20, 80])
    expect(now![2]!.x).toBeGreaterThan(now![1]!.x)
    await drag([36, 80], [400, 300])
    expect(now![0]).toEqual({ x: 0, y: 0 })
  })

  it('names the track the mouse is at, without changing the curve', async () => {
    render(<Editor />)
    const box = chart().getBoundingClientRect()
    const hover = async (x: number, pointerType: string) => {
      const at = { clientX: box.left + x, clientY: box.top + 40, bubbles: true, pointerType }
      chart().dispatchEvent(new PointerEvent('pointermove', at))
      await settle()
    }
    await hover(290, 'touch')
    expect(screen.queryByRole('tooltip')).toBeNull()
    await hover(290, 'mouse')
    expect(screen.getByRole('tooltip')).toHaveTextContent(/2\.\s*Track 2.*128 BPM/)
    await hover(580, 'mouse')
    expect(screen.getByRole('tooltip')).toHaveTextContent('Track 3')
    expect(now).toBeUndefined()
  })

  it('moves points with the arrow keys', async () => {
    render(<Editor />)
    screen.getByRole('slider', { name: 'Energy, point 4 of 5' }).focus()
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{ArrowRight}')
    expect(now![3]!.y).toBeCloseTo(0.6)
    expect(now![3]!.x).toBeCloseTo(0.78)
  })
})
