import './style.css'
import './space.css'
import names from './bodies.json'
import type { BodyId, Navigation } from './space/navigation'
import { createQuiz } from './quiz'
import { Atlas, readAtlas, type Country, type Point } from './atlas'
import { Markers } from './markers'
import catalog from './countries.json'

const byId = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T
const player = new Audio()
player.crossOrigin = 'anonymous'
let noticeTimer = 0
function notice(message: string) {
  const el = byId('notice')
  clearTimeout(noticeTimer)
  el.textContent = message
  el.hidden = false
  noticeTimer = window.setTimeout(() => (el.hidden = true), 4400)
}
let speechId = 0
function stopSpeech() {
  speechId++
  player.onended = null
  player.pause()
}

function pronounce(
  code: string,
  track: 'country' | 'name' | 'space' = 'country',
) {
  stopSpeech()
  const id = speechId
  function play(directory: 'voice' | 'population' | 'space-voice') {
    player.src = './' + directory + '/' + code + '.mp3'
    void player.play().catch((err: Error) => {
      if (id === speechId && err.name !== 'AbortError')
        notice('Запись не воспроизвелась. Можно попробовать ещё раз.')
    })
  }
  if (track === 'country') {
    player.onended = () => {
      if (id !== speechId || !player.ended || player.error) return
      player.onended = null
      play('population')
    }
  }
  play(track === 'space' ? 'space-voice' : 'voice')
}

async function start() {
  const { countries, overview, loadDetail } = await readAtlas()
  const main = byId('atlas')
  const canvas = byId<HTMLCanvasElement>('map')
  const markers = new Markers(byId('markers'), countries)
  const select = byId<HTMLSelectElement>('keyboard-country')
  const nearby = byId('nearby')
  const view = new Atlas(canvas, overview, loadDetail, () => {
    const nav = view.space?.nav
    if (nav?.outside && view.selected) closeCard()
    markers.draw(view)
    const description = nav?.outside
      ? byId('space-title').textContent || 'Земля'
      : 'Масштаб ' +
        view.zoom.toLocaleString('ru', { maximumFractionDigits: 2 }) +
        '×'
    if (canvas.getAttribute('aria-description') !== description)
      canvas.setAttribute('aria-description', description)
  })
  const modes = byId('view-mode')
  const quiz = byId('quiz')
  const back = byId('back-to-quiz')
  const startQuiz = createQuiz(
    [...countries.values()],
    (code) => pronounce(code, 'name'),
    (country) => {
      switchMode('map')
      back.hidden = false
      choose(country)
      view.showCountry(country)
      back.focus()
    },
  )
  back.onclick = () => {
    switchMode('quiz')
    byId('answer').focus()
  }
  modes.hidden = false
  modes.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>(
      'button',
    )
    if (button) switchMode(button.value)
  })
  function switchMode(mode: string) {
    resetGesture()
    const playing = mode === 'quiz'
    const wasPlaying = !quiz.hidden
    if (view.space?.nav.outside && mode !== 'globe') stopSpeech()
    if (playing !== wasPlaying) {
      byId('notice').hidden = true
      closeCard()
      canvas.inert = playing
      select.hidden = playing
      byId('markers').hidden = playing
      quiz.hidden = !playing
      if (playing) {
        back.hidden = true
        startQuiz()
      }
    }
    view.suspend(playing)
    if (!playing) {
      view.setGlobe(mode === 'globe')
      // Retire the previous mode's hit targets before the next animation frame.
      markers.draw(view)
    }
    nearby.hidden = true
    for (const choice of modes.querySelectorAll('button'))
      choice.setAttribute('aria-pressed', String(choice.value === mode))
    canvas.setAttribute(
      'aria-label',
      view.globe
        ? 'Глобус. Стрелки вращают Землю, плюс и минус меняют масштаб.'
        : 'Карта мира. Стрелки перемещают карту, плюс и минус меняют масштаб.',
    )
  }
  new ResizeObserver(() => {
    view.resize()
    nearby.hidden = true
  }).observe(canvas)
  for (const entry of catalog) select.add(new Option(entry.name, entry.code))
  function choose(country: Country) {
    view.selected = country.code
    select.value = country.code
    byId('chosen-name').textContent = country.name
    byId<HTMLImageElement>('chosen-flag').src = country.flag.src
    byId('selection').hidden = false
    nearby.hidden = true
    view.refresh()
    pronounce(country.code)
  }
  function closeCard() {
    view.selected = ''
    select.value = ''
    byId('selection').hidden = true
    nearby.hidden = true
    stopSpeech()
    view.refresh()
  }
  byId('dismiss').onclick = closeCard
  byId('close-nearby').onclick = () => (nearby.hidden = true)
  select.onchange = () => {
    const c = countries.get(select.value)
    if (!c) return closeCard()
    view.focus(c.anchor)
    choose(c)
  }
  function travel(to: Parameters<Navigation['fly']>[0]) {
    const nav = view.space?.nav
    if (!nav) return
    closeCard()
    if (to in names) pronounce(to, 'space')
    if (view.zoom > 1 && to === 'earth') view.globeHome()
    else nav.fly(to)
    view.refresh()
  }
  byId('to-earth').onclick = () => travel('earth')
  byId('to-gap').onclick = () => travel('gap')
  byId('to-system').onclick = () => travel('system')
  byId('to-pair').onclick = () => travel('pair')
  byId('from-body').onclick = () => travel('back')
  byId('pause-space').onclick = () => {
    view.space?.nav.toggle()
    view.refresh()
  }
  byId('orbit-labels').addEventListener('click', (e) => {
    const id = (e.target as HTMLElement).closest<HTMLButtonElement>(
      '[data-body]',
    )?.dataset.body
    if (e.detail === 0 && id) travel(id as BodyId)
  })
  function pickBody(ids: BodyId[], p: Point) {
    if (ids.length === 1) return travel(ids[0])
    const choices = byId('choices')
    choices.replaceChildren()
    for (const id of ids) {
      const btn = document.createElement('button')
      btn.textContent = names[id]
      btn.onclick = () => travel(id)
      choices.append(btn)
    }
    showChoices('Выберите объект', p)
  }
  function openMark(key: string) {
    const group = markers.get(key)
    if (!group) return
    if (group.countries.length === 1) return choose(group.countries[0])
    const choices = byId('choices')
    choices.replaceChildren()
    for (const country of group.countries) {
      const btn = document.createElement('button')
      const img = document.createElement('img')
      img.src = country.flag.src
      img.alt = ''
      btn.append(img, country.name)
      btn.onclick = () => choose(country)
      choices.append(btn)
    }
    showChoices('Страны рядом', group.point)
  }
  function showChoices(title: string, point: Point) {
    nearby.querySelector('b')!.textContent = title
    nearby.setAttribute('aria-label', title)
    nearby.hidden = false
    nearby.scrollTop = 0
    nearby.style.left =
      Math.max(
        8,
        Math.min(view.width - nearby.offsetWidth - 8, point[0] + 15),
      ) + 'px'
    nearby.style.top =
      Math.max(
        8,
        Math.min(view.height - nearby.offsetHeight - 8, point[1] - 20),
      ) + 'px'
  }
  byId('markers').addEventListener('click', (e) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>('[data-key]')
    if (e.detail === 0 && btn) openMark(btn.dataset.key!)
  })

  const points = new Map<number, Point>()
  let origin: Point = [0, 0],
    mark: string | undefined,
    body: BodyId | undefined,
    moved = false
  function resetGesture() {
    points.clear()
    view.space?.nav.interrupt()
    if (view.space) view.refresh()
    view.settle()
  }
  window.addEventListener('blur', resetGesture)
  document.addEventListener('visibilitychange', () => {
    resetGesture()
    if (!document.hidden) view.restoreLayers()
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) view.restoreLayers()
  })
  canvas.addEventListener('contextlost', resetGesture)
  byId('space').addEventListener('webglcontextlost', resetGesture)
  const middle = (a: Point, b: Point): Point => [
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2,
  ]
  const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
  main.addEventListener('pointerdown', (e) => {
    const target = e.target as Element
    const btn = target.closest<HTMLButtonElement>('.mark')
    const label = target.closest<HTMLButtonElement>('[data-body]')
    if ((target !== canvas && !btn && !label) || e.button !== 0) return
    // A missing pointerup must not turn the next pinch into a three-finger gesture.
    for (const id of points.keys())
      if (!main.hasPointerCapture(id)) points.delete(id)
    view.stopTour()
    const interrupted = view.space?.nav.interrupt(true)
    const p: Point = [e.clientX, e.clientY]
    if (!points.size) {
      origin = p
      mark = btn?.dataset.key
      body = label?.dataset.body as BodyId | undefined
      moved = !!interrupted && !body
    } else moved = true
    points.set(e.pointerId, p)
    main.setPointerCapture(e.pointerId)
    nearby.hidden = true
  })
  main.addEventListener('pointermove', (e) => {
    const prev = points.get(e.pointerId)
    if (!prev) return
    const p: Point = [e.clientX, e.clientY]
    const other = Array.from(points.entries()).find(
      ([id]) => id !== e.pointerId,
    )?.[1]
    if (other && points.size === 2) {
      const d = distance(prev, other)
      if (d > 0)
        view.transform(
          middle(prev, other),
          middle(p, other),
          (view.zoom * distance(p, other)) / d,
        )
    } else if (points.size === 1) {
      if (!moved && distance(p, origin) < 6) return
      moved = true
      if (view.globe) view.transform(prev, p, view.zoom)
      else view.pan(p[0] - prev[0], p[1] - prev[1])
    }
    points.set(e.pointerId, p)
  })
  main.addEventListener('pointerup', (e) => {
    if (!points.delete(e.pointerId)) return
    if (!points.size) resetGesture()
    const p: Point = [e.clientX, e.clientY]
    if (!moved && !points.size && distance(p, origin) < 6) {
      const space = view.space
      const hits = space?.nav.outside ? space.overlay.hit(p) : []
      if (body) travel(body)
      else if (hits?.length) pickBody(hits, p)
      else if (space?.nav.outside) {
        if (space.nav.target && space.overlay.onCloseUp(p))
          pronounce(space.nav.target, 'space')
        else stopSpeech()
      } else if (mark) openMark(mark)
      else {
        const country = view.hit(p)
        if (country) choose(country)
        else closeCard()
      }
    }
  })
  const cancel = (e: PointerEvent) => {
    if (points.delete(e.pointerId)) {
      moved = true
      if (!points.size) resetGesture()
    }
  }
  main.addEventListener('pointercancel', cancel)
  main.addEventListener('lostpointercapture', cancel)

  function zoomAt(z: number, p: Point = [view.width / 2, view.height / 2]) {
    nearby.hidden = true
    view.space?.nav.interrupt()
    view.transform(p, p, z)
  }
  main.addEventListener(
    'wheel',
    (e) => {
      if (
        e.target !== canvas &&
        !(e.target as Element).closest('.mark,[data-body]')
      )
        return
      e.preventDefault()
      const dy =
        e.deltaY *
        (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.height : 1)
      zoomAt(view.zoom * Math.exp(-dy * 0.002), [e.clientX, e.clientY])
    },
    { passive: false },
  )
  canvas.onkeydown = (e) => {
    const arrows: Record<string, Point> = {
      ArrowLeft: [60, 0],
      ArrowRight: [-60, 0],
      ArrowUp: [0, 60],
      ArrowDown: [0, -60],
    }
    const nav = view.space?.nav
    if (arrows[e.key]) {
      nav?.interrupt()
      view.pan(...arrows[e.key])
    } else if (nav && e.key === 'Home') travel('earth')
    else if (nav?.outside && e.key === 'Escape')
      travel(nav.target ? 'back' : 'earth')
    else if (nav?.outside && ['+', '='].includes(e.key)) zoomAt(1.35)
    else if (nav?.outside && e.key === '-') zoomAt(1 / 1.35)
    else if (['+', '='].includes(e.key))
      zoomAt(view.zoom < 16 ? view.zoom + 0.25 : view.zoom * 1.25)
    else if (e.key === '-')
      zoomAt(
        view.zoom <= 16 ? view.zoom - 0.25 : Math.max(16, view.zoom / 1.25),
      )
    else if (e.key === 'Escape') closeCard()
    else return
    e.preventDefault()
  }
}
void start().catch(() => {
  const status = document.createElement('aside')
  status.id = 'load-error'
  status.className = 'panel'
  status.setAttribute('role', 'alert')
  status.textContent = 'Не удалось загрузить карту. '
  const retry = document.createElement('button')
  retry.textContent = 'Повторить'
  retry.onclick = () => location.reload()
  status.append(retry)
  byId('atlas').append(status)
})

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const register = async () => {
    const registration = await navigator.serviceWorker.register('./sw.js')
    if (!registration.active) {
      await navigator.serviceWorker.ready
      if (byId('quiz').hidden) notice('Карта доступна без интернета')
    }
  }
  window.addEventListener('load', () => {
    void register().catch(() =>
      notice('Для сохранения офлайн откройте карту ещё раз с интернетом.'),
    )
  })
}
