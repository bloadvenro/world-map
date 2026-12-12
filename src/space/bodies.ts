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
import { planets, rings, type Disc } from './layout'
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
  private readonly clock = { value: 0 }

  constructor(
    readonly id: BodyId,
    bands: Texture,
    private refresh: () => void,
  ) {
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
          relief: { value: ['mercury', 'moon', 'mars'].includes(id) ? 2.4 : 0 },
          flow: {
            value: id === 'jupiter' ? 0.0015 : id === 'venus' ? 0.0025 : 0,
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
            time: this.clock,
            sun: { value: this.sun },
            tint: { value: air },
            size: { value: 1 },
            corona: { value: id === 'sun' },
          },
        }),
      )
      this.group.add(this.halo)
    }
    if (rings(id)) {
      this.band = new Mesh(
        ring,
        new ShaderMaterial({
          vertexShader: vertex,
          fragmentShader: ringFragment,
          transparent: true,
          depthWrite: false,
          side: DoubleSide,
          uniforms: {
            bands: { value: bands },
            sunLocal: { value: new Vector3() },
            faint: { value: id === 'uranus' },
          },
        }),
      )
      this.group.add(this.band)
    }
  }

  // Keep a small mipmapped preview on the GPU for the orbit view. The
  // original map is only uploaded while the body occupies a large area.
  private surface(large: boolean) {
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
    this.globe.geometry = pixels > 65 ? high : low
    this.sun.copy(light)
    this.clock.value = nav.time
    const { id, globe } = this
    const uniforms = globe.material.uniforms
    if (id === 'earth') {
      uniforms.atlas.value = earth.update(view, paint)
      uniforms.center.value = earth.center
      uniforms.bounds.value = earth.bounds
      uniforms.geography.value = 1 - smooth(0, 1.3, nav.distance)
    } else {
      if (pixels < 115) this.releaseDetail()
      uniforms.surface.value = this.surface(pixels >= 115)
      const tilt = id === 'moon' || id === 'sun' ? 0 : planets[id].tilt
      const spin =
        id === 'moon'
          ? (nav.time * 2 * Math.PI) / 53
          : nav.time * (id === 'venus' || id === 'uranus' ? -0.022 : 0.043)
      const [x, y] = nav.target === id ? nav.rotation : [0, 0]
      globe.rotation.set(
        (rings(id) ? 0.39 : 0.21) + y,
        x,
        tilt,
        id === 'uranus' ? 'ZXY' : 'XYZ',
      )
      this.axis.set(0, 1, 0).applyQuaternion(globe.quaternion)
      if (this.band) {
        this.band.quaternion.copy(globe.quaternion).multiply(toEquator)
        this.band.material.uniforms.sunLocal.value
          .copy(light)
          .applyQuaternion(this.band.quaternion.clone().invert())
      }
      globe.rotateY(spin + (id === 'jupiter' ? -0.91 : -Math.PI / 2))
    }
    if (this.halo) {
      this.halo.visible = radius < 1.6
      const size = id === 'sun' ? 3.7 : 1.28
      this.halo.scale.setScalar(size)
      this.halo.material.uniforms.size.value = size
    }
  }
}
