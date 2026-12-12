import { Euler, Quaternion, Vector3 } from 'three'
import type { GlobeView } from '../globe'
import {
  Navigation,
  clamp,
  mix,
  smooth,
  type BodyId,
  LIMIT,
} from './navigation'

// Radii and periods are compressed for visibility. The inner and outer
// planets keep their order, and each orbit is drawn from the same transform
// as the body on it. Angles are in radians and periods in animation seconds.
export const planets = {
  mercury: { orbit: 13, radius: 1.15, angle: 2.42, period: 48, tilt: 0 },
  venus: { orbit: 20, radius: 1.66, angle: -0.78, period: 76, tilt: 0.05 },
  earth: { orbit: 28, radius: 1.86, angle: -2.65, period: 102, tilt: 0 },
  mars: { orbit: 36, radius: 1.35, angle: 0.77, period: 145, tilt: -0.44 },
  jupiter: { orbit: 54, radius: 5.45, angle: 2.71, period: 220, tilt: -0.05 },
  saturn: { orbit: 69, radius: 4.38, angle: -0.34, period: 310, tilt: 0.46 },
  uranus: { orbit: 84, radius: 3.0, angle: -1.97, period: 410, tilt: 1.71 },
  neptune: { orbit: 100, radius: 2.92, angle: 1.25, period: 540, tilt: -0.49 },
}
export type Planet = keyof typeof planets
export const planetIds = Object.keys(planets) as Planet[]
export const bodyIds: BodyId[] = ['sun', ...planetIds, 'moon']
export const rings = (id: BodyId) => id === 'saturn' || id === 'uranus'

const logMix = (a: number, b: number, t: number) => a * (b / a) ** clamp(t)
const tau = Math.PI * 2
const circle = (angle: number, radius: number) =>
  new Vector3(Math.cos(angle), 0, -Math.sin(angle)).multiplyScalar(radius)

export interface Disc {
  position: Vector3
  radius: number
  light: Vector3
}

// One world unit spans the shorter side of the display. Work relative to
// Earth until the Sun is in frame, then move the origin towards the Sun.
export function layout(view: GlobeView, nav: Navigation) {
  const { distance: d, approach, time, target } = nav
  const { width: w, height: h } = view
  const short = Math.min(w, h)
  const solar = smooth(1.58, 2.95, d)
  const overview = smooth(2.95, LIMIT, d)
  const orbit = smooth(0, 0.6, d)
  const elevation = mix(0.82, 0.63, solar) + nav.tilt * orbit
  const pitch = mix(elevation, 1.14, approach)
  const rotation = new Quaternion().setFromEuler(
    new Euler(pitch, nav.yaw * orbit, 0),
  )
  // In portrait use the long axis of the display for the wide orbits.
  const portrait = smooth(1, 1.3, h / w)
  const roll = (portrait * solar * Math.PI) / 2
  rotation.premultiply(
    new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), roll),
  )
  const outer = mix(
    Math.min((0.448 * w) / short, (0.39 * h) / short / Math.sin(elevation)),
    Math.min((0.38 * h) / short, (0.435 * w) / short / Math.sin(elevation)),
    portrait,
  )
  const earthOrbit =
    d <= 2.95
      ? logMix(4.8, 0.32, (d - 1.52) / 1.43)
      : logMix(0.32, outer * 0.28, (d - 2.95) / (LIMIT - 2.95))
  const scale = earthOrbit / planets.earth.orbit
  const size = mix(1, 1.22, overview)
  const discs = {} as Record<BodyId, Disc>
  for (const id of planetIds) {
    const spec = planets[id]
    const position = circle(
      spec.angle + (tau * time) / spec.period,
      spec.orbit * scale,
    )
    discs[id] = {
      position,
      radius: spec.radius * scale * size,
      light: position.clone().normalize().negate(),
    }
  }
  discs.sun = {
    position: new Vector3(),
    radius: 6.55 * scale,
    light: new Vector3(0, 0, 1),
  }
  const earth = discs.earth
  const lunar = smooth(0, 0.88, d)
  // Let the child first see the Moon, then reveal the gap of ~30 Earth
  // diameters. Compress the pair to a single point on the planetary overview.
  const separation =
    d < 1.55 ? mix(1.35, 0.76, lunar) : logMix(0.76, 0.026, (d - 1.55) / 0.98)
  const moonOffset = circle(0.64 + (tau * time) / 53, separation)
  const pair =
    d <= 0.85
      ? logMix(0.405, 0.091, d / 0.85)
      : logMix(0.091, 0.76 / 60, (d - 0.85) / 0.7)
  const geographicRadius =
    d === 0
      ? 0.405 * view.zoom
      : d > 1.55
        ? Math.max(0.0045, separation / 60)
        : pair
  earth.radius = mix(geographicRadius, earth.radius, smooth(1.86, 2.89, d))
  discs.moon = {
    position: earth.position.clone().add(moonOffset),
    radius: earth.radius * 0.272,
    light: earth.light.clone(),
  }

  const origin = earth.position
    .clone()
    .addScaledVector(moonOffset, 0.5 * lunar * (1 - smooth(1.55, 1.87, d)))
    .multiplyScalar(1 - smooth(2.36, 2.95, d))
  let magnification = 1
  if (target) {
    const chosen = discs[target]
    const closeRadius = rings(target) ? 0.205 : target === 'sun' ? 0.31 : 0.385
    const factor = closeRadius / chosen.radius
    magnification = factor ** approach
    // Pan in screen space, so the selected body never leaves the viewport.
    origin.lerp(chosen.position, 1 - (1 - approach) / magnification)
  }
  for (const id of bodyIds) {
    const body = discs[id]
    body.position
      .sub(origin)
      .applyQuaternion(rotation)
      .multiplyScalar(magnification)
    body.radius *= magnification
    body.light.applyQuaternion(rotation)
  }
  return {
    discs,
    rotation,
    solarScale: scale * magnification,
    lunarRadius: separation * magnification,
  }
}
