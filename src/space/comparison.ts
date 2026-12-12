import type { GlobeView } from '../globe'
import type { Target } from './overlay'
import { COMPARE_DURATION, reduced, type Navigation } from './navigation'
import { radiiKm } from './catalog'

// Sample the actual rendered planet once when its ruler opens. Repeating a
// small canvas avoids an extra hundred sphere draws or a long texture download.
export class ComparisonRow {
  private row = document.getElementById('size-row') as HTMLCanvasElement
  private hint = document.getElementById('compare-hint')!
  private location = document.getElementById('earth-locator')!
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
    const key = [complete, id, view.width, view.height].join()
    if (key === this.last) return
    this.last = key
    this.location.hidden = !complete
    if (complete) {
      const earth = targets.find((t) => t.id === 'earth')!
      this.location.style.transform =
        'translate(' + (earth.x - 11) + 'px,' + (earth.y - 11) + 'px)'
    }
    this.hint.hidden = !complete
    this.row.hidden = !id || !complete
    if (!complete) return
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
