import type { WebGLRenderer } from 'three'
import type { Navigation } from './navigation'

// Sample only frames that are expected to be contiguous. A stationary globe
// or a paused scene must not look like a slow GPU to the quality controller.
export class FrameMonitor {
  private panel = document.getElementById('space-debug')!
  private output = this.panel.querySelector('output')!
  private chart = this.panel.querySelector('canvas')!
  private gpu: string
  private recent: number[] = []
  private last = 0
  private reportAt = 0
  private window: number[] = []
  private stable = 0
  private full = 1
  private ratio = 1
  private sizeKey = ''
  constructor(
    private renderer: WebGLRenderer,
    private nav: Navigation,
    refresh: () => void,
  ) {
    const gl = renderer.getContext()
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    this.gpu = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
    this.panel.hidden =
      new URLSearchParams(location.search).get('debug') !== '1'
    const slider = this.panel.querySelector('input')!
    slider.oninput = () => {
      nav.sunScale = slider.valueAsNumber
      this.panel.querySelector('b')!.textContent = slider.value + '×'
      refresh()
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'F3' && !renderer.domElement.hidden) {
        e.preventDefault()
        this.panel.hidden = !this.panel.hidden
        this.reportAt = 0
        refresh()
      }
    })
    this.panel.querySelector('button')!.onclick = () =>
      (this.panel.hidden = true)
    document.addEventListener('visibilitychange', () => this.reset())
  }
  private reset() {
    this.last = this.stable = 0
    this.window.length = this.recent.length = 0
  }
  resize(w: number, h: number, now: number, moving: boolean) {
    const key = w + 'x' + h + '@' + devicePixelRatio
    if (this.sizeKey !== key) {
      this.sizeKey = key
      this.ratio = this.full = Math.min(
        devicePixelRatio || 1,
        2,
        Math.sqrt(4400000 / (w * h)),
      )
      this.reset()
    }
    const dt = now - this.last
    if (!moving || dt > 240) {
      if (this.last) this.reportAt = 0
      this.reset()
    } else if (this.last && dt > 0) {
      this.recent.push(dt)
      if (this.recent.length > 180) this.recent.shift()
      this.window.push(dt)
      if (this.window.length === 120) {
        const slow = this.window.filter((t) => t > 25).length
        if (slow >= 9) {
          this.ratio = Math.max(Math.min(0.8, this.full), this.ratio * 0.87)
          this.stable = 0
        } else if (slow <= 1) {
          if (++this.stable >= 4) {
            this.ratio = Math.min(this.full, this.ratio * 1.06)
            this.stable = 0
          }
        } else this.stable = 0
        this.window.length = 0
      }
    }
    if (moving) this.last = now
    const width = Math.round(w * this.ratio),
      height = Math.round(h * this.ratio)
    const canvas = this.renderer.domElement
    if (canvas.width !== width || canvas.height !== height)
      this.renderer.setSize(width, height, false)
  }
  report(now: number, bodies: number) {
    if (this.panel.hidden || now < this.reportAt) return
    this.reportAt = now + 300
    const { domElement: canvas, info } = this.renderer
    const a = this.recent
    const sorted = a.slice().sort((a, b) => a - b)
    const fps = (1000 * a.length) / a.reduce((s, n) => s + n, 0)
    const missed = a.reduce(
      (n, v) => n + Math.max(0, Math.round(v / 16.67) - 1),
      0,
    )
    this.output.textContent = [
      a.length
        ? fps.toFixed(1) +
          ' FPS · P95 ' +
          sorted[Math.floor(a.length * 0.95)].toFixed(1) +
          ' мс'
        : 'Нет непрерывного движения',
      'Пропущено при 60 Гц ≈ ' + missed + ' за ' + a.length + ' кадров',
      canvas.width +
        ' × ' +
        canvas.height +
        ' · качество ' +
        Math.round((100 * this.ratio) / this.full) +
        '%',
      bodies +
        ' тел · ' +
        info.render.calls +
        ' вызовов · ' +
        info.render.triangles +
        ' △',
      'WebGL 2 · ' + this.gpu,
    ].join('\n')
    const ctx = this.chart.getContext('2d')!
    ctx.clearRect(0, 0, 360, 50)
    ctx.fillStyle = '#54748e'
    ctx.fillRect(0, 33, 360, 1)
    a.forEach((v, i) => {
      ctx.fillStyle = v > 25 ? '#ffae85' : '#6ce2c5'
      ctx.fillRect(i * 2, 50 - v, 1.5, v)
    })
  }
}
