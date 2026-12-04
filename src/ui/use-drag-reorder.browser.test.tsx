import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { useDragReorder } from '@/ui/use-drag-reorder'

// Needs a real browser: rows have real positions and the page really scrolls.

const ROW = 50

function List({ count }: { count: number }) {
  const [order, setOrder] = useState(() => Array.from({ length: count }, (_, i) => `t${i + 1}`))
  const { drag, rowRef, handleProps, rowProps } = useDragReorder(order, (id, target) =>
    setOrder((prev) => {
      const to = prev.indexOf(target)
      const next = prev.filter((x) => x !== id)
      next.splice(to, 0, id)
      return next
    }),
  )
  return (
    <ol data-testid="list" data-to={drag?.to} style={{ margin: 0, padding: 0, listStyle: 'none' }}>
      {order.map((id) => (
        <li key={id} ref={rowRef(id)} {...rowProps(id)} style={{ height: ROW }}>
          <span data-testid={`grip-${id}`} {...handleProps(id)}>
            ⠿
          </span>
          <button>{id}</button>
        </li>
      ))}
    </ol>
  )
}

const order = () => screen.getAllByRole('button').map((b) => b.textContent)
const middle = (el: Element) => {
  const r = el.getBoundingClientRect()
  return { x: r.left + 8, y: r.top + r.height / 2 }
}
const row = (id: string) => screen.getByTestId(`grip-${id}`).parentElement!
const fire = (
  target: EventTarget,
  type: string,
  at: { x: number; y: number },
  pointerType: 'mouse' | 'touch' = 'mouse',
) =>
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType,
      button: 0,
      clientX: at.x,
      clientY: at.y,
    }),
  )

afterEach(() => {
  cleanup()
  window.scrollTo(0, 0)
})

describe('useDragReorder (browser)', () => {
  it('drags a track down and up by its grip, with a finger', async () => {
    render(<List count={5} />)
    const grip = screen.getByTestId('grip-t1')
    fire(grip, 'pointerdown', middle(grip), 'touch')
    fire(window, 'pointermove', middle(row('t3')), 'touch')
    const below = { ...middle(row('t3')), y: middle(row('t3')).y + 10 }
    fire(window, 'pointerup', below, 'touch')
    await waitFor(() => expect(order()).toEqual(['t2', 't3', 't1', 't4', 't5']))

    const grip5 = screen.getByTestId('grip-t5')
    fire(grip5, 'pointerdown', middle(grip5), 'touch')
    fire(window, 'pointermove', middle(row('t4')), 'touch')
    fire(window, 'pointerup', { x: 8, y: 2 }, 'touch')
    await waitFor(() => expect(order()).toEqual(['t5', 't2', 't3', 't1', 't4']))
  })

  it('lets a finger on the row scroll, but a mouse drag it', async () => {
    render(<List count={4} />)
    const start = { x: 200, y: middle(row('t1')).y }
    fire(row('t1'), 'pointerdown', start, 'touch')
    fire(window, 'pointermove', { x: 200, y: start.y + 120 }, 'touch')
    expect(screen.getByTestId('list').dataset.to).toBeUndefined()
    fire(window, 'pointerup', { x: 200, y: start.y + 120 }, 'touch')
    expect(order()).toEqual(['t1', 't2', 't3', 't4'])

    fire(row('t1'), 'pointerdown', start)
    fire(window, 'pointermove', { x: 200, y: start.y + 120 })
    fire(window, 'pointerup', { x: 200, y: start.y + ROW + 5 })
    await waitFor(() => expect(order()).toEqual(['t2', 't1', 't3', 't4']))
  })

  it('treats a press without movement, or on a button, as a click', () => {
    render(<List count={3} />)
    const grip = screen.getByTestId('grip-t1')
    fire(grip, 'pointerdown', middle(grip))
    fire(window, 'pointerup', { x: 8, y: 140 })
    const button = screen.getByRole('button', { name: 't2' })
    fire(button, 'pointerdown', middle(button))
    fire(window, 'pointermove', { x: 8, y: 2 })
    fire(window, 'pointerup', { x: 8, y: 2 })
    expect(order()).toEqual(['t1', 't2', 't3'])
  })

  it('cancels on Escape', async () => {
    render(<List count={3} />)
    const grip = screen.getByTestId('grip-t1')
    fire(grip, 'pointerdown', middle(grip))
    fire(window, 'pointermove', { x: 8, y: 140 })
    await waitFor(() => expect(screen.getByTestId('list').dataset.to).toBe('2'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    fire(window, 'pointerup', { x: 8, y: 140 })
    await waitFor(() => expect(screen.getByTestId('list').dataset.to).toBeUndefined())
    expect(order()).toEqual(['t1', 't2', 't3'])
    expect(document.documentElement.classList.contains('dragging-track')).toBe(false)
  })

  it('scrolls the page at the edge, so a track can cross a long set', async () => {
    render(<List count={80} />)
    const grip = screen.getByTestId('grip-t1')
    fire(grip, 'pointerdown', middle(grip), 'touch')
    const edge = { x: 8, y: window.innerHeight - 5 }
    fire(window, 'pointermove', edge, 'touch')
    await waitFor(() => expect(window.scrollY).toBeGreaterThan(400), { timeout: 5000 })
    fire(window, 'pointerup', edge, 'touch')
    await waitFor(() => expect(order().indexOf('t1')).toBeGreaterThan(10))
  })
})
