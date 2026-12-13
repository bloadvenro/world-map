import type { Point } from '../atlas'
import {
  bodyIds,
  hasFamily,
  isDwarf,
  type BodyId,
  type Family,
} from './catalog'
export type { BodyId } from './catalog'

export const LIMIT = 4.2
export const KUIPER = 0.665
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export function smooth(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

const camera = () => ({ yaw: 0, tilt: 0, x: 0, y: 0, scale: 1 })
export type Camera = ReturnType<typeof camera>
export const reduced = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches
export const COMPARE_DURATION = 10
export type BodyPair = [BodyId, BodyId]
type Destination = BodyId | 'home' | 'system' | 'back' | 'pair' | 'gap' | 'belt'

// Each level owns its camera. Opening a child never overwrites the parent's
// orientation, magnification or the point under the centre of the screen.
export class Navigation {
  distance = 0
  base = camera()
  local = camera()
  detail = camera()
  family?: Family
  familyProgress = 0
  target?: BodyId
  approach = 0
  free = false
  sunScale = 5
  time = 0
  weather = 0
  paused = reduced()
  comparison?: {
    elapsed: number
    paused: boolean
    ruler?: 'earth' | 'jupiter'
    pair?: BodyPair
  }
  private last = 0
  private resume = performance.now() + 4000
  private holding = false
  private flight?: (now: number) => void

  get outside() {
    return this.distance > 0 || !!this.comparison
  }
  get flying() {
    return !!this.flight
  }
  get pose() {
    return this.target ? this.detail : this.family ? this.local : this.base
  }
  get belt() {
    return this.distance >= LIMIT && this.base.scale < 0.86
  }
  get canGoBack() {
    return !!(this.target || this.family || this.comparison)
  }
  get custom() {
    const c = this.base
    return c.x !== 0 || c.y !== 0 || c.scale !== 1 || this.distance !== LIMIT
  }
  get animating() {
    if (this.comparison)
      return (
        !this.comparison.paused && this.comparison.elapsed < COMPARE_DURATION
      )
    return this.flying || !this.paused
  }
  get narration() {
    const scene = this.comparison
    if (!scene || scene.pair) return ''
    if (scene.ruler === 'jupiter') return 'giants'
    if (scene.elapsed >= 9.4) return 'sun'
    if (scene.elapsed >= 3.4) return 'jupiter'
    return 'earth'
  }
  get freeGesture() {
    return this.free || !!this.family || !!this.target || this.distance >= 2.85
  }
  showSystem(compare?: string | null) {
    this.reset()
    this.distance = LIMIT
    this.base.scale = KUIPER
    this.free = true
    const ids = compare?.split(',')
    if (ids?.length === 2) {
      const a = bodyIds.find((id) => id === ids[0])
      const b = bodyIds.find((id) => id === ids[1])
      if (a && b && a !== b) this.compare([a, b])
    }
  }
  measure(id: 'earth' | 'jupiter' | 'sun') {
    if (this.comparison)
      this.comparison = {
        elapsed: COMPARE_DURATION,
        paused: false,
        ruler: id === 'sun' ? undefined : id,
      }
  }
  reset() {
    this.interrupt()
    this.distance = this.familyProgress = this.approach = 0
    this.target = undefined
    this.family = undefined
    this.comparison = undefined
    this.base = camera()
    this.free = false
    this.last = 0
  }
  rest() {
    this.resume = performance.now() + 4000
  }
  schedule(locked: boolean, refresh: () => void) {
    if (this.comparison) {
      if (this.animating) refresh()
      return
    }
    if (
      this.flying ||
      (!locked && !this.paused && (!this.holding || !!this.target))
    )
      refresh()
  }
  interrupt(holding = false) {
    const flying = this.flying
    this.flight = undefined
    this.holding = holding
    this.rest()
    return flying
  }
  toggle() {
    if (this.comparison) this.comparison.paused = !this.comparison.paused
    else this.paused = !this.paused
    this.resume = 0
    this.last = performance.now()
  }
  compareCurrent() {
    const id = this.target ?? this.family ?? 'mercury'
    let reference: BodyId = 'earth'
    if (this.family && this.family !== id) reference = this.family
    else if (id === 'earth') reference = 'moon'
    else if (id === 'mercury') reference = 'pluto'
    else if (isDwarf(id)) reference = 'mercury'
    this.compare([id, reference])
  }
  compare(pair?: BodyPair) {
    this.interrupt()
    this.comparison = {
      elapsed: pair || reduced() ? COMPARE_DURATION : 0,
      paused: false,
      pair,
    }
    this.last = performance.now()
  }
  private animate(
    duration: number,
    apply: (t: number) => void,
    done = () => {},
  ) {
    const start = performance.now()
    if (reduced() || duration === 0) {
      apply(1)
      done()
      return
    }
    this.flight = (now) => {
      const t = clamp((now - start) / duration)
      apply(t * t * (3 - 2 * t))
      if (t === 1) {
        this.flight = undefined
        this.rest()
        done()
      }
    }
  }
  private leave(done = () => {}) {
    if (this.target) {
      const amount = this.approach
      this.animate(
        790 * amount,
        (t) => (this.approach = amount * (1 - t)),
        () => {
          this.target = undefined
          done()
        },
      )
    } else if (this.family) {
      const amount = this.familyProgress
      this.animate(
        900 * amount,
        (t) => (this.familyProgress = amount * (1 - t)),
        () => {
          this.family = undefined
          done()
        },
      )
    } else done()
  }
  fly(to: Destination) {
    this.interrupt()
    if (this.comparison) {
      this.comparison = undefined
      if (to === 'back') return
    }
    if (to === 'back') {
      this.leave()
      return
    }
    if (to === 'earth' && this.family === 'earth') {
      this.detail = camera()
      this.target = 'earth'
      this.animate(
        1100,
        (t) => (this.approach = t),
        () => this.reset(),
      )
      return
    }
    if (to === 'earth' && !this.family && this.distance < 2.25) to = 'home'
    if (
      to === 'home' ||
      to === 'system' ||
      to === 'pair' ||
      to === 'gap' ||
      to === 'belt'
    ) {
      if (this.family || this.target) {
        this.leave(() => this.fly(to))
        return
      }
      const end =
        to === 'home'
          ? 0
          : to === 'system' || to === 'belt'
            ? LIMIT
            : to === 'pair'
              ? 0.85
              : 1.55
      const initial = this.distance
      const start = { ...this.base }
      const scale = to === 'belt' ? KUIPER : 1
      this.free = false
      const duration = 640 + Math.abs(initial - end) * 610
      this.animate(
        duration,
        (t) => {
          this.distance = mix(initial, end, t)
          this.base.x = start.x * (1 - t)
          this.base.y = start.y * (1 - t)
          this.base.scale = start.scale * (scale / start.scale) ** t
          this.base.yaw = start.yaw * (1 - t)
          this.base.tilt = start.tilt * (1 - t)
        },
        () => {
          this.distance = end
          this.base = { ...camera(), scale }
          this.free = end === LIMIT
        },
      )
      return
    }
    if (!this.family && hasFamily(to)) {
      this.local = camera()
      this.family = to
      this.animate(1150, (t) => (this.familyProgress = t))
    } else {
      this.detail = camera()
      this.target = to
      this.animate(1050, (t) => (this.approach = t))
    }
  }
  zoom(request: number) {
    if (this.comparison) return 1
    this.interrupt(this.holding)
    const factor = Math.max(0.0001, request)
    if (
      this.target ||
      this.family ||
      this.free ||
      this.distance >= LIMIT ||
      (this.distance >= 2.85 && factor > 1)
    ) {
      const c = this.pose
      if (c === this.base) this.free = true
      const min = this.target
        ? 0.5
        : this.family
          ? 0.65
          : this.distance >= LIMIT
            ? KUIPER
            : 0.6
      const next = c.scale * factor
      if (!this.holding && next < min && (this.target || this.family)) {
        this.leave()
        return 1
      }
      const scale = clamp(next, min, c === this.base ? 128 : 12)
      c.x *= scale / c.scale
      c.y *= scale / c.scale
      c.scale = scale
      return 1
    }
    const next = this.distance - Math.log(factor)
    this.distance = clamp(next, 0, LIMIT)
    if (this.distance === LIMIT) this.free = true
    if (next > 0) return 1
    this.base = camera()
    this.free = false
    return Math.exp(-next)
  }
  shift(dx: number, dy: number, short: number) {
    if (this.comparison) return
    this.interrupt(this.holding)
    if (this.distance >= 2.3) this.free = true
    const c = this.pose
    c.x += dx / short
    c.y -= dy / short
  }
  drag(dx: number, dy: number, short: number) {
    if (this.comparison) return
    this.interrupt(this.holding)
    if (this.distance >= 2.3) this.free = true
    const c = this.pose
    c.yaw += (dx * 3) / short
    c.tilt = this.target
      ? clamp(c.tilt + (dy * 3) / short, -1.5, 1.5)
      : clamp(c.tilt - (dy * 2) / short, -0.32, 0.85)
  }
  tick(now: number, locked: boolean) {
    const dt = this.last ? clamp(now - this.last, 0, 100) / 1000 : 0
    this.last = now
    if (this.comparison) {
      if (!this.comparison.paused)
        this.comparison.elapsed = Math.min(
          COMPARE_DURATION,
          this.comparison.elapsed + dt,
        )
      return 0
    }
    this.flight?.(now)
    if (this.paused || locked) return 0
    this.weather += dt
    if (this.holding || this.flight || now < this.resume) return 0
    const elapsed = dt * smooth(this.resume, this.resume + 600, now)
    this.time += elapsed
    return elapsed
  }
}
