import names from '../bodies.json'
import type { GlobeView } from '../globe'
import type { Point } from '../atlas'
import { type BodyId, type Navigation, LIMIT } from './navigation'
import { bodyIds, rings } from './layout'

export interface Target {
  id: BodyId
  x: number
  y: number
  r: number
  depth: number
}

export class Overlay {
  private layer = document.getElementById('orbit-labels')!
  private caption = document.getElementById('space-title')!
  private note = document.getElementById('space-note')!
  private targets: Target[] = []
  closeUp?: Target

  onCloseUp([x, y]: Point) {
    const body = this.closeUp
    return body && Math.hypot(x - body.x, y - body.y) <= body.r
  }
  private buttons = new Map<BodyId, HTMLButtonElement>()
  private guides = document.getElementById('guides')!
  private lines = new Map<BodyId, SVGLineElement>()
  private last = ''

  constructor() {
    for (const id of bodyIds) {
      const line = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'line',
      )
      this.guides.append(line)
      this.lines.set(id, line)
      const button = document.createElement('button')
      button.dataset.body = id
      button.textContent = names[id]
      button.hidden = true
      this.buttons.set(id, button)
      this.layer.append(button)
    }
  }

  hit([x, y]: Point) {
    const hits = this.targets.filter(
      (t) => Math.hypot(t.x - x, t.y - y) <= Math.max(22, t.r),
    )
    return hits.sort((a, b) => b.depth - a.depth).map((t) => t.id)
  }

  draw(targets: Target[], nav: Navigation, view: GlobeView) {
    this.targets = targets
    const { distance: d, target, paused } = nav
    const title = target
      ? names[target]
      : d >= 3.3
        ? 'Солнечная система'
        : d >= 2.25
          ? 'Земля и Солнце'
          : d > 0.23
            ? 'Земля и Луна'
            : ''
    const gap = !target && d >= 1.5 && d < 1.86
    const state = [
      title,
      paused,
      !!target,
      d >= LIMIT,
      d >= 0.78,
      d >= 1.5,
      gap,
      nav.outside,
      view.zoom > 1,
    ].join()
    if (state !== this.last) {
      this.last = state
      this.caption.textContent = title
      this.note.hidden = !!target || d < 2.25
      document.getElementById('moon-distance')!.hidden = !gap
      document.getElementById('to-gap')!.hidden =
        !!target || d < 0.78 || d >= 1.5
      document.getElementById('to-earth')!.hidden =
        !nav.outside && view.zoom <= 1
      document.getElementById('to-system')!.hidden =
        d >= LIMIT || !!target || view.zoom > 1
      document.getElementById('to-pair')!.hidden =
        !!target || d >= 0.78 || view.zoom > 1
      document.getElementById('from-body')!.hidden = !target
      const pause = document.getElementById('pause-space')!
      pause.hidden = view.zoom > 1
      pause.setAttribute('aria-pressed', String(paused))
      pause.title = paused ? 'Продолжить движение' : 'Остановить движение'
      pause.setAttribute('aria-label', pause.title)
    }
    // Place labels in free screen space, with priority for Earth and the Moon.
    const used: Point[] = []
    for (const line of this.lines.values())
      if (line.style.display !== 'none') line.style.display = 'none'
    if (gap) {
      const a = targets.find((t) => t.id === 'earth'),
        b = targets.find((t) => t.id === 'moon')
      if (a && b) {
        const line = this.lines.get('moon')!
        const length = Math.hypot(b.x - a.x, b.y - a.y)
        this.connect(line, a, [b.x, b.y], b.r + 3)
        line.style.strokeDasharray = '2 ' + Math.max(1, length / 30 - 2)
      }
    }
    const shown = new Set<BodyId>()
    for (const t of targets.sort((a, b) => priority(b) - priority(a))) {
      if (t.id === 'earth' && d < 0.22) continue
      if (t.x < 0 || t.x > view.width || t.y < 0 || t.y > view.height) continue
      const r = t.r
      const candidates: Point[] = [
        [t.x, t.y + r + 20],
        [t.x, t.y - r - 20],
        [t.x + r + 46, t.y],
        [t.x - r - 46, t.y],
        [t.x + r + 39, t.y + r + 22],
        [t.x - r - 39, t.y - r - 22],
        [t.x - r - 39, t.y + r + 22],
        [t.x + r + 39, t.y - r - 22],
      ]
      // On phones crowded inner orbits need a leader to a free label slot.
      for (const length of [68, 96, 128, 158]) {
        for (let i = 0; i < 12; i++) {
          const a = (i * Math.PI) / 6
          candidates.push([
            t.x + length * Math.cos(a),
            t.y + length * Math.sin(a),
          ])
        }
      }
      const point = candidates.find(([x, y]) => {
        if (x < 45 || x > view.width - 45 || y < 81 || y > view.height - 90)
          return false
        if (gap && x < 325 && y < 155) return false
        if (used.some(([a, b]) => Math.abs(a - x) < 88 && Math.abs(b - y) < 44))
          return false
        return !targets.some(
          (o) =>
            Math.abs(o.x - x) < 43 + o.r * (rings(o.id) ? 1.8 : 1) &&
            Math.abs(o.y - y) < 19 + o.r,
        )
      })
      if (!point) continue
      if (candidates.indexOf(point) >= 4 && !gap) {
        const line = this.lines.get(t.id)!
        line.style.strokeDasharray = ''
        this.connect(line, t, point, Math.abs(point[1] - t.y) < 18 ? 38 : 15)
      }
      shown.add(t.id)
      used.push(point)
      const button = this.buttons.get(t.id)!
      button.style.transform =
        'translate(' +
        Math.round(point[0] - 44) +
        'px,' +
        Math.round(point[1] - 22) +
        'px)'
    }
    for (const [id, button] of this.buttons) {
      if (button.hidden === shown.has(id)) button.hidden = !shown.has(id)
    }
  }
  private connect(
    line: SVGLineElement,
    a: Target,
    [x, y]: Point,
    padding: number,
  ) {
    const len = Math.hypot(x - a.x, y - a.y)
    const dx = (x - a.x) / len,
      dy = (y - a.y) / len
    line.x1.baseVal.value = a.x + dx * (a.r + 3)
    line.y1.baseVal.value = a.y + dy * (a.r + 3)
    line.x2.baseVal.value = x - dx * padding
    line.y2.baseVal.value = y - dy * padding
    line.style.display = ''
  }
}

function priority(t: Target) {
  return t.id === 'earth' ? 3 : t.id === 'moon' ? 2 : t.id === 'sun' ? 1 : 0
}
