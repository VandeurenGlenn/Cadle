import type { Point } from './model/types.js'
import { openHeatingTurns } from './heating-pattern-geometry.js'

type Box = { left: number; right: number; top: number; bottom: number }

/** Wind alternating offsets of a C-shaped half-room. The last two offsets
 * meet in the uninterrupted spine beside the obstacle. Each wing closes
 * independently when there is no more space for a return bend. */
function half(box: Box, obstacle: Box, pitch: number, radius: number, diameter: number): Point[] | undefined {
  const width = obstacle.left - box.left, top = obstacle.top - box.top, bottom = box.bottom - obstacle.bottom
  const turns = (span: number) => Math.round((span / pitch + 1) / 2)
  const spine = Math.max(turns(width), turns(top) + 1), upper = Math.min(spine - 1, turns(top)), lower = Math.min(spine, turns(bottom))
  if (Math.min(spine, upper, lower) < 2 || spine > 100 || upper >= spine || lower > spine) return
  // The last pair needs a diameter of turning space even for a pitch < 2R.
  const step = (span: number, count: number) => Math.min(span / (2 * count - 1), (span - 2 * radius) / (2 * count - 2))
  const dx = step(width, spine), up = step(top, upper), down = step(bottom, lower)
  if (Math.min(dx, up, down) < radius || box.right - obstacle.left < 2 * radius) return
  const arms: Point[][] = [[], []]
  for (let i = 0; i < spine; i++) {
    const append = (x: number, y: number) => arms[i % 2].push({ x, y })
    const left = box.left + i * dx, inner = obstacle.left - i * dx, right = box.right - i * dx
    const y = box.top + Math.max(0, i - 2) * up
    if (i <= upper) {
      append(right, y)
      append(right, obstacle.top - i * up)
      append(inner, obstacle.top - i * up)
    } else append(inner, y)
    if (i < lower) {
      append(inner, obstacle.bottom + i * down)
      append(right, obstacle.bottom + i * down)
      append(right, box.bottom - i * down)
    }
    append(i < lower ? left : inner, box.bottom - i * down)
    if (i >= lower) append(left, box.bottom - i * down)
    append(left, box.top + Math.min(i, spine - 2) * up)
  }
  return openHeatingTurns([...arms[0], ...arms[1].reverse()], radius, diameter)
}

export function* splitObstacleSpirals(box: Box, obstacle: Box, pitch: number, radius: number, diameter: number): Generator<[Point[], Point[]]> {
  const seam = (obstacle.left + obstacle.right) / 2
  const mirror = (b: Box) => ({ ...b, left: -b.right, right: -b.left })
  for (const margin of [pitch / 2, radius, pitch / 3, pitch / 4, pitch * .75]) {
    const expanded = { left: obstacle.left - margin, right: obstacle.right + margin, top: obstacle.top - margin, bottom: obstacle.bottom + margin }
    const a = half({ ...box, right: seam - pitch / 2 }, expanded, pitch, radius, diameter)
    const b = half({ ...mirror(box), right: -seam - pitch / 2 }, mirror(expanded), pitch, radius, diameter)
    if (a && b) yield [a, b.map(p => ({ ...p, x: -p.x }))]
  }
}
