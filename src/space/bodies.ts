import {
  AdditiveBlending,
  CanvasTexture,
  DoubleSide,
  Group,
  Mesh,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  Texture,
  TextureLoader,
  Vector2,
  Vector3,
  Vector4,
} from 'three'
import { GlobeTexture, type GlobeView, type Paint } from '../globe'
import type { Disc } from './layout'
import { bodyIds, rings, tilt } from './catalog'
import { illustrated, shape, surfaces } from './surfaces'
import { smooth, type BodyId, type Navigation } from './navigation'
import {
  vertex,
  earthFragment,
  planetFragment,
  sunFragment,
  haloFragment,
  ringFragment,
} from './shaders'

const atmosphere: Partial<Record<BodyId, number[]>> = {
  titan: [1, 0.63, 0.29],
  sun: [1, 0.43, 0.095],
  earth: [0.19, 0.53, 1],
  mars: [0.78, 0.34, 0.2],
  venus: [1, 0.81, 0.46],
  jupiter: [0.72, 0.53, 0.4],
  saturn: [0.92, 0.77, 0.53],
  uranus: [0.35, 0.89, 1],
  neptune: [0.24, 0.51, 1],
}
const low = new SphereGeometry(1, 32, 20)
const high = new SphereGeometry(1, 192, 128)
const plane = new PlaneGeometry(2, 2)
const thinRing = new RingGeometry(1.84, 1.91, 160)
const ring = new RingGeometry(1.2, 2.32, 256)
const toEquator = new Quaternion().setFromAxisAngle(
  new Vector3(1, 0, 0),
  -Math.PI / 2,
)

export function loadMap(id: string, refresh: () => void) {
  const texture = new TextureLoader().load(
    './space/' + id + (id === 'rings' ? '.png' : '.jpg'),
    refresh,
  )
  if (id !== 'rings') texture.wrapS = RepeatWrapping
  return texture
}

export class EarthMap {
  readonly source: GlobeTexture
  private last?: ReturnType<GlobeTexture['texture']>
  readonly bounds = new Vector4()
  readonly center = new Vector2()
  private texture?: CanvasTexture

  constructor(refresh: () => void) {
    this.source = new GlobeTexture(refresh)
  }

  update(view: GlobeView, paint: Paint) {
    const raster = this.source.texture(view, paint)
    this.center.set(...view.center).multiplyScalar(Math.PI / 180)
    if (this.last !== raster) {
      const [w, n, e, s] = raster.bounds
      this.bounds.set((e + w) / 2, (s + n) / 2, e - w, s - n)
      this.texture?.dispose()
      this.texture = new CanvasTexture(raster.canvas)
      this.texture.anisotropy = 4
      this.last = raster
    }
    return this.texture
  }
}

export class Body {
  readonly group = new Group()
  private globe: Mesh<SphereGeometry, ShaderMaterial>
  private halo?: Mesh<PlaneGeometry, ShaderMaterial>
  private band?: Mesh<RingGeometry, ShaderMaterial>
  private preview?: Texture
  private detail?: Texture
  private readonly sun = new Vector3()
  private readonly axis = new Vector3()
  private model?: SphereGeometry
  private readonly clock = { value: 0 }
  private readonly visibility = { value: 1 }

  constructor(
    readonly id: BodyId,
    bands: Texture,
    private refresh: () => void,
    private reliefMap: () => Texture,
  ) {
    const [mineral, deposit, terrain] = illustrated(id)
      ? surfaces[id]
      : [0, 0, -1]
    const pigment = (hex: number) =>
      new Vector3(hex >> 16, (hex >> 8) & 255, hex & 255).divideScalar(255)
    const air = new Vector3(...(atmosphere[id] ?? [0, 0, 0]))
    this.globe = new Mesh(
      low,
      new ShaderMaterial({
        vertexShader: vertex,
        fragmentShader:
          id === 'earth'
            ? earthFragment
            : id === 'sun'
              ? sunFragment
              : planetFragment,
        uniforms: {
          visibility: this.visibility,
          mineral: { value: pigment(mineral) },
          deposit: { value: pigment(deposit) },
          terrain: { value: terrain },
          seed: { value: bodyIds.indexOf(id) * 0.873 },
          detail: { value: 1 },
          storm: {
            value:
              id === 'jupiter'
                ? 1
                : id === 'saturn'
                  ? 0.59
                  : id === 'venus'
                    ? 0.52
                    : id === 'neptune'
                      ? 0.49
                      : id === 'uranus'
                        ? 0.29
                        : id === 'mars'
                          ? 0.08
                          : 0,
          },
          atlas: { value: null },
          center: { value: null },
          bounds: { value: null },
          geography: { value: 1 },
          time: this.clock,
          sun: { value: this.sun },
          axis: { value: this.axis },
          surface: { value: null },
          air: { value: air },
          bands: { value: bands },
          ringShadow: { value: id === 'saturn' ? 1 : 0 },
          relief: {
            value: ['mercury', 'moon', 'mars'].includes(id)
              ? 2.4
              : illustrated(id) && id !== 'titan'
                ? 1.35
                : 0,
          },
          flow: {
            value:
              id === 'jupiter'
                ? 0.018
                : id === 'saturn'
                  ? 0.008
                  : id === 'venus'
                    ? 0.007
                    : id === 'neptune' || id === 'uranus'
                      ? 0.005
                      : 0,
          },
        },
      }),
    )
    this.group.add(this.globe)
    if (atmosphere[id]) {
      this.halo = new Mesh(
        plane,
        new ShaderMaterial({
          vertexShader: vertex,
          fragmentShader: haloFragment,
          transparent: true,
          blending: AdditiveBlending,
          depthWrite: false,
          uniforms: {
            visibility: this.visibility,
            time: this.clock,
            sun: { value: this.sun },
            tint: { value: air },
            size: { value: 1 },
            compact: { value: 0 },
            corona: { value: id === 'sun' },
          },
        }),
      )
      this.group.add(this.halo)
    }
    if (rings(id)) {
      this.band = new Mesh(
        id === 'haumea' ? thinRing : ring,
        new ShaderMaterial({
          vertexShader: vertex,
          fragmentShader: ringFragment,
          transparent: true,
          depthWrite: false,
          side: DoubleSide,
          uniforms: {
            visibility: this.visibility,
            bands: { value: bands },
            sunLocal: { value: new Vector3() },
            faint: { value: id !== 'saturn' },
          },
        }),
      )
      this.group.add(this.band)
    }
  }

  // Keep a small mipmapped preview on the GPU for the orbit view. The
  // original map is only uploaded while the body occupies a large area.
  private surface(large: boolean) {
    if (illustrated(this.id)) return this.reliefMap()
    if (!this.preview) {
      const canvas = document.createElement('canvas')
      canvas.width = 512
      canvas.height = 256
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = this.id === 'sun' ? '#ffb346' : '#a7a3a0'
      ctx.fillRect(0, 0, 512, 256)
      const preview = (this.preview = new CanvasTexture(canvas))
      preview.wrapS = RepeatWrapping
      const map = (this.detail = loadMap(this.id, () => {
        ctx.drawImage(map.image, 0, 0, 512, 256)
        preview.needsUpdate = true
        this.refresh()
      }))
    }
    return large && this.detail?.image ? this.detail : this.preview
  }

  hide() {
    this.group.visible = false
    this.releaseDetail()
  }
  private releaseDetail() {
    const surface = this.globe.material.uniforms.surface
    if (this.detail && surface.value === this.detail) {
      this.detail.dispose()
      surface.value = this.preview
    }
  }

  draw(
    disc: Disc,
    nav: Navigation,
    view: GlobeView,
    earth: EarthMap,
    paint: Paint,
  ) {
    const { radius, position, light } = disc
    const pixels = radius * Math.min(view.width, view.height)
    this.group.position.copy(position)
    this.group.scale.setScalar(radius)
    this.group.visible = true
    this.visibility.value = disc.opacity ?? 1
    this.globe.material.transparent = this.visibility.value < 1
    // An irregular outline belongs to the close-up. Use mean diameters for
    // maps and comparisons, even after the detailed mesh has been cached.
    const pair = !!nav.comparison?.pair
    const detailed = !nav.comparison && nav.target === this.id && pixels > 18
    if (detailed && !this.model) this.model = shape(this.id)
    this.globe.geometry =
      detailed && this.model ? this.model : pixels > 65 ? high : low
    this.sun.copy(light)
    this.clock.value = nav.weather
    const { id, globe } = this
    const uniforms = globe.material.uniforms
    if (id === 'earth') {
      uniforms.atlas.value = earth.update(view, paint)
      uniforms.center.value = earth.center
      uniforms.bounds.value = earth.bounds
      uniforms.geography.value =
        nav.target === 'earth' ? nav.approach : 1 - smooth(0, 1.3, nav.distance)
    } else {
      uniforms.detail.value = smooth(10, 52, pixels)
      if (pixels < 115) this.releaseDetail()
      uniforms.surface.value = this.surface(pixels >= 115)
      const obliquity = tilt(id)
      const spin =
        id === 'moon'
          ? (nav.time * 2 * Math.PI) / 53
          : nav.time * (id === 'venus' || id === 'uranus' ? -0.022 : 0.043)
      const [x, y] =
        !nav.comparison && nav.target === id
          ? [nav.detail.yaw, nav.detail.tilt]
          : [0, 0]
      globe.rotation.set(
        (rings(id) ? 0.39 : 0.21) + y,
        x,
        obliquity,
        id === 'uranus' ? 'ZXY' : 'XYZ',
      )
      this.axis.set(0, 1, 0).applyQuaternion(globe.quaternion)
      if (this.band) {
        this.band.visible = !pair && (id !== 'haumea' || detailed)
        uniforms.ringShadow.value = id === 'saturn' && !pair ? 1 : 0
        this.band.quaternion.copy(globe.quaternion).multiply(toEquator)
        this.band.material.uniforms.sunLocal.value
          .copy(light)
          .applyQuaternion(this.band.quaternion.clone().invert())
      }
      globe.rotateY(spin + (id === 'jupiter' ? -0.47 : -Math.PI / 2))
    }
    if (this.halo) {
      this.halo.visible = !pair && radius < 1.6
      const compact = nav.comparison ? 0.55 : 1 - smooth(0, 0.9, nav.approach)
      this.halo.material.uniforms.compact.value = compact
      const size = id === 'sun' ? 3.7 - 2.35 * compact : 1.28
      this.halo.scale.setScalar(size)
      this.halo.material.uniforms.size.value = size
    }
  }
}
