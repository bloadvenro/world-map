import { Euler, Quaternion, Vector3 } from 'three'
import type { GlobeView } from '../globe'
import {
  Navigation,
  clamp,
  mix,
  smooth,
  LIMIT,
  COMPARE_DURATION,
  type BodyPair,
  type Camera,
} from './navigation'
import {
  families,
  isDwarf,
  moonRatio,
  moons,
  parentRadius,
  planetIds,
  planetRadius,
  planets,
  radiiKm,
  rings,
  type BodyId,
  type Family,
} from './catalog'

const logMix = (a: number, b: number, t: number) => a * (b / a) ** clamp(t)
const tau = 2 * Math.PI
const circle = (angle: number, radius: number) =>
  new Vector3(Math.cos(angle), 0, -Math.sin(angle)).multiplyScalar(radius)
const zAxis = new Vector3(0, 0, 1)
export interface Disc {
  position: Vector3
  radius: number
  light: Vector3
  opacity?: number
}
export interface Orbit {
  id: BodyId
  center: Vector3
  rotation: Quaternion
  a: number
  b: number
  opacity: number
}
export interface Frame {
  discs: Map<BodyId, Disc>
  orbits: Orbit[]
  belts: {
    rotation: Quaternion
    scale: number
    opacity: number
    kuiper: number
  } | null
}
const empty = (): Frame => ({ discs: new Map(), orbits: [], belts: null })
const offset = (cam: Camera) => new Vector3(cam.x, cam.y, 0)
const portrait = (w: number, h: number) => smooth(1, 1.3, h / w)
function fit(w: number, h: number, pitch: number) {
  const s = Math.min(w, h)
  return mix(
    Math.min((0.448 * w) / s, (0.39 * h) / s / Math.sin(pitch)),
    Math.min((0.38 * h) / s, (0.435 * w) / s / Math.sin(pitch)),
    portrait(w, h),
  )
}
function orient(pitch: number, yaw: number, roll: number) {
  return new Quaternion()
    .setFromEuler(new Euler(pitch, yaw, 0))
    .premultiply(new Quaternion().setFromAxisAngle(zAxis, roll))
}
function path(
  frame: Frame,
  id: BodyId,
  center: Vector3,
  rotation: Quaternion,
  a: number,
  opacity: number,
  b = a,
) {
  if (opacity > 0.001)
    frame.orbits.push({ id, center: center.clone(), rotation, a, b, opacity })
}

// Move from the geographical globe through the Earth–Moon distance marker.
// The free camera is applied to the entire projection, including orbit lines.
function system(view: GlobeView, nav: Navigation) {
  const frame = empty()
  const { width: w, height: h } = view
  const { base: c, distance: d, time } = nav
  const solar = smooth(1.58, 2.95, d)
  const pitch = mix(0.82, 0.63, solar) + c.tilt * smooth(0, 0.6, d)
  const rotation = orient(
    pitch,
    c.yaw * smooth(0, 0.6, d),
    (portrait(w, h) * solar * Math.PI) / 2,
  )
  const outer = fit(w, h, pitch)
  const earthOrbit =
    d <= 2.95
      ? logMix(4.8, 0.355, (d - 1.52) / 1.43)
      : logMix(0.355, outer * 0.5, (d - 2.95) / (LIMIT - 2.95))
  const k = earthOrbit / planets.earth.orbit
  const lunar = smooth(0, 0.88, d)
  const separation =
    d < 1.55 ? mix(1.35, 0.76, lunar) : logMix(0.76, 0.026, (d - 1.55) / 0.98)
  const moonOffset = circle(0.64 + (tau * time) / 53, separation)
  const pair =
    d <= 0.85
      ? logMix(0.405, 0.091, d / 0.85)
      : logMix(0.091, 0.76 / 60, (d - 0.85) / 0.7)
  const geographic =
    d === 0
      ? 0.405 * view.zoom
      : d > 1.55
        ? Math.max(0.0045, separation / 60)
        : pair
  const earthR = mix(geographic, k, smooth(1.86, 2.89, d))
  // Keep the terrestrial planets legible at the widest zoom. Apply the same
  // scale to all smaller bodies, including the Moon and the Kuiper belt.
  const smallRadius = earthR * Math.max(c.scale, smooth(3, LIMIT, d))
  const earth = circle(
    planets.earth.angle + (tau * time) / planets.earth.period,
    earthOrbit,
  )
  const origin = earth
    .clone()
    .addScaledVector(moonOffset, 0.5 * lunar * (1 - smooth(1.55, 1.87, d)))
    .multiplyScalar(1 - smooth(2.36, 2.95, d))
  const project = (pos: Vector3) =>
    pos
      .clone()
      .sub(origin)
      .applyQuaternion(rotation)
      .multiplyScalar(c.scale)
      .add(offset(c))
  const sun = project(new Vector3())
  const light = earth.clone().normalize().negate().applyQuaternion(rotation)
  frame.discs.set('earth', {
    position: project(earth),
    radius: smallRadius,
    light,
  })
  if (d >= 0.08 && d < 2.46) {
    frame.discs.set('moon', {
      position: project(earth.clone().add(moonOffset)),
      radius: smallRadius * moonRatio('earth', 'moon'),
      light,
    })
    path(
      frame,
      'moon',
      project(earth),
      rotation,
      separation * c.scale,
      0.52 * smooth(0.34, 0.7, d) * (1 - smooth(1.65, 2.35, d)),
    )
  }
  if (d < 1.6) return frame
  const scale = k * c.scale
  const kuiper = d >= LIMIT ? 1 - smooth(0.67, 0.92, c.scale) : 0
  frame.discs.set('sun', {
    position: sun,
    radius: scale * planetRadius('jupiter') * nav.sunScale,
    light: new Vector3(0, 0, 1),
  })
  for (const id of planetIds) {
    const spec = planets[id]
    const distant = isDwarf(id)
    if (distant && kuiper < 0.01) continue
    if (id !== 'earth') {
      const pos = circle(
        spec.angle + (tau * time) / spec.period,
        spec.orbit * k,
      )
      const r = planetRadius(id)
      frame.discs.set(id, {
        position: project(pos),
        radius: r * (r <= 1 ? smallRadius : earthR * c.scale),
        opacity: distant ? kuiper : 1,
        light: pos.normalize().negate().applyQuaternion(rotation),
      })
    }
    path(
      frame,
      id,
      sun,
      rotation,
      spec.orbit * scale,
      smooth(1.64, 2.18, d) *
        (distant ? kuiper * 0.21 : id === 'earth' ? 0.55 : 0.3),
    )
  }
  frame.belts = { scale, rotation, opacity: smooth(2.6, 3.2, d), kuiper }
  return frame
}

// Magnify around the selected object, landing at the new centre without
// moving it offscreen. Parent coordinates are recomputed on the return flight.
function focus(
  frame: Frame,
  id: BodyId,
  destination: Vector3,
  radius: number,
  t: number,
  fadeEnd = 0.86,
) {
  const chosen = frame.discs.get(id)
  if (!chosen) return
  const from = chosen.position.clone()
  const to = from.clone().lerp(destination, t)
  const scale = logMix(1, radius / chosen.radius, t)
  const fade = 1 - smooth(0.18, fadeEnd, t)
  const transform = (v: Vector3) => v.sub(from).multiplyScalar(scale).add(to)
  for (const [other, disc] of frame.discs) {
    if (other !== id && fade <= 0) {
      frame.discs.delete(other)
      continue
    }
    transform(disc.position)
    // Fade the old view without changing the order of apparent sizes.
    disc.radius *= scale
    if (other !== id) disc.opacity = (disc.opacity ?? 1) * fade
    else disc.opacity = mix(disc.opacity ?? 1, 1, t)
  }
  for (const orbit of frame.orbits) {
    transform(orbit.center)
    orbit.a *= scale
    orbit.b *= scale
    orbit.opacity *= fade
  }
  if (frame.belts) {
    frame.belts.scale *= scale
    frame.belts.opacity *= fade
    frame.belts.kuiper *= fade
  }
}

function localSystem(
  frame: Frame,
  view: GlobeView,
  nav: Navigation,
  id: Family,
) {
  const { width: w, height: h } = view
  const { familyProgress: t, local: c, time } = nav
  const pitch = clamp(0.79 + c.tilt, 0.42, 1.49)
  const roll = (portrait(w, h) * Math.PI) / 2
  const size =
    fit(w, h, pitch) *
    (id === 'saturn' || id === 'neptune' ? 0.84 : 0.92) *
    c.scale
  const center = offset(c)
  const parent = frame.discs.get(id)!
  const phase = moons.charon.angle + (tau * time) / moons.charon.period
  const rotation = orient(pitch, c.yaw, roll)
  // Pluto and Charon circle their common centre.
  const bary = id === 'pluto' ? 0.106 * size : 0
  const destination = center
    .clone()
    .add(circle(phase, -bary).applyQuaternion(rotation))
  const crossover = 0.46
  focus(frame, id, destination, parentRadius[id] * size, t, crossover)
  if (t <= crossover) return
  const show = smooth(crossover, 1, t)
  const origin = id === 'pluto' ? center : parent.position
  if (bary) path(frame, id, center, rotation, bary, show * 0.32)
  for (const child of families[id]) {
    const spec = moons[child]
    const a = spec.orbit * size * show
    const e = spec.eccentricity
    const b = a * Math.sqrt(1 - e * e)
    const plane = orient(pitch + spec.inclination, c.yaw, roll)
    const mean = spec.angle + (tau * time) / spec.period
    let angle = mean
    for (let i = 0; i < 5 && e; i++)
      angle -= (angle - e * Math.sin(angle) - mean) / (1 - e * Math.cos(angle))
    const pivot = new Vector3(-a * e, 0, 0).applyQuaternion(plane).add(origin)
    const position = new Vector3(a * Math.cos(angle), 0, -b * Math.sin(angle))
      .applyQuaternion(plane)
      .add(pivot)
    frame.discs.set(child, {
      position,
      radius: parent.radius * moonRatio(id, child),
      opacity: show,
      light: parent.light,
    })
    path(frame, child, pivot, plane, a, 0.4 * show, b)
  }
}

// Reserve room for the two pickers below their discs and the common caption.
// Use CSS pixels here so that the controls and WebGL share the same centres.
export function pairSlots({ width, height }: GlobeView) {
  const vertical = height > 1.45 * width && height >= 560
  const top = height <= 515 ? 68 : 84
  const bottom = height <= 515 ? 90 : 130
  const cell = (height - top - bottom) / (vertical ? 2 : 1)
  const diameter = Math.max(
    20,
    Math.min(width * (vertical ? 0.76 : 0.41), (cell - 84) * 0.91),
  )
  const dx = vertical
    ? 0
    : Math.min(width * 0.25, Math.max(126, diameter * 0.71))
  const y = top + (cell - 80) / 2
  return {
    radius: diameter / 2,
    centers: [
      { x: width / 2 - dx, y },
      { x: width / 2 + dx, y: vertical ? y + cell : y },
    ],
  }
}

function paired(view: GlobeView, pair: BodyPair) {
  const frame = empty()
  const { width, height } = view
  const short = Math.min(width, height)
  const { centers, radius } = pairSlots(view)
  const scale = radius / short / Math.max(radiiKm[pair[0]], radiiKm[pair[1]])
  pair.forEach((id, i) => {
    const { x, y } = centers[i]
    frame.discs.set(id, {
      position: new Vector3(
        (x - width / 2) / short,
        (height / 2 - y) / short,
        0,
      ),
      radius: radiiKm[id] * scale,
      light: new Vector3(-0.4, 0.25, 0.88).normalize(),
    })
  })
  return frame
}

// A single km-to-screen conversion throughout the pull-back. Only the gaps
// between the bodies are illustrative. Keep labels clear in either orientation.
function comparison(view: GlobeView, elapsed: number) {
  const frame = empty()
  const { width: w, height: h } = view
  const short = Math.min(w, h)
  // Reserve the title and bottom controls before fitting a vertical row.
  // A near-square tablet may have more usable width than height.
  const vertical = h - 230 > w * 0.92
  const length = (vertical ? h - 230 : w) / short
  const giant = smooth(1.65, 4.75, elapsed)
  const star = smooth(6.15, COMPARE_DURATION, elapsed)
  const max = Math.min(0.342, ((h - 192) / short) * 0.48, length * 0.29)
  const radius = Math.max(0.16, max)
  const earthR = logMix(
    logMix(radius, (radius * radiiKm.earth) / radiiKm.jupiter, giant),
    (radius * radiiKm.earth) / radiiKm.sun,
    star,
  )
  const jupiterR = (earthR * radiiKm.jupiter) / radiiKm.earth
  const sunR = (earthR * radiiKm.sun) / radiiKm.earth
  // Move the leading limb, not the centre of a still enormous sphere.
  // This keeps each pair separated even halfway through a camera move.
  const gap = Math.min(0.17, length * 0.114)
  const edge = -(vertical ? h : w) / short / 2 - 0.03
  const middle = -Math.min(0.198, length * 0.152)
  const jRight = mix(edge, radius - 0.125, giant)
  const sunRight = mix(edge, middle + radius, star)
  const sunPos = sunRight - sunR
  const j = mix(jRight - jupiterR, middle + radius + jupiterR + gap, star)
  const e = mix(0, j + jupiterR + earthR + gap, giant)
  function place(id: 'earth' | 'jupiter' | 'sun', u: number, r: number) {
    const position = vertical
      ? new Vector3(0, 35 / short - u, 0)
      : new Vector3(u, 0.041, 0)
    frame.discs.set(id, {
      position,
      radius: r,
      light: new Vector3(-0.55, 0.25, 0.79).normalize(),
    })
  }
  place('earth', e, earthR)
  if (giant > 0) place('jupiter', j, jupiterR)
  if (star > 0) place('sun', sunPos, sunR)
  return frame
}

// When a user grabs the camera during the guided departure, re-express
// the same Sun position and scale in the free overview's coordinates.
export function releaseCamera(view: GlobeView, nav: Navigation) {
  if (
    !nav.free ||
    nav.flying ||
    nav.distance >= LIMIT ||
    nav.distance < 2.3 ||
    nav.canGoBack
  )
    return
  const old = system(view, nav)
  const sun = old.discs.get('sun')!
  nav.base.tilt += 0.19 * (1 - smooth(1.58, 2.95, nav.distance))
  nav.base.scale =
    (old.belts!.scale * 100) /
    fit(view.width, view.height, 0.63 + nav.base.tilt)
  nav.base.x = sun.position.x
  nav.base.y = sun.position.y
  nav.distance = LIMIT
}
export function layout(view: GlobeView, nav: Navigation) {
  if (nav.comparison?.pair) return paired(view, nav.comparison.pair)
  if (nav.comparison) return comparison(view, nav.comparison.elapsed)
  const frame = system(view, nav)
  if (nav.family) localSystem(frame, view, nav, nav.family)
  if (nav.target) {
    const r = rings(nav.target)
      ? 0.2
      : nav.target === 'sun'
        ? 0.309
        : nav.target === 'earth'
          ? 0.405
          : 0.37
    focus(
      frame,
      nav.target,
      offset(nav.detail),
      r * nav.detail.scale,
      nav.approach,
    )
  }
  return frame
}
