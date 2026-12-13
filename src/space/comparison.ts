import type { GlobeView } from '../globe'
import names from '../bodies.json'
import type { Target } from './overlay'
import {
  COMPARE_DURATION,
  reduced,
  type BodyPair,
  type Navigation,
} from './navigation'
import {
  families,
  isDwarf,
  planetIds,
  radiiKm,
  type BodyId,
  type Family,
} from './catalog'
import { pairSlots } from './layout'

function fillPicker(select: HTMLSelectElement) {
  function group(label: string, ids: BodyId[]) {
    const section = document.createElement('optgroup')
    section.label = label
    for (const id of ids) section.append(new Option(names[id], id))
    select.append(section)
  }
  select.replaceChildren(new Option(names.sun, 'sun'))
  group(
    'Планеты',
    planetIds.filter((id) => !isDwarf(id)),
  )
  group('Карликовые планеты', planetIds.filter(isDwarf))
  for (const parent of Object.keys(families) as Family[])
    group('Спутники · ' + names[parent], families[parent])
}

function describePair([a, b]: BodyPair) {
  const big = radiiKm[a] > radiiKm[b] ? a : b
  const factor = radiiKm[big] / Math.min(radiiKm[a], radiiKm[b])
  if (factor < 1.005) return 'Диаметры почти одинаковые'
  if (factor < 1.2) {
    const more = ((factor - 1) * 100).toLocaleString('ru-RU', {
      maximumFractionDigits: 1,
    })
    return names[big] + ' шире примерно на ' + more + ' %'
  }
  const amount = Number(factor.toPrecision(3))
  const times = new Intl.PluralRules('ru').select(amount)
  const suffix = times === 'few' || times === 'other' ? ' раза' : ' раз'
  return (
    names[big] + ' шире примерно в ' + amount.toLocaleString('ru-RU') + suffix
  )
}

class PairPanel {
  private panel = document.getElementById('size-pair')!
  private labels = this.panel.querySelectorAll('label')
  private locator = document.getElementById('small-locator')!
  constructor() {
    this.labels.forEach((label) => fillPicker(label.querySelector('select')!))
  }
  draw(pair: BodyPair | undefined, view: GlobeView, targets: Target[]) {
    this.panel.hidden = !pair
    if (!pair) return
    const { radius } = pairSlots(view)
    this.locator.hidden = true
    pair.forEach((id, i) => {
      const label = this.labels[i]
      const { x, y, r } = targets.find((t) => t.id === id)!
      label.style.left = x + 'px'
      label.style.top = y + radius + 10 + 'px'
      label.querySelector('select')!.value = id
      const diameter = (2 * radiiKm[id]).toLocaleString('ru-RU', {
        maximumFractionDigits: radiiKm[id] < 50 ? 1 : 0,
      })
      label.querySelector('span')!.textContent =
        '≈ ' + diameter + ' км' + (r < 0.5 ? ' · меньше пикселя' : '')
      // Mark the position of very small bodies without inflating the disc.
      if (r < 4) {
        this.locator.hidden = false
        this.locator.style.left = x + 'px'
        this.locator.style.top = y + 'px'
      }
    })
  }
}

// Sample the actual rendered planet once when its ruler opens. Repeating a
// small canvas avoids an extra hundred sphere draws or a long texture download.
export class ComparisonRow {
  private row = document.getElementById('size-row') as HTMLCanvasElement
  private hint = document.getElementById('compare-hint')!
  private location = document.getElementById('earth-locator')!
  private panel = new PairPanel()
  private last = ''
  draw(
    targets: Target[],
    nav: Navigation,
    view: GlobeView,
    source: HTMLCanvasElement,
  ) {
    const scene = nav.comparison
    const complete = scene?.elapsed === COMPARE_DURATION
    const id = scene?.ruler
    const pair = scene?.pair
    const key = [complete, id, pair, view.width, view.height].join()
    if (key === this.last) return
    this.last = key
    this.panel.draw(pair, view, targets)
    this.location.hidden = !complete || !!pair
    if (complete && !pair) {
      const earth = targets.find((t) => t.id === 'earth')!
      this.location.style.transform =
        'translate(' + (earth.x - 11) + 'px,' + (earth.y - 11) + 'px)'
    }
    this.hint.hidden = !complete
    this.row.hidden = !id || !complete
    if (!complete) return
    if (pair) {
      this.hint.textContent = describePair(pair)
      return
    }
    this.hint.textContent =
      id === 'earth'
        ? 'От края до края — примерно 109 Земель'
        : id === 'jupiter'
          ? 'От края до края — примерно 10 Юпитеров'
          : 'Нажми на Землю или Юпитер, чтобы сравнить с Солнцем'
    if (!id) return
    const sun = targets.find((t) => t.id === 'sun')!
    const planet = targets.find((t) => t.id === id)!
    const count = Math.round(radiiKm.sun / radiiKm[id])
    const width = sun.r * 2
    const diameter = width / count
    const height = diameter + 8
    const sample = document.createElement('canvas')
    sample.width = sample.height = Math.ceil(diameter * 2)
    const xScale = source.width / view.width,
      yScale = source.height / view.height
    sample
      .getContext('2d')!
      .drawImage(
        source,
        (planet.x - planet.r) * xScale,
        (planet.y - planet.r) * yScale,
        2 * planet.r * xScale,
        2 * planet.r * yScale,
        0,
        0,
        sample.width,
        sample.height,
      )
    const row = this.row
    row.dataset.count = String(count)
    row.width = Math.round(width * 2)
    row.height = Math.round(height * 2)
    Object.assign(row.style, {
      width: width + 'px',
      height: height + 'px',
      left: sun.x - sun.r + 'px',
      top: sun.y - height / 2 + 'px',
    })
    const ctx = row.getContext('2d')!
    ctx.scale(2, 2)
    ctx.fillStyle = 'rgba(4,13,35,.85)'
    ctx.fillRect(0, 0, width, height)
    for (let i = 0; i < count; i++) {
      const x = (i + 0.5) * diameter
      ctx.save()
      ctx.beginPath()
      ctx.arc(x, height / 2, diameter / 2, 0, Math.PI * 2)
      ctx.clip()
      ctx.drawImage(sample, x - diameter / 2, 4, diameter, diameter)
      ctx.restore()
      if (count > 10 && (i + 1) % 10 === 0) {
        ctx.fillStyle = '#b5edff'
        ctx.fillRect((i + 1) * diameter, 0, 1, 3)
      }
    }
    if (!reduced())
      row.animate(
        [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0)' }],
        { duration: id === 'earth' ? 1850 : 1100, easing: 'ease-out' },
      )
  }
}
