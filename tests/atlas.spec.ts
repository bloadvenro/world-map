import { test, expect, type Page } from '@playwright/test'

// This suite checks the fallback renderer's 2D bitmap directly. The WebGL
// scene and its interactions are exercised separately in space.spec.ts.
test.use({ launchOptions: { args: ['--disable-webgl'] } })

async function openMap(page: Page) {
  await page.goto('./?view=map')
  await expect(page.locator('#map')).toHaveAccessibleDescription('Масштаб 1×', {
    timeout: 20000,
  })
}
async function observeAudio(page: Page) {
  await page.addInitScript(() => {
    const AudioElement = window.Audio
    window.Audio = class extends AudioElement {
      constructor(src?: string) {
        super(src)
        const track = () => this.currentSrc.split('/').slice(-2).join('/')
        this.addEventListener('playing', () => {
          document.body.dataset.playing = track()
          document.body.dataset.sequence = [
            document.body.dataset.sequence,
            track(),
          ]
            .filter(Boolean)
            .join(' ')
        })
        this.addEventListener('pause', () => {
          document.body.dataset.paused = track()
        })
        this.addEventListener('ended', () => {
          document.body.dataset.ended = track()
        })
      }
    }
  })
}
test('bare map with country audio, wheel and keyboard zoom', async ({
  page,
}) => {
  await observeAudio(page)
  await openMap(page)
  await expect(
    page.locator('.brand, .actions, #hint, #zoom, #reset, #sound, #repeat'),
  ).toHaveCount(0)
  await expect(page.locator('#selection')).toBeHidden()
  // Brazil at 55°W, 10°S in the initial equirectangular view.
  await page.mouse.click(350, 433)
  await expect(page.locator('#chosen-name')).toHaveText('Бразилия')
  await expect(page.locator('body')).toHaveAttribute(
    'data-playing',
    'voice/br.mp3',
  )
  await expect(page.locator('body')).toHaveAttribute(
    'data-ended',
    'voice/br.mp3',
  )
  await page.mouse.move(360, 433)
  await page.mouse.wheel(0, -4000)
  const map = page.locator('#map')
  await expect(map).toHaveAccessibleDescription('Масштаб 340×')
  await map.press('-')
  await expect(map).toHaveAccessibleDescription('Масштаб 272×')
  await map.press('+')
  await expect(map).toHaveAccessibleDescription('Масштаб 340×')
  await page.mouse.wheel(0, 4000)
  await expect(map).toHaveAccessibleDescription('Масштаб 1×')
  await map.press('Escape')
  await expect(page.locator('#selection')).toBeHidden()
})
test('switching countries interrupts either track and closing stops playback', async ({
  page,
}) => {
  await observeAudio(page)
  await openMap(page)
  const body = page.locator('body')
  const select = page.locator('#keyboard-country')
  await select.selectOption('br')
  await expect(body).toHaveAttribute('data-playing', 'voice/br.mp3')
  await select.selectOption('ru')
  await expect(body).toHaveAttribute('data-playing', 'population/ru.mp3')
  await select.selectOption('jp')
  await expect(body).toHaveAttribute('data-playing', 'voice/jp.mp3')
  await page.locator('#dismiss').click()
  await expect(body).toHaveAttribute('data-paused', 'voice/jp.mp3')
  await expect(body).toHaveAttribute(
    'data-sequence',
    'voice/br.mp3 voice/ru.mp3 population/ru.mp3 voice/jp.mp3',
  )
})

test('dragging empty space orbits the sky and Moon and restores the same sky on return', async ({
  page,
}) => {
  await openMap(page)
  await page.getByRole('button', { name: 'Глобус', exact: true }).click()
  const scene = () =>
    page.locator('#map').evaluate((el: HTMLCanvasElement) => {
      const ctx = el.getContext('2d')!
      // The upper left contains only stars at this viewport.
      const sky = ctx.getImageData(20, 20, 180, 120).data
      let signature = 0
      for (let i = 0; i < sky.length; i += 4)
        signature = (Math.imul(signature, 31) + sky[i]) | 0
      const red = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data[0]
      return { stars: signature, sun: red(946, 98), moon: red(299, 672) }
    })
  await expect.poll(async () => (await scene()).moon).toBeGreaterThan(60)
  const start = await scene()
  expect(start.sun).toBeGreaterThan(220)
  const drag = async (from: number, to: number) => {
    await page.mouse.move(from, 80)
    await page.mouse.down()
    await page.mouse.move(to, 80, { steps: 4 })
    await page.mouse.up()
  }
  await drag(20, 180)
  await expect.poll(async () => (await scene()).stars).not.toEqual(start.stars)
  expect((await scene()).sun).toBeLessThan(110)
  expect((await scene()).moon).toBeLessThan(110)
  await drag(180, 20)
  await expect.poll(scene).toEqual(start)
})

test('offline cold start and first playback of an unheard country', async ({
  page,
  context,
}) => {
  await observeAudio(page)
  await openMap(page)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  const cacheCounts = await page.evaluate(async () => {
    const keys = await caches.keys()
    const cache = await caches.open(
      keys.find((k) => k.startsWith('flag-atlas:'))!,
    )
    const urls = (await cache.keys()).map((k) => new URL(k.url).pathname)
    return ['voice', 'population'].map(
      (dir) =>
        urls.filter(
          (url) => url.includes('/' + dir + '/') && url.endsWith('.mp3'),
        ).length,
    )
  })
  expect(cacheCounts).toEqual([195, 195])
  const next = await context.newPage()
  const url = page.url()
  await page.close()
  await observeAudio(next)
  await context.setOffline(true)
  await next.goto(url)
  await expect(next.locator('#map')).toHaveAccessibleDescription('Масштаб 1×')
  const range = await next.evaluate(async () => {
    const response = await fetch('./voice/jp.mp3', {
      headers: { Range: 'bytes=10-19' },
    })
    return [response.status, (await response.arrayBuffer()).byteLength]
  })
  expect(range).toEqual([206, 10])
  await next.mouse.click(350, 433)
  await expect(next.locator('#chosen-flag')).toHaveAttribute('src', /br\.svg$/)
  await expect(next.locator('body')).toHaveAttribute(
    'data-ended',
    'population/br.mp3',
    { timeout: 15000 },
  )
  await expect(next.locator('body')).toHaveAttribute(
    'data-sequence',
    'voice/br.mp3 population/br.mp3',
  )
  const detail = next.waitForResponse((r) =>
    r.url().endsWith('/world-detail.json'),
  )
  await next.mouse.wheel(0, -4000)
  expect((await detail).fromServiceWorker()).toBe(true)
  await expect(next.locator('#map')).toHaveAccessibleDescription('Масштаб 340×')
  await next.reload()
  await next.getByRole('button', { name: 'Глобус', exact: true }).click()
  // Algeria at 3°E, 28°N on the initial, Africa-facing globe.
  await next.mouse.click(516, 248)
  await expect(next.locator('#chosen-name')).toHaveText('Алжир')
  await expect(next.locator('body')).toHaveAttribute(
    'data-ended',
    'population/dz.mp3',
    { timeout: 15000 },
  )
  await expect(next.locator('body')).toHaveAttribute(
    'data-sequence',
    'voice/dz.mp3 population/dz.mp3',
  )
  await next.mouse.click(20, 760)
  await expect(next.locator('#selection')).toBeHidden()
})

test.describe('touch', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  })
  test('rotates the globe, pinches into a country, and carries the view back to the map', async ({
    page,
    context,
  }) => {
    await observeAudio(page)
    await openMap(page)
    await page.getByRole('button', { name: 'Глобус', exact: true }).tap()
    const cdp = await context.newCDPSession(page)
    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      points: { x: number; y: number; id: number }[],
    ) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
    await touch('touchStart', [{ x: 195, y: 422, id: 1 }])
    await touch('touchMove', [{ x: 348, y: 422, id: 1 }])
    await touch('touchEnd', [])
    await expect(page.locator('#selection')).toBeHidden()
    const pair = (half: number) => [
      { x: 195 - half, y: 450, id: 1 },
      { x: 195 + half, y: 450, id: 2 },
    ]
    for (let i = 0; i < 2; i++) {
      await touch('touchStart', pair(6))
      await touch('touchMove', pair(120))
      await touch('touchEnd', [])
    }
    await expect(page.locator('#map')).toHaveAccessibleDescription(
      'Масштаб 340×',
    )
    await page.touchscreen.tap(195, 450)
    await expect(page.locator('#chosen-name')).toHaveText('Бразилия')
    await expect(page.locator('body')).toHaveAttribute(
      'data-playing',
      'voice/br.mp3',
    )
    await page.getByRole('button', { name: 'Карта', exact: true }).tap()
    await page.locator('#dismiss').tap()
    await page.touchscreen.tap(195, 422)
    await expect(page.locator('#chosen-name')).toHaveText('Бразилия')
    await page.getByRole('button', { name: 'Глобус', exact: true }).tap()
    for (let i = 0; i < 2; i++) {
      await touch('touchStart', pair(120))
      await touch('touchMove', pair(6))
      await touch('touchEnd', [])
    }
    await expect(page.locator('#map')).toHaveAccessibleDescription('Масштаб 1×')
  })
  test('a gesture interrupted by focus loss does not block the next pinch', async ({
    page, context,
  }) => {
    await openMap(page)
    const cdp = await context.newCDPSession(page)
    await page.mouse.move(195, 422)
    await page.mouse.down()
    try {
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'))
        document.dispatchEvent(new Event('visibilitychange'))
      })
      const pair = (r: number) => [
        { x: 195 - r, y: 422, id: 1 },
        { x: 195 + r, y: 422, id: 2 },
      ]
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pair(30) })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pair(90) })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await expect(page.locator('#map')).toHaveAccessibleDescription('Масштаб 3×')
    } finally {
      await page.mouse.up()
    }
  })

  test('renders and selects islands at regional scale and at 340×', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      type DrawImage = CanvasRenderingContext2D['drawImage']
      const drawImage = CanvasRenderingContext2D.prototype.drawImage
      CanvasRenderingContext2D.prototype.drawImage = function (
        this: CanvasRenderingContext2D,
        ...args: Parameters<DrawImage>
      ) {
        if (this.canvas.id === 'map') {
          const image = args[0]
          if (
            image instanceof HTMLImageElement &&
            document.body.dataset.lastFlags !== undefined
          )
            document.body.dataset.lastFlags += ' ' + image.src.split('/').pop()
          else if (image instanceof HTMLCanvasElement)
            document.body.dataset.previewDrawn = 'yes'
        }
        return drawImage.apply(this, args)
      } as DrawImage
    })
    await openMap(page)
    const select = page.locator('#keyboard-country')
    const map = page.locator('#map')
    const body = page.locator('body')
    await page.evaluate(() => delete document.body.dataset.previewDrawn)
    await page.mouse.move(195, 422)
    const detail = page.waitForResponse((r) =>
      r.url().endsWith('/world-detail.json'),
    )
    await page.mouse.wheel(0, -1200)
    expect((await detail).ok()).toBe(true)
    await expect(map).toHaveAccessibleDescription('Масштаб 11,02×')
    await expect(body).toHaveAttribute('data-preview-drawn', 'yes')
    const islands = [
      ['fj', 'Фиджи'],
      ['tv', 'Тувалу'],
      ['mv', 'Мальдивы'],
    ]
    for (const [code, name] of islands) {
      await page.evaluate(() => {
        document.body.dataset.lastFlags = ''
      })
      await select.selectOption(code)
      await page.locator('#dismiss').tap()
      await expect(body).toHaveAttribute(
        'data-last-flags',
        new RegExp(code + '\\.svg'),
      )
      await expect(body).not.toHaveAttribute('data-last-flags', /br\.svg/)
      if (code === 'fj') await page.touchscreen.tap(195, 422)
      else {
        const marker = page.getByRole('button', { name, exact: true })
        await expect(marker).toHaveClass(/ring/)
        await marker.tap()
      }
      await expect(page.locator('#chosen-name')).toHaveText(name)
      await page.locator('#dismiss').tap()
    }
    await page.mouse.move(195, 422)
    await page.mouse.wheel(0, -4000)
    await expect(map).toHaveAccessibleDescription('Масштаб 340×')
    await page.evaluate(() => delete document.body.dataset.previewDrawn)
    for (const [code, name] of islands) {
      await page.evaluate(() => {
        document.body.dataset.lastFlags = ''
      })
      await select.selectOption(code)
      await page.locator('#dismiss').tap()
      await map.press('ArrowRight')
      await expect(body).toHaveAttribute(
        'data-last-flags',
        new RegExp(code + '\\.svg'),
      )
      await expect(body).not.toHaveAttribute('data-preview-drawn', 'yes')
      // The island originally at the screen centre moved 60 px to the left.
      await page.touchscreen.tap(135, 422)
      await expect(page.locator('#chosen-name')).toHaveText(name)
      await page.locator('#dismiss').tap()
    }
  })
  test('swipe to Japan, pinch to both limits, cross the Pacific and select Vatican', async ({
    page,
    context,
  }) => {
    await observeAudio(page)
    await openMap(page)
    const cdp = await context.newCDPSession(page)
    type Finger = { x: number; y: number; id: number }
    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      touchPoints: Finger[],
    ) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    async function swipe(from: number, to: number) {
      await touch('touchStart', [{ x: from, y: 415, id: 1 }])
      await touch('touchMove', [{ x: to, y: 415, id: 1 }])
      await touch('touchEnd', [])
    }
    await swipe(335, 55)
    await swipe(335, 55)
    await expect(page.locator('#selection')).toBeHidden()
    await expect(page.locator('body')).not.toHaveAttribute('data-playing', /.+/)
    // Camera now near 139°E. Tap central Honshu.
    await page.touchscreen.tap(192, 253)
    await expect(page.locator('#chosen-name')).toHaveText('Япония')
    await expect(page.locator('body')).toHaveAttribute(
      'data-playing',
      'voice/jp.mp3',
    )
    await page.locator('#dismiss').tap()
    await swipe(335, 55)
    await swipe(335, 55)
    // After crossing 180°, central US lies near the middle of the screen.
    await page.touchscreen.tap(203, 239)
    await expect(page.locator('#chosen-name')).toHaveText('США')
    await openMap(page)
    const fingers = (half: number) => [
      { x: 161 - half, y: 226, id: 1 },
      { x: 161 + half, y: 226, id: 2 },
    ]
    await touch('touchStart', fingers(6))
    await touch('touchMove', fingers(120))
    await touch('touchEnd', [])
    await expect(page.locator('#map')).toHaveAccessibleDescription(
      'Масштаб 20×',
    )
    await expect(page.locator('#selection')).toBeHidden()
    const mark = page.locator('.mark[title*="Ватикан"]').first()
    const box = await mark.boundingBox()
    expect(box).toBeTruthy()
    const x = box!.x + box!.width / 2
    const y = box!.y + box!.height / 2
    const aroundMarker = (half: number) => [
      { x, y: y - half, id: 1 },
      { x, y: y + half, id: 2 },
    ]
    await touch('touchStart', aroundMarker(6))
    await touch('touchMove', aroundMarker(120))
    await touch('touchEnd', [])
    await expect(page.locator('#map')).toHaveAccessibleDescription(
      'Масштаб 340×',
    )
    const zoomedBox = await mark.boundingBox()
    expect(Math.abs(zoomedBox!.x - box!.x)).toBeLessThan(3)
    expect(Math.abs(zoomedBox!.y - box!.y)).toBeLessThan(3)
    await mark.tap()
    if (await page.locator('#nearby').isVisible())
      await page.locator('#choices button').filter({ hasText: 'Ватикан' }).tap()
    await expect(page.locator('#chosen-name')).toHaveText('Ватикан')
    await expect(page.locator('body')).toHaveAttribute(
      'data-playing',
      'voice/va.mp3',
    )
    await touch('touchStart', fingers(120))
    await touch('touchMove', fingers(6))
    await touch('touchEnd', [])
    await touch('touchStart', fingers(120))
    await touch('touchMove', fingers(6))
    await touch('touchEnd', [])
    await expect(page.locator('#map')).toHaveAccessibleDescription('Масштаб 1×')
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(page.locator('#selection')).toBeVisible()
    await page.locator('#dismiss').tap()
    await expect(page.locator('#chosen-flag')).toBeHidden()
  })
})

test('flag quiz previews names, checks only on submit and keeps the round across modes', async ({
  page,
}) => {
  await observeAudio(page)
  await openMap(page)
  const quiz = page.getByRole('button', { name: 'Квиз' })
  await quiz.click()
  const flag = page.locator('#quiz-flag')
  const select = page.locator('#keyboard-country')
  async function question() {
    const src = (await flag.getAttribute('src'))!
    const code = src.split('/').pop()!.slice(0, 2)
    const name = await select.locator(`option[value="${code}"]`).innerText()
    return { src, code, name }
  }
  const show = page.getByRole('button', { name: 'Показать на карте' })
  const back = page.getByRole('button', { name: 'Вернуться к квизу' })
  await expect(show).toBeHidden()
  const first = await question()
  const options = page.locator('#answers button')
  const submit = page.locator('#answer')
  await expect(submit).toBeDisabled()
  await expect(options).toHaveCount(4)
  expect(new Set(await options.allTextContents()).size).toBe(4)
  await options.getByText(first.name, { exact: true }).click()
  await expect(page.locator('body')).toHaveAttribute(
    'data-ended',
    'voice/' + first.code + '.mp3',
  )
  await page.locator('#answers button[aria-pressed=false]').first().click()
  await expect(page.locator('#feedback')).toBeEmpty()
  await expect(page.locator('#answers .correct')).toHaveCount(0)
  await submit.click()
  await expect(page.locator('#answers .wrong')).toBeDisabled()
  await expect(page.locator('#answers .correct')).toHaveText(first.name)
  await expect(page.locator('#feedback')).toContainText(first.name)
  await expect(page.locator('body')).not.toHaveAttribute('data-sequence', /population/)
  const wrong = await page.locator('#answers .wrong').innerText()
  await show.click()
  await expect(page.locator('#chosen-name')).toHaveText(first.name)
  await expect(page.locator('#chosen-flag')).toHaveAttribute('src', first.src)
  await expect(page.locator('body')).toHaveAttribute(
    'data-playing',
    'population/' + first.code + '.mp3',
    { timeout: 10000 },
  )
  const map = page.locator('#map')
  const zoom = await map.getAttribute('aria-description')
  await map.evaluate((canvas: HTMLCanvasElement) => {
    canvas.width = canvas.width
    canvas.dispatchEvent(new Event('contextrestored'))
  })
  await expect.poll(() => map.evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data[3],
  )).toBe(255)
  await expect(map).toHaveAccessibleDescription(zoom!)
  await expect(page.locator('#chosen-name')).toHaveText(first.name)
  await page.locator('#dismiss').click()
  await back.click()
  await expect(page.locator('#answers .wrong')).toHaveText(wrong)
  await expect(page.locator('#answers .correct')).toHaveText(first.name)
  await expect(flag).toHaveAttribute('src', first.src)
  await submit.click()
  await expect(show).toBeHidden()
  await expect(flag).not.toHaveAttribute('src', first.src)
  await expect(submit).toBeDisabled()
  const next = await question()
  await page.getByRole('button', { name: 'Глобус' }).click()
  await expect(flag).toBeHidden()
  await quiz.click()
  await expect(flag).toHaveAttribute('src', next.src)
  await options.getByText(next.name, { exact: true }).click()
  await submit.click()
  await expect(page.locator('#feedback')).toContainText('Верно')
  await expect(page.locator('#answers .wrong')).toHaveCount(0)
  await show.click()
  await expect(page.locator('[value="map"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#chosen-name')).toHaveText(next.name)
  await back.click()
  await expect(flag).toHaveAttribute('src', next.src)
  await expect(page.locator('#feedback')).toContainText('Верно')
  await page.getByRole('button', { name: 'Карта', exact: true }).click()
  await expect(select).toBeVisible()
})

test('recovers flags on both views after losing the preview at 1×', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 1572, height: 1049 })
  await page.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage = function (
      this: CanvasRenderingContext2D,
      ...args: Parameters<typeof draw>
    ) {
      if (this.canvas.id === 'map' && args[0] instanceof HTMLCanvasElement) {
        Object.assign(window, { preview: args[0] })
      }
      return draw.apply(this, args)
    } as typeof draw
  })
  await openMap(page)
  const map = page.locator('#map')
  await page.locator('#keyboard-country').selectOption('na')
  const hasFlags = () => map.evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d')!
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let colorful = 0
    for (let i = 0; i < pixels.length; i += 64) {
      if (Math.abs(pixels[i] - pixels[i + 1]) > 90) colorful++
    }
    return colorful > 500
  })
  await expect.poll(hasFlags).toBe(true)
  await page.evaluate(() => {
    const preview = (window as Window & { preview?: HTMLCanvasElement }).preview!
    preview.width = preview.width
  })
  await page.getByRole('button', { name: 'Глобус', exact: true }).click()
  await expect.poll(() => map.evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(5, 5, 1, 1).data[0],
  )).toBeLessThan(100)
  await expect.poll(hasFlags).toBe(true)
  await page.getByRole('button', { name: 'Карта', exact: true }).click()
  await expect.poll(() => map.evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(5, 5, 1, 1).data[0],
  )).toBeGreaterThan(180)
  await expect.poll(hasFlags).toBe(true)
  await map.evaluate(async (canvas: HTMLCanvasElement) => {
    const frame = () => new Promise(requestAnimationFrame)
    canvas.style.height = '0px'
    await frame()
    await frame()
    canvas.style.height = ''
    await frame()
    await frame()
    canvas.width = canvas.width
    canvas.dispatchEvent(new Event('contextrestored'))
  })
  await expect.poll(hasFlags).toBe(true)
  await expect(map).toHaveAccessibleDescription('Масштаб 1×')
  await expect(page.locator('#chosen-name')).toHaveText('Намибия')
  expect(errors).toEqual([])
})
