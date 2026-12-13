import type names from '../bodies.json'
export type BodyId = keyof typeof names

// Mean radii in km. See the NASA and JPL physical parameters in README.
export const radiiKm: Record<BodyId, number> = {
  sun: 695700,
  mercury: 2439.4,
  venus: 6051.8,
  earth: 6371.0084,
  mars: 3389.5,
  jupiter: 69911,
  saturn: 58232,
  uranus: 25362,
  neptune: 24622,
  pluto: 1188.3,
  haumea: 715,
  makemake: 714,
  moon: 1737.4,
  phobos: 11.08,
  deimos: 6.2,
  io: 1821.49,
  europa: 1560.8,
  ganymede: 2631.2,
  callisto: 2410.3,
  mimas: 198.2,
  enceladus: 252.1,
  tethys: 531.1,
  dione: 561.4,
  rhea: 763.5,
  titan: 2574.76,
  iapetus: 734.3,
  miranda: 235.8,
  ariel: 578.9,
  umbriel: 584.7,
  titania: 788.9,
  oberon: 761.4,
  proteus: 208,
  triton: 1352.6,
  nereid: 170,
  charon: 606,
}

export const planets = {
  mercury: { orbit: 40, angle: 2.42, period: 48, tilt: 0 },
  venus: { orbit: 45, angle: -0.78, period: 76, tilt: 0.05 },
  earth: { orbit: 50, angle: -2.65, period: 102, tilt: 0 },
  mars: { orbit: 55, angle: 0.77, period: 145, tilt: -0.44 },
  jupiter: { orbit: 66, angle: 2.71, period: 220, tilt: -0.05 },
  saturn: { orbit: 80, angle: -0.34, period: 310, tilt: 0.46 },
  uranus: { orbit: 91, angle: -1.97, period: 410, tilt: 1.71 },
  neptune: { orbit: 100, angle: 1.25, period: 540, tilt: -0.49 },
  pluto: { orbit: 118, angle: 2.96, period: 660, tilt: 2.08 },
  haumea: { orbit: 128, angle: 1.89, period: 740, tilt: 0.33 },
  makemake: { orbit: 137, angle: -0.54, period: 810, tilt: 0.35 },
}
export type Planet = keyof typeof planets
export const planetIds = Object.keys(planets) as Planet[]
export const isDwarf = (id: BodyId) =>
  id === 'pluto' || id === 'haumea' || id === 'makemake'

// Compress the range continuously, with Earth = 1 and Jupiter = 4.
// Keep more of the difference between Mercury and the dwarf planets.
const exponent = Math.log(4) / Math.log(radiiKm.jupiter / radiiKm.earth)
export function planetRadius(id: Planet) {
  const r = radiiKm[id]
  const anchor = Math.max(r, radiiKm.mercury)
  return (anchor / radiiKm.earth) ** exponent * (r / anchor) ** 0.8
}

export const rings = (id: BodyId) =>
  id === 'saturn' || id === 'uranus' || id === 'haumea'

// Semi-major axes relative to the family frame. Signed animation periods in
// seconds keep the direction of travel. Eccentricity is compressed for clarity.
function satellite(
  orbit: number,
  angle: number,
  period: number,
  inclination = 0,
  eccentricity = 0,
) {
  return { orbit, angle, period, inclination, eccentricity }
}
export const moons = {
  moon: satellite(0.78, 0.64, 53),
  phobos: satellite(0.54, 2.75, 28, 0.04),
  deimos: satellite(0.93, -0.63, 64, 0.08),
  io: satellite(0.405, 2.73, 34),
  europa: satellite(0.58, 0.51, 48),
  ganymede: satellite(0.76, 1.95, 70),
  callisto: satellite(0.965, -0.82, 96),
  mimas: satellite(0.44, 2.8, 32),
  enceladus: satellite(0.52, 0.25, 42),
  tethys: satellite(0.6, 1.1, 53),
  dione: satellite(0.69, -1.25, 63),
  rhea: satellite(0.78, -2.36, 78),
  titan: satellite(0.88, 0.76, 95),
  iapetus: satellite(0.99, 3.52, 126, 0.29, 0.035),
  miranda: satellite(0.465, 2.52, 38, 0.07),
  ariel: satellite(0.59, 0.28, 51),
  umbriel: satellite(0.71, -2.38, 65),
  titania: satellite(0.84, -0.8, 82),
  oberon: satellite(0.98, 1.48, 105),
  proteus: satellite(0.34, 2.83, 35),
  triton: satellite(0.54, -0.66, -58, -0.32),
  nereid: satellite(0.73, 1.65, 136, 0.16, 0.42),
  charon: satellite(0.68, 0.24, 66),
}
export type Moon = keyof typeof moons
export const families = {
  earth: ['moon'],
  mars: ['phobos', 'deimos'],
  jupiter: ['io', 'europa', 'ganymede', 'callisto'],
  saturn: ['mimas', 'enceladus', 'tethys', 'dione', 'rhea', 'titan', 'iapetus'],
  uranus: ['miranda', 'ariel', 'umbriel', 'titania', 'oberon'],
  neptune: ['proteus', 'triton', 'nereid'],
  pluto: ['charon'],
} satisfies Partial<Record<Planet, Moon[]>>
export type Family = keyof typeof families
export const hasFamily = (id: BodyId): id is Family => id in families
// Each family has its own camera fit, including space for Saturn's rings.
export const parentRadius: Record<Family, number> = {
  earth: 0.125,
  mars: 0.13,
  jupiter: 0.115,
  saturn: 0.076,
  uranus: 0.094,
  neptune: 0.102,
  pluto: 0.128,
}
// Earth–Moon and Pluto–Charon can use their physical diameter ratios.
// Other families share a scale within the view, fitted to the largest moon.
export function moonRatio(parent: Family, child: Moon) {
  const siblings = families[parent]
  if (siblings.length === 1) return radiiKm[child] / radiiKm[parent]
  const largest = Math.max(...siblings.map((id) => radiiKm[id]))
  return (0.038 / parentRadius[parent]) * (radiiKm[child] / largest) ** 0.55
}

export const bodyIds: BodyId[] = [
  'sun',
  ...planetIds,
  ...(Object.keys(moons) as Moon[]),
]
export const tilt = (id: BodyId) =>
  id in planets ? planets[id as Planet].tilt : 0
