import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { authPlugin } from './server/auth'
import { archivePlugin } from './server/api'
import { htrPlugin } from './server/htr'
import { sharePlugin } from './server/shares'
const localTlsDirectory = join(process.cwd(), '.aktenwerk-data', 'https')
const localTlsKey = join(localTlsDirectory, 'server.key')
const localTlsCert = join(localTlsDirectory, 'server.crt')
const tlsKeyPath = process.env.AKTENWERK_HTTPS_KEY || (existsSync(localTlsKey) ? localTlsKey : '')
const tlsCertPath = process.env.AKTENWERK_HTTPS_CERT || (existsSync(localTlsCert) ? localTlsCert : '')
const https = tlsKeyPath && tlsCertPath
  ? { key: readFileSync(tlsKeyPath), cert: readFileSync(tlsCertPath) }
  : undefined

export default defineConfig({
  // Coolify stellt die App unter einer eigenen Domain bereit; alle Hosts zulassen.
  server: { host: '0.0.0.0', https, allowedHosts: true },
  preview: { host: '0.0.0.0', https, allowedHosts: true },
  plugins: [
  authPlugin(),
  react(),
  VitePWA({
    registerType: 'autoUpdate',
    injectRegister: null,
    includeAssets: ['icon.svg', 'apple-touch-icon.png'],
    manifest: {
      name: 'Aktenwerk – Familienarchiv',
      short_name: 'Aktenwerk',
      description: 'Dokumente erschließen, Handschriften lesen und Familiengeschichte erforschen.',
      lang: 'de',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      color_scheme: 'light dark',
      background_color: '#f5f3ee',
      theme_color: '#34483b',
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
    },
    workbox: {
      globPatterns: ['**/*.{js,css,html,svg,png}'],
      navigateFallback: '/index.html',
      navigateFallbackDenylist: [/^\/api\//, /^\/share\//],
      cleanupOutdatedCaches: true,
    },
    devOptions: { enabled: false },
  }),
  archivePlugin(),
  sharePlugin(),
  htrPlugin(),
] })
