import type { Point } from './model/types.js'
import { openHeatingTurns } from './heating-pattern-geometry.js'

/** Wind two arms on alternating offsets of an already inset field. When an
 * arm of the floor narrows to a single pitch, the last turn in that arm
 * doubles back and the spiral continues in the wider leg. The notch opens
 * at the top. An L feeds from the top left, a U from the bottom left. */
export function cornerSpiral(b: { left: number; right: number; top: number; bottom: number },
  notch: { left: number; right: number; bottom: number }, pitch: number, radius: number, diameter: number): Point[] | undefined {
  const leftWidth = notch.left - b.left, rightWidth = b.right - notch.right, base = b.bottom - notch.bottom
  if (![b.left, b.right, b.top, b.bottom, notch.left, notch.right, notch.bottom, pitch, radius, diameter].every(Number.isFinite) ||
    pitch < radius || diameter <= 0 || radius <= 0 || pitch <= diameter || rightWidth < 0 ||
    notch.right - notch.left < 2 * radius || notch.bottom - b.top < 3 * pitch) return

  // Odd numbers of gaps put the two centrelines a pitch apart at the
  // throat. Distribute the remainder instead of leaving a cold seam.
  const throat = (width: number) => Math.floor((width / pitch - 1) / 2)
  const side = throat(leftWidth), across = throat(rightWidth)
  if (side < 2 || side > 100) return
  const dx = leftWidth / (2 * side + 1)
  const arms: Point[][] = [[], []]
  const push = (i: number, x: number, y: number) => arms[i % 2].push({ x, y })
  const left = (i: number) => b.left + i * dx
  const inner = (i: number) => notch.left - i * dx

  if (!rightWidth) {
    // The final turn needs two pitches vertically so that the horizontal
    // counterflow reversal has room for both fillets.
    const last = Math.floor(base / (2 * pitch)) - 1
    if (last <= side || last > 100) return
    const dy = base / (2 * last + 2)
    if (b.right - last * dy - left(last + 2) < 4 * radius) return
    for (let i = 0; i <= last; i++) {
      if (i < 2) push(i, left(i), b.top)
      push(i, left(i), b.bottom - i * dy)
      push(i, b.right - i * dy, b.bottom - i * dy)
      push(i, b.right - i * dy, notch.bottom + i * dy)
      if (i < side) {
        push(i, inner(i), notch.bottom + i * dy)
        push(i, inner(i), b.top + i * pitch)
        push(i, left(i + 2), b.top + i * pitch)
      } else {
        // The last two horizontal lanes terminate at the same abscissa.
        push(i, left(i === last - 1 ? last + 2 : i + 2), notch.bottom + i * dy)
      }
    }
  } else {
    if (across < 1 || across + 2 > side) return
    const rightStep = rightWidth / (2 * across + 1), dy = base / (2 * across + 1)
    if (dy < radius || dy > pitch * 1.5 || rightStep > pitch * 1.5) return
    for (let i = 0; i <= side; i++) {
      if (i < 2) push(i, left(i), b.bottom - i * dy)
      push(i, left(i), b.top + i * pitch)
      push(i, inner(i), b.top + i * pitch)
      const bottom = b.bottom - i * dy
      if (i <= across) {
        const y = notch.bottom + i * dy
        push(i, inner(i), y)
        push(i, notch.right + i * rightStep, y)
        push(i, notch.right + i * rightStep, b.top + i * pitch)
        push(i, b.right - i * rightStep, b.top + i * pitch)
        push(i, b.right - i * rightStep, bottom)
      } else {
        const y = b.bottom - Math.min(i, side - 1) * dy
        if (y - (b.top + i * pitch) < 4 * radius) return
        push(i, inner(i), y)
      }
      if (i < side - 1) push(i, left(i + 2), bottom)
    }
  }
  // The outside arm of the L is the return; for the U it is the supply.
  const first = rightWidth ? 0 : 1
  return openHeatingTurns([...arms[first], ...arms[1 - first].reverse()], radius, diameter)
}
