import {
  BufferGeometry,
  CanvasTexture,
  Color,
  Euler,
  IcosahedronGeometry,
  InstancedMesh,
  LineBasicMaterial,
  LineLoop,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  OrthographicCamera,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Texture,
} from 'three'
import type { GlobeView, Paint } from '../globe'
import { Body, EarthMap, loadMap } from './bodies'
import { planetRadius, rings, type BodyId } from './catalog'
import { layout, releaseCamera, type Frame } from './layout'
import { Navigation, smooth } from './navigation'
import { skyFragment, skyVertex } from './shaders'
import { Overlay, type Target } from './overlay'
import { FrameMonitor } from './performance'

function randomSequence(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}

// Bake the star distribution once. The shader reprojects it with the camera
// and modulates the luminance, without hashing each screen pixel every frame.
function starField() {
  const canvas = document.createElement('canvas')
  canvas.width = 4096
  canvas.height = 2048
  const ctx = canvas.getContext('2d')!
  const random = randomSequence(617)
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, 4096, 2048)
  for (let i = 0; i < 47000; i++) {
    const x = random() * 4096,
      y = random() * 2048
    const glow = random() ** 9
    ctx.fillStyle = random() > 0.72 ? '#ffe2c1' : '#bcdafe'
    ctx.globalAlpha = 0.12 + 0.82 * glow
    const r = 0.35 + glow * 0.63
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.fill()
    if (glow > 0.6) {
      ctx.globalAlpha = 0.047 * glow
      ctx.beginPath()
      ctx.arc(x, y, r * 2.3, 0, 2 * Math.PI)
      ctx.fill()
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.wrapS = RepeatWrapping
  return texture
}

function makeBelt(outer = false) {
  const random = randomSequence(outer ? 927 : 731)
  const belt = new InstancedMesh(
    new IcosahedronGeometry(1, 0),
    new MeshBasicMaterial({ transparent: true, depthWrite: false }),
    outer ? 2600 : 1450,
  )
  const rock = new Object3D()
  // Even the longest axis of the background rocks stays below Makemake.
  const maxRadius = planetRadius('makemake') * 0.68
  for (let i = 0; i < belt.count; i++) {
    const angle = random() * Math.PI * 2
    const radius = outer
      ? 107 + (random() + random()) * 17
      : 57.1 + (random() + random()) * 2.55
    rock.position.set(
      Math.cos(angle) * radius,
      (random() - 0.5) * (outer ? 9 : 1.9),
      Math.sin(angle) * radius,
    )
    rock.rotation.set(random() * 3, random() * 3, random() * 3)
    rock.scale
      .set(0.85, 1.3, 0.68)
      .multiplyScalar((maxRadius * (0.62 + 0.38 * random() ** 2)) / 1.3)
    rock.updateMatrix()
    belt.setMatrixAt(i, rock.matrix)
    belt.setColorAt(
      i,
      new Color(outer ? 0x7097cb : random() > 0.6 ? 0xb0a08d : 0xaac2da),
    )
  }
  return belt
}
const orbitGeometry = new BufferGeometry().setFromPoints(
  Array.from({ length: 512 }, (_, i) => {
    const a = (i * Math.PI) / 256
    return new Vector3(Math.cos(a), 0, Math.sin(a))
  }),
)

export class SolarScene {
  readonly nav = new Navigation()
  readonly overlay = new Overlay()
  readonly earth: EarthMap
  private scene = new Scene()
  private camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 800)
  private renderer: WebGLRenderer
  private sky: Mesh<PlaneGeometry, ShaderMaterial>
  private bodies = new Map<BodyId, Body>()
  private orbits: LineLoop<BufferGeometry, LineBasicMaterial>[] = []
  private belts = [makeBelt(), makeBelt(true)]
  private look = new Matrix4()
  private monitor: FrameMonitor
  private bands: Texture
  private relief?: Texture
  lost = false

  constructor(
    canvas: HTMLCanvasElement,
    context: WebGL2RenderingContext,
    private refresh: () => void,
  ) {
    this.renderer = new WebGLRenderer({ canvas, context })
    this.monitor = new FrameMonitor(this.renderer, this.nav, refresh)
    this.camera.position.z = 300
    this.earth = new EarthMap(refresh)
    this.bands = loadMap('rings', refresh)
    this.sky = new Mesh(
      new PlaneGeometry(2, 2),
      new ShaderMaterial({
        vertexShader: skyVertex,
        fragmentShader: skyFragment,
        depthWrite: false,
        depthTest: false,
        uniforms: {
          sky: { value: loadMap('sky', refresh) },
          stars: { value: starField() },
          time: { value: 0 },
          look: { value: new Matrix3() },
          size: { value: new Vector2() },
        },
      }),
    )
    this.sky.frustumCulled = false
    this.sky.renderOrder = -10
    this.scene.add(this.sky, ...this.belts)
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault()
      this.lost = true
      this.nav.interrupt()
      refresh()
    })
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false
      this.earth.source.invalidate()
      refresh()
    })
  }
  private makeBody(id: BodyId) {
    const b = new Body(
      id,
      this.bands,
      this.refresh,
      () => (this.relief ??= loadMap('moon', this.refresh)),
    )
    this.bodies.set(id, b)
    this.scene.add(b.group)
    return b
  }
  private drawPaths({ orbits, belts, discs }: Frame) {
    for (const line of this.orbits) line.visible = false
    for (const [i, path] of orbits.entries()) {
      if (path.opacity < 0.001) continue
      let line = this.orbits[i]
      if (!line) {
        line = new LineLoop(
          orbitGeometry,
          new LineBasicMaterial({ transparent: true, depthWrite: false }),
        )
        this.scene.add(line)
        this.orbits[i] = line
      }
      line.visible = true
      line.material.color.setHex(
        path.id === 'earth' || path.id === 'moon' ? 0x86d5ff : 0x95b4d6,
      )
      line.position.copy(path.center)
      line.quaternion.copy(path.rotation)
      line.scale.set(path.a, 1, path.b)
      line.material.opacity = path.opacity
    }
    const sun = discs.get('sun')
    this.belts.forEach((belt, i) => {
      belt.visible = false
      if (!belts || !sun) return
      const alpha = i ? belts.kuiper * 0.76 : belts.opacity * 0.82
      if (alpha < 0.01) return
      belt.visible = true
      belt.position.copy(sun.position)
      belt.scale.setScalar(belts.scale)
      belt.quaternion.copy(belts.rotation)
      belt.rotateY(this.nav.time * (i ? 0.009 : 0.027))
      belt.material.opacity = alpha
    })
  }
  draw(view: GlobeView, paint: Paint, now: number) {
    const { width: w, height: h } = view
    const short = Math.min(w, h)
    const { nav, camera } = this
    this.monitor.resize(w, h, now, nav.animating && view.zoom === 1)
    camera.right = w / short / 2
    camera.left = -camera.right
    camera.top = h / short / 2
    camera.bottom = -camera.top
    camera.updateProjectionMatrix()
    releaseCamera(view, nav)
    const frame = layout(view, nav)
    const sky = this.sky.material.uniforms
    sky.time.value = nav.weather
    sky.size.value.set(w / short, h / short)
    const orbit = smooth(0, 0.6, nav.distance)
    const longitude =
      ((view.center[0] - 20) * Math.PI) / 180 + (nav.time * Math.PI) / 60
    this.look.makeRotationFromEuler(
      new Euler(
        0.27 +
          (view.center[1] * Math.PI) / 180 +
          nav.base.tilt * orbit +
          0.4 * smooth(1.4, 3, nav.distance) +
          nav.local.tilt * nav.familyProgress -
          nav.detail.tilt * nav.approach,
        longitude -
          nav.base.yaw * orbit -
          nav.local.yaw * nav.familyProgress -
          nav.detail.yaw * nav.approach +
          1.3,
        0.36,
        'YXZ',
      ),
    )
    sky.look.value.setFromMatrix4(this.look)
    const targets: Target[] = []
    this.overlay.closeUp = undefined
    const visible = new Set<BodyId>()
    for (const [id, disc] of frame.discs) {
      const { position: p, radius: r } = disc
      const margin = r * (id === 'sun' ? 3.7 : rings(id) ? 2.32 : 1.28)
      if (
        (!nav.comparison && r * short < 0.25) ||
        Math.abs(p.x) > camera.right + margin ||
        Math.abs(p.y) > camera.top + margin
      )
        continue
      const b = this.bodies.get(id) ?? this.makeBody(id)
      b.draw(disc, nav, view, this.earth, paint)
      visible.add(id)
      const target = {
        id,
        x: w / 2 + p.x * short,
        y: h / 2 - p.y * short,
        r: r * short,
        depth: p.z,
      }
      if (!nav.comparison && id === nav.target)
        this.overlay.closeUp = {
          ...target,
          r: target.r * (rings(id) ? 2.3 : 1),
        }
      if (
        nav.outside &&
        (!nav.target || nav.comparison) &&
        (nav.comparison || nav.family || id !== 'moon' || nav.distance < 2.18)
      ) {
        targets.push(target)
      }
    }
    for (const [id, b] of this.bodies)
      if (b.group.visible && !visible.has(id)) b.hide()
    this.drawPaths(frame)
    this.renderer.render(this.scene, camera)
    this.overlay.draw(targets, nav, view, this.renderer.domElement)
    this.monitor.report(now, visible.size)
  }
}
