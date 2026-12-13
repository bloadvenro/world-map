import names from '../bodies.json'
import type { GlobeView } from '../globe'
import type { Point } from '../atlas'
import {
  type BodyId,
  type Navigation,
  LIMIT,
  COMPARE_DURATION,
  reduced,
  smooth,
} from './navigation'
import { bodyIds, rings, families } from './catalog'
import { ComparisonRow } from './comparison'

export interface Target {
  id: BodyId
  x: number
  y: number
  r: number
  depth: number
}

const el = (id: string) => document.getElementById(id)!
const slots: Point[] = []
for (const length of [68, 96, 128, 158, 194, 234, 280]) {
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6
    slots.push([length * Math.cos(a), length * Math.sin(a)])
  }
}
const priority = (t: Target) =>
  t.id === 'earth' ? 3 : t.id === 'moon' ? 2 : t.id === 'sun' ? 1 : 0
export class Overlay {
  private targets: Target[] = []
  closeUp?: Target
  private row = new ComparisonRow()
  private buttons = new Map<BodyId, HTMLButtonElement>()
  private lines = new Map<BodyId, SVGLineElement>()
  private anchors = new Map<BodyId, { index: number; point: Point }>()
  private scene = ''
  private last = ''
  constructor() {
    for (const id of bodyIds) {
      const line = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'line',
      )
      el('guides').append(line)
      this.lines.set(id, line)
      const button = document.createElement('button')
      button.dataset.body = id
      button.textContent = names[id]
      button.hidden = true
      this.buttons.set(id, button)
      el('orbit-labels').append(button)
    }
  }
  onCloseUp([x, y]: Point) {
    const body = this.closeUp
    return body && Math.hypot(x - body.x, y - body.y) <= body.r
  }
  hit([x, y]: Point) {
    const hits = this.targets.filter(
      (t) => Math.hypot(t.x - x, t.y - y) <= Math.max(22, t.r),
    )
    return hits.sort((a, b) => b.depth - a.depth).map((t) => t.id)
  }
  private controls(nav: Navigation, view: GlobeView) {
    const { distance: d, target, family, comparison } = nav
    const paused = comparison?.paused ?? nav.paused
    const title = comparison
      ? 'Размеры'
      : target
        ? names[target]
        : family
          ? family === 'earth'
            ? 'Земля и Луна'
            : names[family]
          : d >= 3.3
            ? 'Солнечная система'
            : d >= 2.25
              ? 'Земля и Солнце'
              : d > 0.23
                ? 'Земля и Луна'
                : ''
    const gap = !nav.canGoBack && d >= 1.5 && d < 1.86
    const complete = comparison?.elapsed === COMPARE_DURATION
    const pair = !!comparison?.pair
    const state = [
      title,
      paused,
      target,
      family,
      !!comparison,
      pair,
      nav.flying,
      complete,
      d >= LIMIT,
      d >= 0.78,
      d >= 1.5,
      d >= 2.25,
      gap,
      nav.custom,
      nav.belt,
      nav.outside,
      view.zoom > 1,
    ].join()
    if (this.last === state) return gap
    this.last = state
    el('space-title').textContent = title
    const sub = el('space-subtitle')
    const count = family ? families[family].length : 0
    const wide = nav.belt && !nav.canGoBack
    sub.textContent = comparison
      ? pair
        ? 'Средние диаметры'
        : 'В одном масштабе'
      : family && !target && count > 1
        ? 'Спутники на карте · ' + count
        : wide
          ? 'С поясом Койпера'
          : ''
    sub.hidden = !sub.textContent
    el('space-note').hidden = !!target || !!comparison || d < 2.25
    el('moon-distance').hidden = !gap
    el('to-gap').hidden = nav.canGoBack || d < 0.78 || d >= 1.5
    el('to-earth').hidden = !!comparison || (!nav.outside && view.zoom <= 1)
    el('to-system').hidden =
      !!comparison || (!nav.custom && !nav.canGoBack) || view.zoom > 1
    el('to-system').querySelector('span')!.textContent = wide
      ? 'К планетам'
      : 'Солнечная система'
    el('to-pair').hidden = nav.canGoBack || d >= 0.78 || view.zoom > 1
    el('from-body').hidden = !nav.canGoBack
    el('to-belt').hidden = nav.canGoBack || nav.custom
    el('compare').hidden = !pair && (nav.canGoBack || d < 2.25)
    el('compare').querySelector('span')!.textContent = pair
      ? 'Земля, Юпитер и Солнце'
      : 'Сравнить размеры'
    const choose = el('choose-pair')
    choose.hidden = nav.flying || pair || !(comparison || family || target)
    choose.querySelector('span')!.textContent = comparison
      ? 'Выбрать пару'
      : 'Сравнить размеры'
    el('replay').hidden = !comparison || pair
    const pause = el('pause-space')
    pause.hidden = view.zoom > 1 || complete
    pause.setAttribute('aria-pressed', String(paused))
    pause.title = paused ? 'Продолжить движение' : 'Остановить движение'
    pause.setAttribute('aria-label', pause.title)
    return gap
  }
  draw(
    targets: Target[],
    nav: Navigation,
    view: GlobeView,
    canvas: HTMLCanvasElement,
  ) {
    const gap = this.controls(nav, view)
    const scene = nav.comparison
      ? 'comparison'
      : (nav.target ?? nav.family ?? (nav.belt ? 'belt' : 'system'))
    if (this.scene !== scene) {
      this.anchors.clear()
      this.scene = scene
    }
    this.row.draw(targets, nav, view, canvas)
    if (nav.flying && (nav.family || nav.target)) targets = []
    this.targets = targets
    if (nav.comparison?.pair) targets = []
    const used: Point[] = []
    const guides = new Set<BodyId>()
    if (gap) {
      const a = targets.find((t) => t.id === 'earth'),
        b = targets.find((t) => t.id === 'moon')
      if (a && b) {
        const line = this.lines.get('moon')!
        const length = Math.hypot(b.x - a.x, b.y - a.y)
        this.connect(line, a, [b.x, b.y], b.r + 3)
        line.style.strokeDasharray = '2 ' + Math.max(1, length / 30 - 2)
        guides.add('moon')
      }
    }
    const shown = new Set<BodyId>()
    const margin =
      view.height < 500
        ? 67
        : nav.comparison
          ? 123
          : view.width <= 1100 && nav.distance >= 2.25
            ? 108
            : 89
    for (const t of targets.sort((a, b) => priority(b) - priority(a))) {
      if (t.id === 'earth' && nav.distance < 0.22 && !nav.comparison) continue
      if (t.x < 0 || t.x > view.width || t.y < 0 || t.y > view.height) continue
      const r = t.r
      const spacing = nav.comparison || gap ? 0 : 8 * (1 - smooth(3.5, 6, r))
      const options: Point[] = [
        [0, r + 23 + spacing],
        [0, -r - 23 - spacing],
        [r + 46 + spacing, 0],
        [-r - 46 - spacing, 0],
        [r + 39, r + 22],
        [-r - 39, -r - 22],
        [-r - 39, r + 22],
        [r + 39, -r - 22],
      ]
      const previous = this.anchors.get(t.id)
      const offset = (i: number) => (i < 8 ? options[i] : slots[i - 8])
      const fits = (index: number) => {
        const [dx, dy] = offset(index)
        const x = t.x + dx,
          y = t.y + dy
        if (x < 45 || x > view.width - 45 || y < 79 || y > view.height - margin)
          return false
        if (gap && x < 325 && y < 155) return false
        if (used.some(([a, b]) => Math.abs(a - x) < 89 && Math.abs(b - y) < 46))
          return false
        return !targets.some((o) => {
          const dx = Math.max(0, Math.abs(o.x - x) - 42),
            dy = Math.max(0, Math.abs(o.y - y) - 17)
          return dx * dx + dy * dy < (o.r * (rings(o.id) ? 1.48 : 1)) ** 2
        })
      }
      // Keep a valid slot even when a slightly nearer one becomes available.
      let index = previous?.index ?? 0
      if (!fits(index)) {
        index = 0
        while (index < 8 + slots.length && !fits(index)) index++
        if (index === 8 + slots.length) continue
      }
      const [dx, dy] = offset(index)
      const point: Point = [t.x + dx, t.y + dy]
      if ((index >= 4 || spacing > 0) && !gap) {
        const line = this.lines.get(t.id)!
        line.style.strokeDasharray = ''
        this.connect(line, t, point, Math.abs(dy) < 18 ? 38 : 15)
        guides.add(t.id)
      }
      shown.add(t.id)
      used.push(point)
      const button = this.buttons.get(t.id)!
      if (previous && index !== previous.index && !reduced()) {
        button.animate(
          [
            {
              translate:
                previous.point[0] -
                point[0] +
                'px ' +
                (previous.point[1] - point[1]) +
                'px',
            },
            { translate: '0 0' },
          ],
          { duration: 180, easing: 'ease-out' },
        )
      }
      this.anchors.set(t.id, { point, index })
      button.style.transform =
        'translate3d(' + (point[0] - 44) + 'px,' + (point[1] - 22.5) + 'px,0)'
    }
    for (const [id, button] of this.buttons) {
      if (button.hidden === shown.has(id)) button.hidden = !shown.has(id)
      if (button.hidden) this.anchors.delete(id)
      const line = this.lines.get(id)!
      if (!guides.has(id) && line.style.display !== 'none')
        line.style.display = 'none'
    }
  }
  private connect(
    line: SVGLineElement,
    a: Target,
    [x, y]: Point,
    padding: number,
  ) {
    const len = Math.hypot(x - a.x, y - a.y) || 1
    const dx = (x - a.x) / len,
      dy = (y - a.y) / len
    line.x1.baseVal.value = a.x + dx * (a.r + 3)
    line.y1.baseVal.value = a.y + dy * (a.r + 3)
    line.x2.baseVal.value = x - dx * padding
    line.y2.baseVal.value = y - dy * padding
    line.style.display = ''
  }
}
