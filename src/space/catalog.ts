import type names from '../bodies.json'
export type BodyId = keyof typeof names

// The atlas has a deliberately compressed scale. The comparison uses km instead.
export const radiiKm = { earth: 6371.0084, jupiter: 69911, sun: 695700 }
export const planets = {
  mercury: { orbit: 40, radius: 0.56, angle: 2.42, period: 48, tilt: 0 },
  venus: { orbit: 45, radius: 0.95, angle: -0.78, period: 76, tilt: 0.05 },
  earth: { orbit: 50, radius: 1, angle: -2.65, period: 102, tilt: 0 },
  mars: { orbit: 55, radius: 0.71, angle: 0.77, period: 145, tilt: -0.44 },
  jupiter: { orbit: 66, radius: 4, angle: 2.71, period: 220, tilt: -0.05 },
  saturn: { orbit: 80, radius: 3.55, angle: -0.34, period: 310, tilt: 0.46 },
  uranus: { orbit: 91, radius: 2.25, angle: -1.97, period: 410, tilt: 1.71 },
  neptune: { orbit: 100, radius: 2.18, angle: 1.25, period: 540, tilt: -0.49 },
  pluto: { orbit: 118, radius: 0.92, angle: 2.96, period: 660, tilt: 2.08 },
  haumea: { orbit: 128, radius: 0.85, angle: 1.89, period: 740, tilt: 0.33 },
  makemake: { orbit: 137, radius: 0.78, angle: -0.54, period: 810, tilt: 0.35 },
}
export type Planet = keyof typeof planets
export const planetIds = Object.keys(planets) as Planet[]
export const rings = (id: BodyId) =>
  id === 'saturn' || id === 'uranus' || id === 'haumea'

// Semi-major axes relative to the family frame. Signed animation periods in
// seconds keep the direction of travel. Eccentricity is compressed for clarity.
function satellite(
  orbit: number,
  radius: number,
  angle: number,
  period: number,
  inclination = 0,
  eccentricity = 0,
) {
  return { orbit, radius, angle, period, inclination, eccentricity }
}
export const moons = {
  moon: satellite(0.78, 0.034, 0.64, 53),
  phobos: satellite(0.54, 0.038, 2.75, 28, 0.04),
  deimos: satellite(0.93, 0.029, -0.63, 64, 0.08),
  io: satellite(0.405, 0.028, 2.73, 34),
  europa: satellite(0.58, 0.025, 0.51, 48),
  ganymede: satellite(0.76, 0.038, 1.95, 70),
  callisto: satellite(0.965, 0.035, -0.82, 96),
  mimas: satellite(0.44, 0.014, 2.8, 32),
  enceladus: satellite(0.52, 0.018, 0.25, 42),
  tethys: satellite(0.6, 0.021, 1.1, 53),
  dione: satellite(0.69, 0.023, -1.25, 63),
  rhea: satellite(0.78, 0.026, -2.36, 78),
  titan: satellite(0.88, 0.041, 0.76, 95),
  iapetus: satellite(0.99, 0.023, 3.52, 126, 0.29, 0.035),
  miranda: satellite(0.465, 0.019, 2.52, 38, 0.07),
  ariel: satellite(0.59, 0.025, 0.28, 51),
  umbriel: satellite(0.71, 0.024, -2.38, 65),
  titania: satellite(0.84, 0.032, -0.8, 82),
  oberon: satellite(0.98, 0.031, 1.48, 105),
  proteus: satellite(0.34, 0.022, 2.83, 35),
  triton: satellite(0.54, 0.046, -0.66, -58, -0.32),
  nereid: satellite(0.73, 0.019, 1.65, 136, 0.16, 0.42),
  charon: satellite(0.68, 0.071, 0.24, 66),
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
export const parentRadius: Record<Family, number> = {
  earth: 0.125,
  mars: 0.13,
  jupiter: 0.115,
  saturn: 0.076,
  uranus: 0.094,
  neptune: 0.102,
  pluto: 0.128,
}
export const bodyIds: BodyId[] = [
  'sun',
  ...planetIds,
  ...(Object.keys(moons) as Moon[]),
]
export const tilt = (id: BodyId) =>
  id in planets ? planets[id as Planet].tilt : 0
