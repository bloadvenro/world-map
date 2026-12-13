const prefix = 'flag-atlas:' + self.registration.scope + ':'
const name = prefix + '__VERSION__'
const previousScripts = prefix + 'previous-scripts'
const assets = OFFLINE_ASSETS
const scope = self.registration.scope

// Another tab on the old map can still ask for its lazy WebGL module.
// Stage those scripts before switching workers, even if the next visit is offline.
async function keepPreviousScripts() {
  const keys = await caches.keys()
  const old = keys.filter(
    (key) => key.startsWith(prefix) && key !== name && key !== previousScripts,
  )
  if (!old.length) return
  const last = await caches.open(old[old.length - 1])
  await caches.delete(previousScripts)
  const scripts = await caches.open(previousScripts)
  for (const request of await last.keys()) {
    const path = request.url.slice(scope.length)
    if (
      path.startsWith('assets/') &&
      path.endsWith('.js') &&
      !assets.includes(path)
    ) {
      const response = await last.match(request)
      if (response) await scripts.put(request, response)
    }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(name)
      try {
        for (let i = 0; i < assets.length; i += 24) {
          await cache.addAll(
            assets
              .slice(i, i + 24)
              .map(
                (path) =>
                  new Request(new URL(path, scope), { cache: 'reload' }),
              ),
          )
        }
        await keepPreviousScripts()
      } catch (error) {
        await caches.delete(name)
        throw error
      }
      // Switch only when the complete atlas is available. Open tabs keep
      // their current screen and the next navigation gets the new index.
      await self.skipWaiting()
    })(),
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim()
      for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== name && key !== previousScripts)
          await caches.delete(key)
      }
    })(),
  )
})
async function audioRange(response, range) {
  const data = await response.arrayBuffer()
  const size = data.byteLength
  const parts = /^bytes=(\d*)-(\d*)$/.exec(range)
  if (!parts || (!parts[1] && !parts[2]))
    return new Response(data, { headers: response.headers })
  const start = parts[1]
    ? Number(parts[1])
    : Math.max(0, size - Number(parts[2]))
  const end =
    parts[1] && parts[2] ? Math.min(size - 1, Number(parts[2])) : size - 1
  if (start >= size || end < start)
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': 'bytes */' + size },
    })
  return new Response(data.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': 'audio/mpeg',
      'Accept-Ranges': 'bytes',
      'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
      'Content-Length': String(end - start + 1),
    },
  })
}
self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return
  event.respondWith(
    (async () => {
      const cache = await caches.open(name)
      const url =
        request.mode === 'navigate'
          ? new URL('index.html', scope).href
          : request.url
      const hit = await cache.match(url)
      if (!hit && request.destination === 'script') {
        const previous = await caches.match(request, {
          cacheName: previousScripts,
        })
        if (previous) return previous
      }
      if (!hit) return fetch(request)
      const range = request.headers.get('Range')
      return range && new URL(url).pathname.endsWith('.mp3')
        ? audioRange(hit, range)
        : hit
    })(),
  )
})
