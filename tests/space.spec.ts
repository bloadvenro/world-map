import { test, expect, type Page } from '@playwright/test'
import names from '../src/bodies.json' with { type: 'json' }
import {
  families,
  planetIds,
  hasFamily,
  bodyIds,
  radiiKm,
  type BodyId,
} from '../src/space/catalog'
import { layout } from '../src/space/layout'
import { Navigation, LIMIT, KUIPER } from '../src/space/navigation'
import type { GlobeView } from '../src/globe'

// Chromium on a headless Linux host may have no hardware GL context. Exercise
// the shaders here, and keep Canvas coverage in the original atlas suite.
test.use({
  launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  viewport: { width: 960, height: 640 },
  contextOptions: { reducedMotion: 'reduce' },
})

const errors = new Map<Page, string[]>()
test.beforeEach(async ({ page }) => {
  const failures: string[] = []
  errors.set(page, failures)
  page.on('pageerror', (e) => failures.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') failures.push(m.text())
  })
  await page.goto('./?view=map')
  await expect(page.locator('#map')).toHaveAccessibleDescription('Масштаб 1×')
})
test.afterEach(async ({ page }) => {
  expect(errors.get(page)).toEqual([])
  errors.delete(page)
})

async function openGlobe(page: Page) {
  await page.getByRole('button', { name: 'Глобус', exact: true }).click()
  await expect(page.locator('#space')).toBeVisible()
  await expect(page.locator('#space-ui')).toBeVisible()
}
async function observeAudio(page: Page) {
  await page.addInitScript(() => {
    const Native = window.Audio
    window.Audio = class extends Native {
      constructor() {
        super()
        this.addEventListener(
          'playing',
          () =>
            (document.body.dataset.track = this.currentSrc
              .split('/')
              .slice(-2)
              .join('/')),
        )
      }
    }
  })
}

test('the bare path redirects with its query and opens the entire system at maximum distance', async ({
  page,
  context,
}) => {
  const root = new URL('./', page.url()).href
  const bare = root.slice(0, -1)
  for (const query of [
    '',
    '?view=system',
    '?view=system&compare=mercury%2Cpluto',
  ]) {
    const response = await page.request.get(bare + query, { maxRedirects: 0 })
    expect([301, 308]).toContain(response.status())
    expect(new URL(response.headers().location, bare).href).toBe(root + query)
  }
  const wide = async () => {
    await expect(page.locator('#space-title')).toHaveText('Солнечная система')
    await expect(page.locator('#space-subtitle')).toContainText(
      'поясом Койпера',
    )
    await expect(page.locator('#orbit-labels button:visible')).toHaveCount(12)
    for (const id of ['pluto', 'haumea', 'makemake']) {
      await expect(page.locator('[data-body=' + id + ']')).toBeInViewport()
    }
  }
  await page.goto(bare)
  await expect(page).toHaveURL(root)
  await wide()
  const pluto = page.locator('[data-body=pluto]')
  const original = await pluto.boundingBox()
  await page.mouse.move(120, 120)
  await page.mouse.wheel(0, 350)
  await wide()
  expect(await pluto.boundingBox()).toEqual(original)
  await page.locator('#to-system').click()
  await expect(pluto).toBeHidden()
  await page.reload()
  await wide()
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.goto(bare + '?view=system')
  await expect(page).toHaveURL(root + '?view=system')
  await wide()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await context.setOffline(true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await wide()
  await page.locator('[data-body=pluto]').click()
  await expect(page.locator('[data-body=charon]')).toBeVisible()
  await page.locator('#from-body').click()
  await wide()
  await page.locator('button[value=map]').click()
  await openGlobe(page)
  await expect(page.locator('#space-title')).toHaveText('')
})

test('cold offline visit to every family, moon, planet and dwarf with local narration', async ({
  page,
  context,
}) => {
  test.setTimeout(150000)
  page.setDefaultTimeout(8000)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await observeAudio(page)
  await context.setOffline(true)
  await page.reload()
  await openGlobe(page)
  const title = page.locator('#space-title')
  const back = page.locator('#from-body')
  const seen = new Set<BodyId>()
  const visit = async (id: BodyId) => {
    // Already played tracks can be served by Chrome's in-memory audio cache.
    await page.locator('body').evaluate((el) => delete el.dataset.track)
    const [track] = await Promise.all([
      seen.has(id)
        ? undefined
        : page.waitForResponse((r) =>
            r.url().endsWith('/space-voice/' + id + '.mp3'),
          ),
      page.locator('[data-body=' + id + ']').click(),
    ])
    if (!seen.has(id)) expect(track?.fromServiceWorker()).toBe(true)
    await expect(page.locator('body')).toHaveAttribute(
      'data-track',
      'space-voice/' + id + '.mp3',
    )
    seen.add(id)
  }
  const closeUp = async (id: BodyId) => {
    await visit(id)
    await expect(title).toHaveText(names[id])
    await expect(page.locator('#orbit-labels button:visible')).toHaveCount(0)
    await back.click()
  }
  await page.locator('#to-pair').click()
  await expect(title).toHaveText('Земля и Луна')
  await page.locator('#to-gap').click()
  await expect(page.locator('#moon-distance')).toBeVisible()
  await closeUp('moon')
  await page.locator('#to-system').click()
  await expect(title).toHaveText('Солнечная система')
  await closeUp('sun')
  for (const id of planetIds) {
    if (id === 'pluto') await page.locator('#to-belt').click()
    if (hasFamily(id)) {
      await visit(id)
      await expect(title).toHaveText(
        id === 'earth' ? 'Земля и Луна' : names[id],
      )
      await expect(page.locator('#orbit-labels button:visible')).toHaveCount(
        families[id].length + 1,
      )
      for (const child of families[id]) await closeUp(child)
      if (id !== 'earth') await closeUp(id)
      await back.click()
    } else await closeUp(id)
  }
  expect([...seen].sort()).toEqual(Object.keys(names).sort())
  await page.locator('#to-system').click()
  await visit('earth')
  await visit('earth')
  await expect(page.locator('#map')).toHaveAccessibleDescription('Масштаб 1×')
  await page.mouse.click(413, 198)
  await expect(page.locator('#chosen-name')).toHaveText('Алжир')
  await expect(page.locator('body')).toHaveAttribute(
    'data-track',
    'voice/dz.mp3',
  )
})

test('wheel crosses scales, rotating the system preserves the selectable planets, Home restores Earth', async ({
  page,
}) => {
  await openGlobe(page)
  const map = page.locator('#map')
  await page.mouse.move(470, 320)
  await page.mouse.wheel(0, 445)
  await expect(page.locator('[data-body=moon]')).toBeVisible()
  await page.mouse.wheel(0, 2000)
  await expect(page.locator('#orbit-labels button:visible')).toHaveCount(9)
  await expect(page.locator('#space-note')).toBeVisible()
  const saturn = page.locator('[data-body=saturn]')
  const original = await saturn.boundingBox()
  await map.press('ArrowLeft')
  await expect.poll(() => saturn.boundingBox()).not.toEqual(original)
  await saturn.press('Enter')
  await expect(page.locator('#space-title')).toHaveText('Сатурн')
  await page.mouse.wheel(0, 1400)
  await expect(saturn).toBeVisible()
  await map.press('Home')
  await expect(page.locator('#orbit-labels button:visible')).toHaveCount(0)
  await expect(map).toHaveAccessibleDescription('Масштаб 1×')
  await page.mouse.wheel(0, -4000)
  await expect(map).toHaveAccessibleDescription('Масштаб 340×')
  await page.locator('#to-earth').click()
  await expect(map).toHaveAccessibleDescription('Масштаб 1×')
})

test('GPU geography, context recovery, map and quiz round trip', async ({
  page,
}) => {
  await openGlobe(page)
  const space = page.locator('#space')
  await page.locator('#keyboard-country').selectOption('fj')
  await page.mouse.move(480, 320)
  await page.mouse.wheel(0, -4000)
  await expect(page.locator('#map')).toHaveAccessibleDescription('Масштаб 340×')
  await page.locator('#dismiss').click()
  await page.mouse.click(480, 320)
  await expect(page.locator('#chosen-name')).toHaveText('Фиджи')
  await space.evaluate((el: HTMLCanvasElement) => {
    const ext = el.getContext('webgl2')!.getExtension('WEBGL_lose_context')!
    Object.assign(window, { restore: () => ext.restoreContext() })
    ext.loseContext()
  })
  await expect(space).toBeHidden()
  await page.evaluate(() =>
    (window as Window & { restore: () => void }).restore(),
  )
  await expect(space).toBeVisible()
  await expect(page.locator('#chosen-name')).toHaveText('Фиджи')
  await page.locator('#dismiss').click()
  await page.locator('#to-earth').click()
  await page.locator('#to-system').click()
  await page.locator('button[value=quiz]').click()
  await expect(space).toBeHidden()
  await expect(page.locator('#space-ui')).toBeHidden()
  await page.locator('button[value=map]').click()
  await expect(page.locator('#map')).toHaveAccessibleDescription('Масштаб 1×')
  await openGlobe(page)
  await expect(page.locator('#space-title')).toHaveText('')
})

test.describe('tablet gestures', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  })
  test('pinch out of geography to the complete system, reorient, visit and return', async ({
    page,
    context,
  }) => {
    await openGlobe(page)
    const cdp = await context.newCDPSession(page)
    const pair = (r: number) => [
      { x: 195 - r, y: 422, id: 1 },
      { x: 195 + r, y: 422, id: 2 },
    ]
    const pinch = async (a: number, b: number) => {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: pair(a),
      })
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: pair(b),
      })
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      })
    }
    await pinch(10, 110)
    await expect(page.locator('#map')).toHaveAccessibleDescription(
      'Масштаб 11×',
    )
    for (let i = 0; i < 3; i++) await pinch(110, 10)
    const labels = page.locator('#orbit-labels button:visible')
    await expect(labels).toHaveCount(9)
    const boxes = await labels.evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().toJSON()),
    )
    for (const [i, a] of boxes.entries()) {
      expect(a.height).toBeGreaterThanOrEqual(44)
      for (const b of boxes.slice(i + 1))
        expect(
          a.bottom <= b.top ||
            b.bottom <= a.top ||
            a.right <= b.left ||
            b.right <= a.left,
        ).toBe(true)
    }
    await page.setViewportSize({ width: 1024, height: 700 })
    await expect(labels).toHaveCount(9)
    await page.locator('[data-body=mars]').tap()
    await expect(page.locator('#space-title')).toHaveText('Марс')
    await page.locator('#to-earth').tap()
    await expect(page.locator('#map')).toHaveAccessibleDescription('Масштаб 1×')
    await expect(page.locator('#selection')).toBeHidden()
  })
})

test('interrupting a flight stops it and manual pause survives navigation', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openGlobe(page)
  await page.locator('#pause-space').click()
  await page.locator('#to-system').click()
  await expect(page.locator('#to-earth')).toBeVisible()
  await page.mouse.click(150, 350)
  await expect(page.locator('#to-system')).toBeVisible()
  await expect(page.locator('#selection')).toBeHidden()
  await page.locator('#to-system').click()
  await expect(page.locator('#to-system')).toBeHidden({ timeout: 10000 })
  await expect(page.locator('#pause-space')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  const saturn = page.locator('[data-body=saturn]')
  const box = await saturn.boundingBox()
  await page.locator('#pause-space').click()
  await expect
    .poll(() => saturn.boundingBox(), { timeout: 3500 })
    .not.toEqual(box)
})

test('the globe rotates only when left alone, country selection locks the view', async ({
  page,
}) => {
  await openGlobe(page)
  const pause = page.locator('#pause-space')
  await expect(pause).toHaveAttribute('aria-pressed', 'true')
  const sample = () =>
    page.screenshot({ clip: { x: 285, y: 184, width: 380, height: 262 } })
  const start = await sample()
  await pause.click()
  await expect.poll(async () => (await sample()).equals(start)).toBe(false)
  await page.locator('#keyboard-country').selectOption('br')
  await expect(page.locator('#chosen-name')).toHaveText('Бразилия')
  const locked = await sample()
  // Beyond the four-second idle delay the selection must still hold the view.
  await page.waitForTimeout(4300)
  expect((await sample()).equals(locked)).toBe(true)
  await page.locator('#dismiss').click()
  await page.mouse.click(480, 320)
  await expect(page.locator('#chosen-name')).toHaveText('Бразилия')
})

test('solar, Kuiper and satellite views preserve size order, including during flights', () => {
  const view = { width: 1024, height: 768, zoom: 1 } as GlobeView
  const base = { x: 0, y: 0, yaw: 0, tilt: 0, scale: 1 }
  const nav = {
    distance: 0,
    base,
    local: { ...base },
    detail: { ...base },
    sunScale: 5,
    time: 0,
  } as Navigation
  const check = () => {
    const discs = layout(view, nav).discs
    const ids = Array.from(discs.keys())
    const expected = ids.slice().sort((a, b) => radiiKm[a] - radiiKm[b])
    const actual = ids.sort(
      (a, b) => discs.get(a)!.radius - discs.get(b)!.radius,
    )
    expect(actual).toEqual(expected)
    for (let i = 1; i < actual.length; i++) {
      expect(discs.get(actual[i])!.radius).toBeGreaterThan(
        discs.get(actual[i - 1])!.radius,
      )
    }
    return actual
  }
  for (let i = 0; i <= 42; i++) {
    nav.distance = i / 10
    check()
  }
  for (const scale of [80, 1.1, 1, 0.88, 0.8, KUIPER]) {
    nav.base.scale = scale
    check()
  }
  expect(check()).toEqual([
    'makemake',
    'haumea',
    'pluto',
    'mercury',
    'mars',
    'venus',
    'earth',
    'neptune',
    'uranus',
    'saturn',
    'jupiter',
    'sun',
  ])
  for (const id of planetIds) {
    if (!hasFamily(id)) continue
    nav.family = id
    for (const t of [0, 0.2, 0.45, 0.47, 0.6, 0.85, 1]) {
      nav.familyProgress = t
      check()
    }
    expect(check()).toHaveLength(families[id].length + 1)
    for (const child of families[id]) {
      nav.target = child
      for (const t of [0, 0.4, 0.8, 1]) {
        nav.approach = t
        check()
      }
      nav.target = undefined
    }
  }
  expect(radiiKm.umbriel).toBeGreaterThan(radiiKm.ariel)
  expect(radiiKm.iapetus).toBeGreaterThan(radiiKm.dione)
  expect(radiiKm.ganymede).toBeGreaterThan(radiiKm.titan)
  expect(radiiKm.titan).toBeGreaterThan(radiiKm.mercury)
  expect(radiiKm.callisto).toBeLessThan(radiiKm.mercury)
})

test('all 595 pairs share a km scale without overlap or a minimum disc size', () => {
  expect(new Set(Object.keys(radiiKm))).toEqual(new Set(bodyIds))
  const nav = {} as Navigation
  for (const [width, height] of [
    [1280, 800],
    [768, 1024],
    [390, 844],
    [320, 568],
    [844, 390],
  ]) {
    const view = { width, height, zoom: 1 } as GlobeView
    const short = Math.min(width, height)
    let total = 0,
      worst = 0,
      gap = Infinity
    for (const [i, a] of bodyIds.entries()) {
      for (const b of bodyIds.slice(i + 1)) {
        nav.comparison = { elapsed: 10, paused: false, pair: [a, b] }
        const { discs } = layout(view, nav)
        const x = discs.get(a)!,
          y = discs.get(b)!
        worst = Math.max(
          worst,
          Math.abs(((x.radius / y.radius) * radiiKm[b]) / radiiKm[a] - 1),
        )
        gap = Math.min(
          gap,
          x.position.distanceTo(y.position) - x.radius - y.radius,
        )
        for (const disc of [x, y]) {
          gap = Math.min(
            gap,
            width / short / 2 - Math.abs(disc.position.x) - disc.radius,
            height / short / 2 - Math.abs(disc.position.y) - disc.radius,
          )
        }
        total++
      }
    }
    expect(total).toBe(595)
    expect(worst).toBeLessThan(1e-12)
    expect(gap).toBeGreaterThan(0)
  }
})

test('overview uses a five-to-one diameter ratio, comparison uses physical radii throughout', () => {
  const c = { x: 0, y: 0, yaw: 0, tilt: 0, scale: 1 }
  const nav = { distance: LIMIT, base: c, sunScale: 5, time: 0 } as Navigation
  expect(new Set(bodyIds)).toEqual(new Set(Object.keys(names)))
  expect(Object.values(families).flat().length).toBe(23)
  for (const [width, height] of [
    [1600, 1080],
    [390, 844],
    [800, 800],
    [768, 1024],
    [820, 1180],
    [320, 568],
    [1024, 700],
  ]) {
    const view = { width, height, zoom: 1 } as GlobeView
    nav.comparison = undefined
    const { discs } = layout(view, nav)
    expect(discs.size).toBe(9)
    const sun = discs.get('sun')!
    expect(sun.radius / discs.get('jupiter')!.radius).toBeCloseTo(5)
    expect(sun.radius / discs.get('earth')!.radius).toBeCloseTo(20)
    if (width === 1600) expect(Math.round(sun.radius * height * 2)).toBe(286)
    for (let i = 0; i <= 100; i++) {
      nav.comparison = { elapsed: i / 10, paused: false }
      const items = layout(view, nav).discs
      const earth = items.get('earth')!
      if (i === 100) {
        const y = height / 2 - earth.position.y * Math.min(width, height)
        expect(y).toBeLessThan(height - 140)
      }
      for (const [id, disc] of items) {
        expect(disc.radius / earth.radius).toBeCloseTo(
          radiiKm[id] / radiiKm.earth,
        )
        for (const other of items.values())
          if (other !== disc) {
            expect(other.position.distanceTo(disc.position)).toBeGreaterThan(
              other.radius + disc.radius,
            )
          }
      }
    }
  }
})

test('offline pair pickers support a direct link, tiny bodies, swapping and returning to a moon', async ({
  page,
  context,
}) => {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await observeAudio(page)
  await context.setOffline(true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./?view=system&compare=mercury,pluto')
  const pickers = page.locator('#size-pair select')
  const first = pickers.first(),
    second = pickers.last()
  const hint = page.locator('#compare-hint')
  const back = page.locator('#from-body')
  await expect(first).toHaveValue('mercury')
  await expect(second).toHaveValue('pluto')
  for (const picker of [first, second]) {
    expect((await picker.locator('option').allTextContents()).sort()).toEqual(
      Object.values(names).sort(),
    )
  }
  await expect(hint).toContainText('Меркурий шире примерно в 2,05 раза')
  await first.selectOption('pluto')
  await expect(second).toHaveValue('mercury')
  await first.selectOption('ganymede')
  await expect(hint).toContainText('Ганимед шире')
  await expect(page.locator('body')).toHaveAttribute(
    'data-track',
    'space-voice/ganymede.mp3',
  )
  await first.selectOption('sun')
  await second.selectOption('deimos')
  await expect(page.locator('#small-locator')).toBeVisible()
  await expect(page.locator('#size-pair')).toContainText('меньше пикселя')
  await page.setViewportSize({ width: 915, height: 412 })
  await expect
    .poll(async () => {
      const a = await first.boundingBox(),
        b = await second.boundingBox()
      return !!a && !!b && a.x + a.width < b.x && b.x + b.width < 915
    })
    .toBe(true)
  await page.setViewportSize({ width: 1024, height: 700 })
  await page.locator('#compare').click()
  await expect(page.locator('#earth-locator')).toBeVisible()
  await page.locator('[data-body=earth]').click()
  await expect(page.locator('#size-row')).toBeVisible()
  await page.locator('#choose-pair').click()
  await expect(first).toHaveValue('mercury')
  await expect(page.locator('#size-row')).toBeHidden()
  await back.click()
  await page.locator('[data-body=saturn]').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect
    .poll(async () => {
      const note = await page.locator('#space-note').boundingBox()
      const controls = await page.locator('#space-controls').boundingBox()
      return !!note && !!controls && note.y + note.height < controls.y
    })
    .toBe(true)
  await page.locator('[data-body=titan]').click()
  await page.locator('#choose-pair').click()
  await expect(first).toHaveValue('titan')
  await expect(second).toHaveValue('saturn')
  await second.selectOption('mercury')
  await expect(hint).toContainText('Титан шире')
  await back.click()
  await expect(page.locator('#space-title')).toHaveText('Титан')
  await page.goto('./?view=system&compare=sun,sun')
  await expect(page.locator('#space-title')).toHaveText('Солнечная система')
  await expect(first).toBeHidden()
})

test('comparison rulers, diagnostics and return to the same panned overview', async ({
  page,
}) => {
  await page.goto('./?view=system&debug=1')
  const panel = page.locator('#space-debug')
  await expect(panel).toBeVisible()
  await expect(panel.locator('output')).toContainText('WebGL 2')
  await panel.locator('input').fill('4')
  await expect(panel.locator('b')).toHaveText('4×')
  await page.keyboard.press('F3')
  await expect(panel).toBeHidden()
  const label = page.locator('[data-body=sun]')
  const before = await label.boundingBox()
  await page.mouse.move(290, 310)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(350, 340, { steps: 3 })
  await page.mouse.up({ button: 'right' })
  await expect
    .poll(async () => (await label.boundingBox())!.x)
    .toBeCloseTo(before!.x + 60, 0)
  const shifted = await label.boundingBox()
  await page.locator('#compare').click()
  await expect(page.locator('#compare-hint')).toBeVisible()
  for (const [name, count] of [
    ['earth', '109'],
    ['jupiter', '10'],
  ]) {
    await page.locator('[data-body=' + name + ']').click()
    await expect(page.locator('#size-row')).toHaveAttribute('data-count', count)
    await expect(page.locator('#compare-hint')).toContainText(count)
  }
  await page.locator('#replay').click()
  await expect(page.locator('#size-row')).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(page.locator('#compare')).toBeVisible()
  expect(await label.boundingBox()).toEqual(shifted)
  await page.mouse.move(120, 120)
  await page.mouse.wheel(0, -180)
  await expect
    .poll(async () => (await label.boundingBox())!.x)
    .toBeCloseTo(436 + 60 * Math.exp(0.36), 0)
  await expect(page.locator('#space-title')).toHaveText('Солнечная система')
  await page.locator('#to-system').click()
  await expect(page.locator('#to-belt')).toBeVisible()
})

test('the size tour pauses, plays local narration, accepts a ruler and returns without unpausing the planets', async ({
  page,
  context,
}) => {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await observeAudio(page)
  await context.setOffline(true)
  await page.goto('./?view=system')
  await expect(page.locator('#compare')).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const playing = (part: string) =>
    expect(page.locator('body')).toHaveAttribute(
      'data-track',
      'space-voice/compare-' + part + '.mp3',
      { timeout: 13000 },
    )
  const pause = page.locator('#pause-space')
  await page.locator('#compare').click()
  await playing('earth')
  await pause.click()
  await expect(pause).toHaveAttribute('aria-pressed', 'true')
  const earth = page.locator('[data-body=earth]')
  const frozen = await earth.boundingBox()
  await page.waitForTimeout(350)
  expect(await earth.boundingBox()).toEqual(frozen)
  await pause.click()
  await playing('jupiter')
  await expect(page.locator('#compare-hint')).toBeVisible({ timeout: 20000 })
  await playing('sun')
  await page.locator('[data-body=jupiter]').click()
  await playing('giants')
  await expect(page.locator('#size-row')).toHaveAttribute('data-count', '10')
  await page.locator('#replay').click()
  await playing('earth')
  await page.locator('#from-body').click()
  await expect(pause).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#compare')).toBeVisible()
})

test('two fingers pan a tablet view and a centred pinch preserves the direction of view', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('./?view=system')
  const sun = page.locator('[data-body=sun]')
  await expect(sun).toBeVisible()
  const cdp = await context.newCDPSession(page)
  const gesture = async (
    x: number,
    r: number,
    type: 'touchStart' | 'touchMove' | 'touchEnd',
  ) => {
    await cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        type === 'touchEnd'
          ? []
          : [
              { x: x - r, y: 380, id: 1 },
              { x: x + r, y: 380, id: 2 },
            ],
    })
  }
  const before = (await sun.boundingBox())!
  await gesture(512, 100, 'touchStart')
  await gesture(552, 100, 'touchMove')
  await gesture(552, 100, 'touchEnd')
  await expect
    .poll(async () => (await sun.boundingBox())!.x)
    .toBeCloseTo(before.x + 40, 0)
  await gesture(510, 100, 'touchStart')
  await gesture(510, 125, 'touchMove')
  await gesture(510, 125, 'touchEnd')
  await expect
    .poll(async () => (await sun.boundingBox())!.x)
    .toBeCloseTo(before.x + 50, 0)
  await expect(page.locator('#space-title')).toHaveText('Солнечная система')
})
