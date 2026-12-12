import {
  BufferGeometry,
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
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import type { GlobeView, Paint } from '../globe'
import { Body, EarthMap, loadMap } from './bodies'
import { bodyIds, layout, planetIds, planets, rings } from './layout'
import { Navigation, smooth, type BodyId } from './navigation'
import { skyFragment, skyVertex } from './shaders'
import { Overlay, type Target } from './overlay'

function makeBelt() {
  let seed = 731
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const belt = new InstancedMesh(
    new IcosahedronGeometry(1, 0),
    new MeshBasicMaterial({ transparent: true, depthWrite: false }),
    1650,
  )
  const rock = new Object3D()
  for (let i = 0; i < belt.count; i++) {
    const angle = random() * Math.PI * 2,
      radius = 39.5 + (random() + random()) * 3.9
    rock.position.set(
      Math.cos(angle) * radius,
      random() * 1.9 - 0.95,
      Math.sin(angle) * radius,
    )
    rock.rotation.set(random() * 3, random() * 3, random() * 3)
    rock.scale.set(0.85, 1.3, 0.68).multiplyScalar(0.065 + 0.17 * random() ** 3)
    rock.updateMatrix()
    belt.setMatrixAt(i, rock.matrix)
    belt.setColorAt(i, new Color(random() > 0.6 ? 0xb0a08d : 0xaac2da))
  }
  return belt
}

const orbitGeometry = new BufferGeometry().setFromPoints(
  Array.from({ length: 384 }, (_, i) => {
    const a = (i * Math.PI) / 192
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
  private bodies: Body[]
  private orbits = [...planetIds, 'moon' as const].map((id) => ({
    id,
    line: new LineLoop(
      orbitGeometry,
      new LineBasicMaterial({
        color: id === 'earth' || id === 'moon' ? 0x86d5ff : 0x95b4d6,
        transparent: true,
        depthWrite: false,
      }),
    ),
  }))
  private belt = makeBelt()
  private ratio = 1
  private avg = 16
  private samples = 0
  private last = 0
  private look = new Matrix4()
  lost = false

  constructor(
    canvas: HTMLCanvasElement,
    context: WebGL2RenderingContext,
    refresh: () => void,
  ) {
    this.renderer = new WebGLRenderer({ canvas, context })
    this.camera.position.z = 300
    this.earth = new EarthMap(refresh)
    const bands = loadMap('rings', refresh)
    this.bodies = bodyIds.map((id) => new Body(id, bands, refresh))
    this.sky = new Mesh(
      new PlaneGeometry(2, 2),
      new ShaderMaterial({
        vertexShader: skyVertex,
        fragmentShader: skyFragment,
        depthWrite: false,
        depthTest: false,
        uniforms: {
          sky: { value: loadMap('sky', refresh) },
          time: { value: 0 },
          look: { value: new Matrix3() },
          size: { value: new Vector2() },
          resolution: { value: 1 },
        },
      }),
    )
    this.sky.frustumCulled = false
    this.sky.renderOrder = -10
    this.scene.add(
      this.sky,
      ...this.bodies.map((b) => b.group),
      this.belt,
      ...this.orbits.map((o) => o.line),
    )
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

  private size(w: number, h: number, now: number) {
    const max = Math.min(devicePixelRatio || 1, 2, Math.sqrt(4400000 / (w * h)))
    const dt = now - this.last
    this.last = now
    const canvas = this.renderer.domElement
    if (
      canvas.width !== Math.round(w * this.ratio) ||
      canvas.height !== Math.round(h * this.ratio)
    ) {
      this.ratio = max
      this.samples = 0
    } else if (dt > 0 && dt < 400 && !this.nav.paused) {
      this.avg += 0.08 * (dt - this.avg)
      if (++this.samples >= 90) {
        if (this.avg > 21)
          this.ratio = Math.max(Math.min(max, 0.8), this.ratio * 0.84)
        else if (this.avg < 17.5) this.ratio = Math.min(max, this.ratio * 1.1)
        this.samples = 0
      }
    }
    const width = Math.round(w * this.ratio),
      height = Math.round(h * this.ratio)
    if (canvas.width !== width || canvas.height !== height)
      this.renderer.setSize(width, height, false)
  }

  draw(view: GlobeView, paint: Paint, now: number) {
    const { width: w, height: h } = view
    const short = Math.min(w, h)
    this.size(w, h, now)
    const camera = this.camera
    camera.right = w / short / 2
    camera.left = -camera.right
    camera.top = h / short / 2
    camera.bottom = -camera.top
    camera.updateProjectionMatrix()
    const { nav } = this
    const { discs, rotation, solarScale, lunarRadius } = layout(view, nav)
    const { distance: d, approach } = nav
    const sky = this.sky.material.uniforms
    sky.time.value = nav.time
    sky.size.value.set(w / short, h / short)
    sky.resolution.value = Math.max(500, short)
    const [x, y] = nav.target ? nav.rotation : [0, 0]
    // Cancel the Earth's spin in the background. Only camera gestures move the sky.
    const longitude =
      ((view.center[0] - 20) * Math.PI) / 180 + (nav.time * Math.PI) / 60
    const orbit = smooth(0, 0.6, d)
    this.look.makeRotationFromEuler(
      new Euler(
        0.27 +
          (view.center[1] * Math.PI) / 180 +
          nav.tilt * orbit +
          0.4 * smooth(1.4, 3, d) -
          y * approach,
        longitude - nav.yaw * orbit - x * approach + 1.3,
        0.36,
        'YXZ',
      ),
    )
    sky.look.value.setFromMatrix4(this.look)
    const targets: Target[] = []
    this.overlay.closeUp = undefined
    for (const body of this.bodies) {
      const id = body.id
      const disc = discs[id]
      const { position: p, radius: r } = disc
      const margin = r * (id === 'sun' ? 3.7 : rings(id) ? 2.32 : 1.28)
      if (
        (id === 'moon' ? d < 0.08 || d > 2.46 : id !== 'earth' && d < 1.6) ||
        Math.abs(p.x) > camera.right + margin ||
        Math.abs(p.y) > camera.top + margin ||
        (id !== nav.target && approach > 0.92)
      ) {
        body.hide()
        continue
      }
      body.draw(disc, nav, view, this.earth, paint)
      if (nav.target === id)
        this.overlay.closeUp = {
          id,
          x: w / 2 + p.x * short,
          y: h / 2 - p.y * short,
          r: r * short * (rings(id) ? 2.3 : 1),
          depth: p.z,
        }
      if (nav.outside && !nav.target && (id !== 'moon' || d < 2.18)) {
        targets.push({
          id,
          x: w / 2 + p.x * short,
          y: h / 2 - p.y * short,
          r: r * short,
          depth: p.z,
        })
      }
    }
    const fade = 1 - smooth(0.04, 0.55, approach)
    for (const { id, line } of this.orbits) {
      const lunar = id === 'moon'
      const opacity = lunar
        ? smooth(0.34, 0.7, d) * (1 - smooth(1.65, 2.35, d))
        : smooth(1.64, 2.18, d)
      line.visible = opacity * fade > 0
      if (!line.visible) continue
      line.position.copy(lunar ? discs.earth.position : discs.sun.position)
      line.quaternion.copy(rotation)
      line.scale.setScalar(lunar ? lunarRadius : solarScale * planets[id].orbit)
      line.material.opacity =
        opacity * fade * (lunar || id === 'earth' ? 0.52 : 0.32)
    }
    this.belt.visible = d > 2.6 && fade > 0
    if (this.belt.visible) {
      this.belt.position.copy(discs.sun.position)
      this.belt.scale.setScalar(solarScale)
      this.belt.quaternion.copy(rotation)
      this.belt.rotateY(nav.time * 0.027)
      this.belt.material.opacity = 0.79 * fade * smooth(2.6, 3.2, d)
    }
    this.renderer.render(this.scene, camera)
    this.overlay.draw(targets, nav, view)
  }
}
