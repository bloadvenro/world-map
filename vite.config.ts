import { defineConfig, type PreviewServer, type ViteDevServer } from 'vite'

// Match GitHub Pages before Vite rejects an exact base path without the slash.
function redirectBase({ config, middlewares }: ViteDevServer | PreviewServer) {
  const base = config.base
  if (base === '/') return
  const path = base.slice(0, -1)
  middlewares.use((req, res, next) => {
    const url = req.url ?? ''
    if (url !== path && !url.startsWith(path + '?')) return next()
    res.writeHead(308, { Location: base + url.slice(path.length) })
    res.end()
  })
}

export default defineConfig(({ command }) => ({
  base: command === 'serve' ? '/world-map/' : './',
  plugins: [
    {
      name: 'trailing-slash',
      configureServer: redirectBase,
      configurePreviewServer: redirectBase,
    },
  ],
  build: {
    rollupOptions: {
      output: { manualChunks: { three: ['three'] } },
    },
  },
}))
