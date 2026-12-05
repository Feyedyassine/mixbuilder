import { useEffect, useRef, useState, type PointerEvent } from 'react'

// Reordering a list by dragging, with mouse, finger or pen. (The browser's built-in
// drag and drop doesn't exist for touch.) The page scrolls when the pointer nears the
// top or bottom edge, so a track can cross a long set in one go. Escape cancels.

/** Movement before a press counts as a drag, so clicks on a row stay clicks. */
const THRESHOLD_PX = 4
/** Distance from the edge (or the bar at the bottom) where the page starts to scroll. */
const EDGE_PX = 90

export function useDragReorder(
  order: string[],
  /** Move `id` to where `targetId` is now. */
  onMove: (id: string, targetId: string) => void,
) {
  /** The track being dragged and the index it would land on. */
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null)
  const rows = useRef(new Map<string, HTMLElement>())
  const ghostRef = useRef<HTMLDivElement>(null)
  const stop = useRef<(() => void) | null>(null)

  useEffect(() => () => stop.current?.(), [])

  const rowRef = (id: string) => (el: HTMLElement | null) => {
    if (el) rows.current.set(id, el)
    else rows.current.delete(id)
  }

  const start = (id: string, e: PointerEvent) => {
    if (e.button !== 0 || stop.current) return
    const from = order.indexOf(id)
    const { pointerId, clientX: startX, clientY: startY } = e
    const bar = getComputedStyle(document.documentElement).getPropertyValue('--builder-bar')
    const bottom = window.innerHeight - (parseFloat(bar) || 0)
    let x = startX
    let y = startY
    let to = from
    let active = false
    let frame = 0

    // The landing index is how many of the other rows sit above the pointer.
    const locate = () => {
      let above = 0
      for (const other of order) {
        const box = other === id ? undefined : rows.current.get(other)?.getBoundingClientRect()
        if (box && y > box.top + box.height / 2) above += 1
      }
      if (above !== to) {
        to = above
        setDrag({ id, to })
      }
    }
    const tick = () => {
      const overTop = EDGE_PX - y
      const overBottom = y - (bottom - EDGE_PX)
      if (overTop > 0) window.scrollBy(0, -overTop * 0.25)
      else if (overBottom > 0) window.scrollBy(0, overBottom * 0.25)
      locate()
      if (ghostRef.current) ghostRef.current.style.transform = `translate(${x + 14}px, ${y + 10}px)`
      frame = requestAnimationFrame(tick)
    }
    const move = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      x = ev.clientX
      y = ev.clientY
      if (active) return
      if (Math.hypot(x - startX, y - startY) < THRESHOLD_PX) return
      active = true
      document.documentElement.classList.add('dragging-track')
      setDrag({ id, to })
      frame = requestAnimationFrame(tick)
    }
    const finish = () => {
      stop.current = null
      cancelAnimationFrame(frame)
      document.documentElement.classList.remove('dragging-track')
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', drop)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', onKey)
      setDrag(null)
    }
    const drop = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      y = ev.clientY
      if (active) locate()
      finish()
      if (active && to !== from) onMove(id, order[to]!)
    }
    const cancel = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId === pointerId) finish()
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') finish()
    }
    stop.current = finish
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', drop)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', onKey)
  }

  return {
    drag,
    ghostRef,
    rowRef,
    /** The grip: any pointer. */
    handleProps: (id: string) => ({ onPointerDown: (e: PointerEvent) => start(id, e) }),
    /** The rest of the row: mouse only, so a finger there still scrolls the page. */
    rowProps: (id: string) => ({
      onPointerDown: (e: PointerEvent) => {
        if (e.pointerType !== 'mouse') return
        if ((e.target as HTMLElement).closest('button, input, a')) return
        start(id, e)
      },
    }),
  }
}
