import {
  GlobeRenderer,
  anchorGlobe,
  globeProject,
  globeRadius,
  globeWorld,
} from './globe'
import type { SolarScene } from './space/scene'
import catalog from './countries.json'

export type Point = [number, number]
export type Box = [number, number, number, number]
interface SourceFeature {
  code: string | null
  anchor: Point
  pieces: { d: string; b: Box }[]
}
export interface Country {
  code: string
  name: string
  anchor: Point
  markerSize: number
  flag: HTMLImageElement
}
interface Land {
  country?: Country
  pieces: { path: Path2D; b: Box }[]
}
interface Geometry {
  land: Land[]
  borders: Path2D
}
interface Source {
  features: SourceFeature[]
  borders: string
}
async function readSource(url: string): Promise<Source> {
  const response = await fetch(url)
  if (!response.ok) throw Error(url + ': ' + response.status)
  return response.json()
}
function compileGeometry(
  source: Source,
  countries: Map<string, Country>,
): Geometry {
  return {
    land: source.features.map(({ code, pieces }) => ({
      country: countries.get(code ?? ''),
      pieces: pieces.map(({ d, b }) => ({ path: new Path2D(d), b })),
    })),
    borders: new Path2D(source.borders),
  }
}
export async function readAtlas() {
  const source = await readSource('./world.json')
  const flags = new Map(
    await Promise.all(
      catalog.map(async (entry) => {
        const flag = new Image()
        flag.src = './flags/' + entry.code + '.svg'
        await flag.decode()
        return [entry.code, { ...entry, flag }] as const
      }),
    ),
  )
  const countries = new Map<string, Country>()
  for (const feature of source.features) {
    const entry = flags.get(feature.code ?? '')
    if (entry) {
      const markerSize = Math.max(
        ...feature.pieces.map(({ b }) => Math.min(b[2] - b[0], b[3] - b[1])),
      )
      countries.set(entry.code, {
        ...entry,
        anchor: feature.anchor,
        markerSize,
      })
    }
  }
  return {
    countries,
    overview: compileGeometry(source, countries),
    loadDetail: async () =>
      compileGeometry(await readSource('./world-detail.json'), countries),
  }
}

const wrap = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180
const clamp = (n: number, low: number, high: number) =>
  Math.max(low, Math.min(high, n))
const MAX_ZOOM = 340
const MAX_PREVIEW_ZOOM = 16
export const DETAIL_ZOOM = 4
const SETTLE_MS = 120
const oceans: [string, number, number][] = [
  ['ТИХИЙ ОКЕАН', -130, 3],
  ['АТЛАНТИЧЕСКИЙ ОКЕАН', -25, 32],
  ['ИНДИЙСКИЙ ОКЕАН', 77, 26],
  ['СЕВЕРНЫЙ ЛЕДОВИТЫЙ ОКЕАН', 5, -84],
  ['ЮЖНЫЙ ОКЕАН', 75, 61],
]

export class Atlas {
  width = 1
  height = 1
  zoom = 1
  center: Point = [20, 0]
  globe = false
  private sphere?: GlobeRenderer
  private solar?: SolarScene
  private geographicCenter?: Point
  private loadingSpace = false
  private suspended = false
  private readonly spaceCanvas = document.getElementById(
    'space',
  ) as HTMLCanvasElement

  get space() {
    return this.globe && !this.suspended && !this.solar?.lost
      ? this.solar
      : undefined
  }

  suspend(value: boolean) {
    this.suspended = value
    this.solar?.nav.interrupt()
    this.refresh()
  }

  private async loadSpace(startInSpace: boolean) {
    if (this.solar || this.loadingSpace) return
    this.loadingSpace = true
    try {
      const context = this.spaceCanvas.getContext('webgl2', {
        alpha: false,
        antialias: true,
      })
      if (!context) {
        if (new URLSearchParams(location.search).get('debug') === '1') {
          const notice = document.getElementById('notice')!
          notice.hidden = false
          notice.textContent =
            'WebGL 2 недоступен. Глобус работает в Canvas 2D.'
        }
        return
      }
      const { SolarScene } = await import('./space/scene')
      this.solar = new SolarScene(this.spaceCanvas, context, () =>
        this.refresh(),
      )
      if (this.globe && startInSpace) {
        const query = new URLSearchParams(location.search)
        this.solar.nav.showSystem(query.get('compare'))
      }
    } catch (error) {
      console.warn('Не удалось запустить 3D, оставляем глобус Canvas.', error)
    } finally {
      this.loadingSpace = false
      this.refresh()
    }
  }

  private invalidateGlobe() {
    this.sphere?.invalidate()
    this.solar?.earth.source.invalidate()
  }
  private selection = ''
  get selected() {
    return this.selection
  }
  set selected(code: string) {
    this.stopTour()
    this.space?.nav.rest()
    if (this.selection !== code) this.invalidateGlobe()
    this.highlighted = undefined
    this.selection = code
  }
  private frame = 0
  private settleTimer?: number
  private detail?: Geometry
  private loadingDetail = false
  private ctx: CanvasRenderingContext2D
  private texture = document.createElement('canvas')

  constructor(
    private canvas: HTMLCanvasElement,
    private overview: Geometry,
    private loadDetail: () => Promise<Geometry>,
    private afterDraw: () => void,
  ) {
    this.ctx = canvas.getContext('2d')!
    canvas.addEventListener('contextrestored', () => this.restoreLayers())
    this.texture.addEventListener('contextrestored', () => this.restoreLayers())
    this.resize()
  }

  get baseScale() {
    return this.height > this.width
      ? this.height / 180
      : Math.min(this.width / 360, this.height / 180)
  }
  get scale() {
    return this.globe
      ? (globeRadius(this) * Math.PI) / 180
      : this.baseScale * this.zoom
  }

  restoreLayers() {
    this.invalidateGlobe()
    this.resize(true)
  }

  resize(rebuild = false) {
    const { clientWidth, clientHeight } = this.canvas
    // A hidden panel can report zero size. Keep the last valid projection.
    if (!clientWidth || !clientHeight) return
    this.width = clientWidth
    this.height = clientHeight
    const ratio = Math.min(devicePixelRatio || 1, 3)
    this.canvas.width = Math.round(this.width * ratio)
    this.canvas.height = Math.round(this.height * ratio)
    // Keep the gesture preview bounded even at maximum zoom.
    const textureWidth = Math.min(
      4096,
      Math.max(1440, Math.ceil(this.baseScale * 360 * ratio * 2)),
    )
    if (rebuild || this.texture.width !== textureWidth) this.bake(textureWidth)
    this.constrain()
    this.viewChanged()
  }

  private bake(width: number) {
    this.texture.width = width
    this.texture.height = Math.round(width / 2)
    const ctx = this.texture.getContext('2d')!
    ctx.setTransform(
      width / 360,
      0,
      0,
      this.texture.height / 180,
      width / 2,
      this.texture.height / 2,
    )
    this.drawLand(ctx, this.overview.land, [-180, -90, 180, 90], this.baseScale)
  }

  private checkPreview() {
    const ctx = this.texture.getContext('2d')!
    if (ctx.isContextLost?.()) return
    // A discarded bitmap may keep its dimensions. Sample inland Brazil,
    // where even a white flag pixel must be opaque over the land fill.
    const { width, height } = this.texture
    const x = Math.floor((125 / 360) * width)
    const y = Math.floor((100 / 180) * height)
    if (!ctx.getImageData(x, y, 1, 1).data[3]) this.bake(width)
  }

  private get gesturePreview() {
    // Beyond this scale the overview texture can hide entire islands.
    return this.settleTimer !== undefined && this.zoom <= MAX_PREVIEW_ZOOM
  }

  private get currentGeometry() {
    return this.zoom > DETAIL_ZOOM &&
      this.detail &&
      (this.globe || !this.gesturePreview)
      ? this.detail
      : this.overview
  }

  private drawLand(
    ctx: CanvasRenderingContext2D,
    land: Land[],
    bounds: Box,
    scale: number,
  ) {
    ctx.lineJoin = 'round'
    ctx.lineWidth = 0.7 / scale
    ctx.strokeStyle = 'rgba(30,55,65,.8)'
    for (const { country, pieces } of land) {
      for (const { path, b } of pieces) {
        if (
          b[2] < bounds[0] ||
          b[0] > bounds[2] ||
          b[3] < bounds[1] ||
          b[1] > bounds[3]
        )
          continue
        ctx.fillStyle = country ? '#faf3dc' : '#e9e8d8'
        ctx.fill(path, 'evenodd')
        if (country) {
          ctx.save()
          ctx.clip(path, 'evenodd')
          ctx.drawImage(country.flag, b[0], b[1], b[2] - b[0], b[3] - b[1])
          ctx.restore()
        }
        ctx.stroke(path)
      }
    }
  }

  private tourFrame = 0
  private pulse = 0
  private highlighted?: Country

  stopTour() {
    cancelAnimationFrame(this.tourFrame)
    this.pulse = 0
    this.tourFrame = 0
  }

  showCountry(country: Country) {
    this.stopTour()
    this.highlighted = country
    // Fit the main landmass without zooming out to distant territories.
    const land = this.overview.land.find((item) => item.country === country)!
    const area = (b: Box) => (b[2] - b[0]) * (b[3] - b[1])
    const { b } = land.pieces.reduce((a, p) => area(a.b) > area(p.b) ? a : p)
    const scale = Math.min(
      this.width * 0.55 / (b[2] - b[0]),
      this.height * 0.42 / (b[3] - b[1]),
    )
    const zoom = clamp(scale / this.baseScale, 1, MAX_PREVIEW_ZOOM)
    const [x, y] = zoom === MAX_PREVIEW_ZOOM
      ? country.anchor
      : [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]
    const offset = wrap(this.center[0] - x)
    const start = performance.now()
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const animate = (now: number) => {
      const t = reduced ? 1 : clamp((now - start) / 1000, 0, 1)
      const remaining = (1 - t) ** 3
      this.zoom = zoom ** (t * t * (3 - 2 * t))
      this.center = [x + offset * remaining, y * (1 - remaining)]
      this.constrain()
      this.viewChanged()
      if (t < 1) this.tourFrame = requestAnimationFrame(animate)
      else if (!reduced) this.tourFrame = requestAnimationFrame(pulse)
    }
    const pulse = (now: number) => {
      const elapsed = now - start - 1000
      if (elapsed < 3000) {
        this.pulse = Math.sin(Math.PI * elapsed / 1000) ** 2
        this.tourFrame = requestAnimationFrame(pulse)
      } else this.stopTour()
      this.refresh()
    }
    animate(start)
  }

  setGlobe(enabled: boolean, startInSpace = false) {
    this.stopTour()
    if (enabled !== this.globe) {
      if (!enabled && this.geographicCenter) this.center = this.geographicCenter
      this.geographicCenter = undefined
      this.solar?.nav.reset()
    }
    this.globe = enabled
    if (enabled) {
      this.sphere ??= new GlobeRenderer(() => this.refresh())
      this.invalidateGlobe()
      void this.loadSpace(startInSpace)
    } else this.checkPreview()
    this.constrain()
    this.viewChanged()
  }

  globeHome() {
    this.stopTour()
    const start = performance.now()
    const initial = this.zoom
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const shrink = (now: number) => {
      const t = reduced ? 1 : clamp((now - start) / 900, 0, 1)
      this.zoom = initial ** (1 - t * t * (3 - 2 * t))
      this.viewChanged()
      if (t < 1) this.tourFrame = requestAnimationFrame(shrink)
      else this.stopTour()
    }
    shrink(start)
  }

  focus(point: Point) {
    this.space?.nav.reset()
    this.center = [...point]
    this.constrain()
    this.viewChanged()
  }

  markerPoint(p: Point) {
    if (!this.globe) return this.project(p)
    const point = globeProject(this, p)
    if (point && (this.space || !this.sphere?.moonCovers(this, point)))
      return point
  }

  private paintGlobe = (
    ctx: CanvasRenderingContext2D,
    bounds: Box,
    scale: number,
  ) => {
    if (!this.space) {
      ctx.fillStyle = '#a5d6e2'
      ctx.fillRect(
        bounds[0],
        bounds[1],
        bounds[2] - bounds[0],
        bounds[3] - bounds[1],
      )
    }
    const fullWorld =
      bounds[0] === -180 &&
      bounds[1] === -90 &&
      bounds[2] === 180 &&
      bounds[3] === 90
    const geometry =
      !fullWorld && this.zoom > DETAIL_ZOOM && this.detail
        ? this.detail
        : this.overview
    for (
      let k = Math.floor((bounds[0] + 180) / 360);
      k < Math.ceil((bounds[2] + 180) / 360);
      k++
    ) {
      ctx.save()
      ctx.translate(360 * k, 0)
      const visible: Box = [
        bounds[0] - 360 * k,
        bounds[1],
        bounds[2] - 360 * k,
        bounds[3],
      ]
      // The globe must not cache a missing or stale gesture preview.
      this.drawLand(ctx, geometry.land, visible, scale)
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1.3 / scale
      ctx.stroke(geometry.borders)
      const chosen =
        this.selected &&
        geometry.land.find((f) => f.country?.code === this.selected)
      if (chosen) {
        ctx.strokeStyle = '#ffcf67'
        ctx.lineWidth = 2.5 / scale
        ctx.fillStyle = 'rgba(255,226,139,.22)'
        for (const { path } of chosen.pieces) {
          ctx.fill(path, 'evenodd')
          ctx.stroke(path)
        }
      }
      ctx.restore()
    }
  }

  project(p: Point): Point {
    return [
      this.width / 2 + wrap(p[0] - this.center[0]) * this.scale,
      this.height / 2 + (p[1] - this.center[1]) * this.scale,
    ]
  }
  private world(p: Point): Point {
    return [
      this.center[0] + (p[0] - this.width / 2) / this.scale,
      this.center[1] + (p[1] - this.height / 2) / this.scale,
    ]
  }
  private constrain() {
    this.center[0] = wrap(this.center[0])
    const limit = this.globe
      ? 90
      : Math.max(0, 90 - this.height / (2 * this.scale))
    this.center[1] = clamp(this.center[1], -limit, limit)
  }
  pan(dx: number, dy: number) {
    this.stopTour()
    if (this.space?.nav.outside) {
      this.space.nav.drag(dx, dy, Math.min(this.width, this.height))
      this.refresh()
      return
    }
    this.center[0] -=
      dx /
      (this.scale *
        (this.globe
          ? Math.max(0.1, Math.cos((this.center[1] * Math.PI) / 180))
          : 1))
    this.center[1] -= dy / this.scale
    this.constrain()
    this.viewChanged()
  }
  transform(from: Point, to: Point, zoom: number) {
    this.stopTour()
    if (this.globe) {
      const nav = this.space?.nav
      if (nav && (nav.outside || zoom < 1)) {
        if (zoom === this.zoom && nav.outside) {
          this.pan(to[0] - from[0], to[1] - from[1])
          return
        }
        zoom = nav.zoom(zoom)
        this.zoom = clamp(zoom, 1, MAX_ZOOM)
        this.viewChanged()
        return
      }
      const anchor = globeWorld(this, from)
      this.zoom = clamp(zoom, 1, MAX_ZOOM)
      if (anchor && anchorGlobe(this, anchor, to)) this.viewChanged()
      else this.pan(to[0] - from[0], to[1] - from[1])
      return
    }
    const anchor = this.world(from)
    this.zoom = clamp(zoom, 1, MAX_ZOOM)
    this.center = [
      anchor[0] - (to[0] - this.width / 2) / this.scale,
      anchor[1] - (to[1] - this.height / 2) / this.scale,
    ]
    this.constrain()
    this.viewChanged()
  }
  hit(p: Point) {
    if (
      this.space?.nav.outside ||
      (this.globe && !this.space && this.sphere?.moonCovers(this, p))
    )
      return
    const point = this.globe ? globeWorld(this, p) : this.world(p)
    if (!point) return
    const [lng, y] = point
    const x = wrap(lng)
    this.ctx.save()
    this.ctx.resetTransform()
    try {
      for (const { country, pieces } of this.currentGeometry.land) {
        if (!country) continue
        for (const { path, b } of pieces) {
          if (
            x >= b[0] &&
            x <= b[2] &&
            y >= b[1] &&
            y <= b[3] &&
            this.ctx.isPointInPath(path, x, y, 'evenodd')
          )
            return country
        }
      }
    } finally {
      this.ctx.restore()
    }
  }
  private viewChanged() {
    window.clearTimeout(this.settleTimer)
    this.settleTimer = window.setTimeout(() => this.settle(), SETTLE_MS)
    this.refresh()
  }

  settle() {
    if (this.settleTimer === undefined) return
    window.clearTimeout(this.settleTimer)
    this.settleTimer = undefined
    if (!this.globe && this.zoom <= MAX_PREVIEW_ZOOM) this.checkPreview()
    if (this.zoom > DETAIL_ZOOM && !this.detail && !this.loadingDetail) {
      void this.refineGeometry()
    }
    this.refresh()
  }

  private async refineGeometry() {
    this.loadingDetail = true
    try {
      this.detail = await this.loadDetail()
      this.invalidateGlobe()
      this.refresh()
    } catch {
      // Keep the overview usable and retry after the next gesture.
    } finally {
      this.loadingDetail = false
    }
  }

  refresh() {
    if (this.frame) return
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0
      const space = this.space
      if (this.spaceCanvas.hidden === !!space) {
        this.spaceCanvas.hidden = !space
        document.getElementById('space-ui')!.hidden = !space
        document.getElementById('atlas')!.classList.toggle('cosmic', !!space)
      }
      if (
        this.suspended ||
        document.hidden ||
        (this.globe && this.loadingSpace)
      )
        return
      if (space) {
        const nav = space.nav
        const locked = this.zoom > 1 || !!this.selected
        const dt = nav.tick(now, locked)
        if (nav.outside) this.geographicCenter ??= [...this.center]
        else this.geographicCenter = undefined
        if (dt) this.center[0] = wrap(this.center[0] - 3 * dt)
        space.draw(this, this.paintGlobe, now)
        nav.schedule(locked, () => this.refresh())
      } else this.draw()
      this.afterDraw()
    })
  }
  private draw() {
    const { ctx, width, height, scale } = this
    ctx.setTransform(
      this.canvas.width / width,
      0,
      0,
      this.canvas.height / height,
      0,
      0,
    )
    if (this.globe && this.sphere) {
      this.sphere.draw(
        ctx,
        this,
        this.settleTimer !== undefined,
        this.paintGlobe,
      )
      return
    }
    ctx.fillStyle = '#d4e8ea'
    ctx.fillRect(0, 0, width, height)
    const [left, north] = this.world([0, 0])
    const [right, south] = this.world([width, height])
    const preview = this.gesturePreview
    const top = this.project([0, -90])[1]
    const bottom = this.project([0, 90])[1]
    const screenX = (lng: number) => (lng - this.center[0]) * scale + width / 2
    ctx.strokeStyle = '#b8d5da'
    ctx.lineWidth = 0.8
    ctx.beginPath()
    for (let lng = Math.ceil(left / 15) * 15; lng < right; lng += 15) {
      ctx.moveTo(screenX(lng), top)
      ctx.lineTo(screenX(lng), bottom)
    }
    for (let y = -90; y <= 90; y += 15) {
      const py = this.project([0, y])[1]
      ctx.moveTo(0, py)
      ctx.lineTo(width, py)
    }
    ctx.stroke()
    const { land, borders } = this.currentGeometry
    const chosen = this.selected
      ? land.find((f) => f.country?.code === this.selected)
      : undefined
    for (
      let k = Math.floor((left + 180) / 360);
      k <= Math.floor((right + 180) / 360);
      k++
    ) {
      if (preview)
        ctx.drawImage(
          this.texture,
          screenX(-180 + 360 * k),
          top,
          360 * scale,
          180 * scale,
        )
      // Shared land borders stay crisp independently of the cached flag texture.
      ctx.save()
      ctx.translate(screenX(k * 360), this.project([0, 0])[1])
      ctx.scale(scale, scale)
      if (!preview) {
        this.drawLand(
          ctx,
          land,
          [left - k * 360, north, right - k * 360, south],
          scale,
        )
      }
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      const borderWidth = 1.4 + 0.32 * (Math.min(this.zoom, 4) - 1)
      ctx.lineWidth = (borderWidth + 0.9) / scale
      ctx.strokeStyle = 'rgba(30,51,63,.70)'
      ctx.stroke(borders)
      ctx.lineWidth = borderWidth / scale
      ctx.strokeStyle = '#ffffff'
      ctx.stroke(borders)
      ctx.restore()
      if (chosen) {
        ctx.save()
        ctx.translate(screenX(k * 360), this.project([0, 0])[1])
        ctx.scale(scale, scale)
        ctx.lineJoin = 'round'
        const accent = this.highlighted ? 2 + this.pulse * 5 : 0
        for (const { path } of chosen.pieces) {
          ctx.strokeStyle = '#16394f'
          ctx.lineWidth = (4 + accent) / scale
          ctx.stroke(path)
          ctx.strokeStyle = this.highlighted ? '#ffda23' : '#ffcf67'
          ctx.lineWidth = (2 + accent) / scale
          ctx.stroke(path)
          ctx.fillStyle = 'rgba(255,226,139,.16)'
          ctx.fill(path, 'evenodd')
        }
        if (this.highlighted && this.highlighted.markerSize * scale < 30) {
          const [x, y] = this.highlighted.anchor
          ctx.beginPath()
          ctx.arc(x, y, (23 + 6 * this.pulse) / scale, 0, Math.PI * 2)
          ctx.lineWidth = 7 / scale
          ctx.strokeStyle = '#16394f'
          ctx.stroke()
          ctx.lineWidth = 4 / scale
          ctx.strokeStyle = '#ffda23'
          ctx.stroke()
        }
        ctx.restore()
      }
      ctx.font = 'italic 600 ' + clamp(scale * 2.3, 10, 16) + 'px Georgia,serif'
      ctx.textAlign = 'center'
      ctx.fillStyle = '#47717e'
      for (const [label, x, y] of oceans) {
        ctx.fillText(
          label,
          screenX(x + k * 360),
          this.project([0, y])[1],
          scale * 36,
        )
      }
    }
  }
}
