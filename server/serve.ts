import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleArchive, sendJson } from './api'
import { authMiddleware } from './auth'
import { dataDirectory } from './db'
import { ensureEnvironmentImport } from './import'
import { handleShare } from './shares'

const DIST = path.join(process.cwd(), 'dist')

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
}

async function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
  let decoded: string
  try { decoded = decodeURIComponent(pathname) }
  catch { sendJson(res, 400, { error: 'Ungültiger Pfad.' }); return }
  const relative = decoded.replaceAll('\\', '/').replace(/^\/+/, '')
  let target = path.resolve(DIST, relative || 'index.html')
  if (!target.startsWith(DIST + path.sep) && target !== DIST) { sendJson(res, 403, { error: 'Zugriff verweigert.' }); return }
  let info = await stat(target).catch(() => null)
  if (info?.isDirectory()) { target = path.join(target, 'index.html'); info = await stat(target).catch(() => null) }
  if (!info?.isFile()) {
    if (path.extname(relative)) { sendJson(res, 404, { error: 'Nicht gefunden.' }); return }
    target = path.join(DIST, 'index.html')
    info = await stat(target).catch(() => null)
    if (!info?.isFile()) { sendJson(res, 404, { error: 'Die gebaute Oberfläche fehlt. Bitte "npm run build" ausführen.' }); return }
  }
  const name = path.basename(target)
  const hashed = /-[a-z0-9]{8,}\.(?:js|css|woff2|png|svg)$/i.test(name)
  const shareShell = pathname === '/share' || pathname.startsWith('/share/')
  res.writeHead(200, {
    'Content-Type': CONTENT_TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': shareShell ? 'no-store' : hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  })
  if (req.method === 'HEAD') { res.end(); return }
  createReadStream(target).on('error', () => res.destroy()).pipe(res)
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const pathname = (req.url || '/').split('?')[0]
  if (pathname === '/healthz') { sendJson(res, 200, { status: 'ok' }); return }
  if (await handleShare(req, res)) return
  authMiddleware(req, res, () => {
    void (async () => {
      if (pathname.startsWith('/api/')) {
        const handled = await handleArchive(req, res)
        if (!handled) sendJson(res, 404, { error: 'Nicht gefunden.' })
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { sendJson(res, 405, { error: 'Methode nicht erlaubt.' }); return }
      await serveStatic(req, res, pathname)
    })().catch(error => {
      if (!res.headersSent) sendJson(res, 500, { error: error instanceof Error ? error.message : 'Serverfehler.' })
      else res.destroy()
    })
  })
}

function tlsOptions(): { key: Buffer; cert: Buffer } | undefined {
  const directory = path.join(dataDirectory(), 'https')
  const keyPath = process.env.AKTENWERK_HTTPS_KEY || (existsSync(path.join(directory, 'server.key')) ? path.join(directory, 'server.key') : '')
  const certPath = process.env.AKTENWERK_HTTPS_CERT || (existsSync(path.join(directory, 'server.crt')) ? path.join(directory, 'server.crt') : '')
  if (!keyPath || !certPath) return undefined
  return { key: readFileSync(keyPath), cert: readFileSync(certPath) }
}

export function createAktenwerkServer(options: { tls?: { key: Buffer; cert: Buffer } } = {}) {
  const handler = (req: IncomingMessage, res: ServerResponse) => { void handle(req, res) }
  return options.tls ? createHttpsServer(options.tls, handler) : createHttpServer(handler)
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : ''
if (entry === fileURLToPath(import.meta.url)) {
  if (!process.env.AKTENWERK_ACCESS_PASSWORD) console.warn('[auth] AKTENWERK_ACCESS_PASSWORD ist nicht gesetzt; es gilt der unsichere Entwicklungsstandard.')
  void ensureEnvironmentImport()
  const port = Number(process.env.PORT || 4184)
  const tls = tlsOptions()
  const server = createAktenwerkServer({ tls })
  server.listen(port, '0.0.0.0', () => {
    console.log(`Aktenwerk läuft auf ${tls ? 'https' : 'http'}://0.0.0.0:${port} (Datenbank: ${dataDirectory()}).`)
  })
  const shutdown = () => server.close(() => process.exit(0))
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}
