import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'node:fs'
import { webdavPlugin } from './server/webdav'
import { htrPlugin } from './server/htr'
const https = process.env.AKTENWERK_HTTPS_KEY && process.env.AKTENWERK_HTTPS_CERT
  ? { key: readFileSync(process.env.AKTENWERK_HTTPS_KEY), cert: readFileSync(process.env.AKTENWERK_HTTPS_CERT) }
  : undefined

export default defineConfig({
  server: { host: '0.0.0.0', https },
  preview: { host: '0.0.0.0', https },
  plugins: [
  react(),
  VitePWA({
    registerType: 'autoUpdate',
    includeAssets: ['icon.svg', 'apple-touch-icon.png'],
    manifest: {
      name: 'Aktenwerk – Familienarchiv',
      short_name: 'Aktenwerk',
      description: 'Dokumente erschließen, Handschriften lesen und Familiengeschichte erforschen.',
      lang: 'de',
      start_url: '/',
      scope: '/',
      display: 'standalone',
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
      navigateFallbackDenylist: [/^\/api\//],
      cleanupOutdatedCaches: true,
    },
    devOptions: { enabled: false },
  }),
  webdavPlugin(),
  htrPlugin(),
] })
