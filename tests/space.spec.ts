import { test, expect, type Page } from '@playwright/test'
import names from '../src/bodies.json' with { type: 'json' }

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
  await page.goto('./')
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

test('cold offline visit to the Moon, Sun and every planet, including their names', async ({
  page,
  context,
}) => {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await observeAudio(page)
  await context.setOffline(true)
  await page.reload()
  await openGlobe(page)
  const title = page.locator('#space-title')
  await page.locator('#to-pair').click()
  await expect(title).toHaveText('Земля и Луна')
  await page.locator('#to-gap').click()
  await expect(page.locator('#moon-distance')).toBeVisible()
  const visit = async (id: keyof typeof names) => {
    const track = page.waitForResponse((r) =>
      r.url().endsWith('/space-voice/' + id + '.mp3'),
    )
    await page.locator('[data-body=' + id + ']').click()
    expect((await track).fromServiceWorker()).toBe(true)
    await expect(page.locator('body')).toHaveAttribute(
      'data-track',
      'space-voice/' + id + '.mp3',
    )
    if (id === 'earth') return
    await expect(title).toHaveText(names[id])
    await expect(page.locator('#orbit-labels button:visible')).toHaveCount(0)
    await page.locator('#from-body').click()
    await expect(page.locator('[data-body=earth]')).toBeVisible()
  }
  await visit('moon')
  await page.locator('#to-system').click()
  await expect(title).toHaveText('Солнечная система')
  for (const id of Object.keys(names) as (keyof typeof names)[]) {
    if (id !== 'moon' && id !== 'earth') await visit(id)
  }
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
