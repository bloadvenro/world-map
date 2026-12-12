import type { Point } from '../atlas'
import type names from '../bodies.json'

export type BodyId = keyof typeof names
export const LIMIT = 4.2
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export function smooth(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

// The main path runs from the flag globe to Neptune. A visit to a body
// branches off it, preserving the exact overview and angle for the way back.
export class Navigation {
  distance = 0
  approach = 0
  target?: Exclude<BodyId, 'earth'>
  yaw = 0
  tilt = 0
  rotation: Point = [0, 0]
  time = 0
  paused = matchMedia('(prefers-reduced-motion: reduce)').matches
  private last = 0
  private resume = performance.now() + 4000
  private holding = false
  private flight?: (now: number) => boolean
  private waking = 0

  get outside() {
    return this.distance > 0 || !!this.target
  }
  get flying() {
    return !!this.flight
  }

  reset() {
    this.flight = undefined
    this.distance = this.approach = this.yaw = this.tilt = 0
    this.target = undefined
    this.holding = false
    this.last = 0
    this.rest()
  }

  rest() {
    this.resume = performance.now() + 4000
  }

  // While stationary, let the browser sleep instead of rendering identical frames.
  schedule(locked: boolean, refresh: () => void) {
    clearTimeout(this.waking)
    if (this.flying) refresh()
    else if (!locked && !this.paused && !this.holding) {
      const delay = this.resume - performance.now()
      if (delay > 0) this.waking = window.setTimeout(refresh, delay)
      else refresh()
    }
  }

  interrupt(holding = false) {
    clearTimeout(this.waking)
    const flying = this.flying
    this.flight = undefined
    this.holding = holding
    this.rest()
    return flying
  }

  toggle() {
    this.paused = !this.paused
    this.resume = 0
    this.last = performance.now()
  }

  fly(to: BodyId | 'system' | 'back' | 'pair' | 'gap') {
    this.interrupt()
    const start = performance.now()
    const origin = this.distance
    const initial = this.approach
    const returning =
      to === 'earth' ||
      to === 'system' ||
      to === 'back' ||
      to === 'pair' ||
      to === 'gap'
    const end =
      to === 'earth'
        ? 0
        : to === 'system'
          ? LIMIT
          : to === 'pair'
            ? 0.85
            : to === 'gap'
              ? 1.55
              : origin
    if (!returning) {
      this.target = to
      this.rotation = [0, 0]
    }
    const leg = returning ? initial : 1 - initial
    const path = Math.abs(end - origin) / LIMIT
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 0
      : leg * 1150 + (path ? 640 + path * 2800 : 0)
    this.flight = (now) => {
      const t = duration ? clamp((now - start) / duration) : 1
      const split = duration ? (leg * 1150) / duration : 1
      if (leg)
        this.approach = mix(initial, returning ? 0 : 1, smooth(0, split, t))
      if (returning && (t >= split || t === 1)) {
        this.target = undefined
        this.approach = 0
        this.distance =
          path && duration ? mix(origin, end, smooth(split, 1, t)) : end
      }
      if (t === 1) {
        this.distance = end
        if (!this.distance) this.yaw = this.tilt = 0
        this.rest()
        return true
      }
      return false
    }
    if (!duration) {
      this.flight(start)
      this.flight = undefined
    }
  }

  // Consume pinch distance in log space. Return any remaining geographic zoom.
  zoom(request: number) {
    this.interrupt(this.holding)
    const delta = Math.log(Math.max(0.0001, request))
    if (this.target) {
      this.approach = clamp(this.approach + delta / 2.25)
      if (!this.approach) this.target = undefined
      return 1
    }
    const next = this.distance - delta
    this.distance = clamp(next, 0, LIMIT)
    if (next > 0) return 1
    this.yaw = this.tilt = 0
    return Math.exp(-next)
  }

  drag(dx: number, dy: number, short: number) {
    this.interrupt(this.holding)
    if (this.target) {
      this.rotation[0] += (dx * 3.4) / short
      this.rotation[1] = clamp(this.rotation[1] + (dy * 3.4) / short, -1.5, 1.5)
    } else {
      this.yaw += (dx * 3) / short
      this.tilt = clamp(this.tilt - (dy * 2) / short, -0.32, 0.85)
    }
  }

  tick(now: number, locked: boolean) {
    const dt = this.last ? clamp(now - this.last, 0, 100) / 1000 : 0
    this.last = now
    if (this.flight?.(now)) this.flight = undefined
    if (
      this.paused ||
      locked ||
      this.holding ||
      this.flight ||
      now < this.resume
    )
      return 0
    const elapsed = dt * smooth(this.resume, this.resume + 600, now)
    this.time += elapsed
    return elapsed
  }
}
