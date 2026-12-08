import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'

export const ACCESS_COOKIE = 'aktenwerk-zugang'
const SESSION_SECONDS = 14 * 24 * 60 * 60
const MAX_LOGIN_BYTES = 8 * 1024
const LOGIN_DELAY_MS = 300
const OPEN_ASSETS = new Set(['/icon.svg', '/favicon.ico', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest'])
// Die gebaute App-Hülle ist öffentlich, damit Freigabe-Links ohne Anmeldung
// laden können. Archivdaten liegen ausschließlich hinter /api/archive/ und
// bleiben weiterhin durch die Sitzung geschützt.
const OPEN_STATIC_EXTENSION = /\.(?:js|mjs|css|map|json|webmanifest|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|otf|txt)$/i
function openStatic(pathname: string): boolean {
  if (OPEN_ASSETS.has(pathname)) return true
  if (pathname.startsWith('/api/')) return false
  return OPEN_STATIC_EXTENSION.test(pathname)
}

function accessCode(): string {
  return process.env.AKTENWERK_ACCESS_PASSWORD || 'SchaechnerServer'
}
function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest()
}
export function codeMatches(candidate: string): boolean {
  const actual = digest(candidate)
  const expected = digest(accessCode())
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
function sign(expires: number): string {
  return createHmac('sha256', digest(`aktenwerk-zugang:${accessCode()}`)).update(`v1:${expires}`).digest('hex')
}
export function sessionValue(now: number = Date.now()): string {
  const expires = Math.floor(now / 1000) + SESSION_SECONDS
  return `v1:${expires}:${sign(expires)}`
}
export function sessionValid(value: string | undefined | null, now: number = Date.now()): boolean {
  if (!value) return false
  const parts = value.split(':')
  if (parts.length !== 3 || parts[0] !== 'v1' || parts[2].length !== 64 || !/^\d+$/.test(parts[1])) return false
  const expires = Number(parts[1])
  if (!Number.isSafeInteger(expires) || expires <= Math.floor(now / 1000)) return false
  const expected = Buffer.from(sign(expires), 'utf8')
  const provided = Buffer.from(parts[2], 'utf8')
  return expected.length === provided.length && timingSafeEqual(expected, provided)
}
export function sessionCookie(req: IncomingMessage): string | undefined {
  const raw = req.headers.cookie
  const lines = Array.isArray(raw) ? raw : raw ? [raw] : []
  for (const line of lines) {
    for (const part of line.split(';')) {
      const index = part.indexOf('=')
      if (index >= 0 && part.slice(0, index).trim() === ACCESS_COOKIE) return part.slice(index + 1).trim()
    }
  }
  return undefined
}
function forwardHttps(req: IncomingMessage): boolean {
  const proto = req.headers['x-forwarded-proto']
  const value = (Array.isArray(proto) ? proto[0] : proto || '').split(',')[0].trim().toLowerCase()
  if (value === 'https') return true
  const visitor = req.headers['cf-visitor']
  return (Array.isArray(visitor) ? visitor[0] : visitor || '').includes('"scheme":"https"')
}
function setCookie(req: IncomingMessage): string {
  const secure = (req.socket as { encrypted?: boolean } | undefined)?.encrypted || forwardHttps(req)
  return `${ACCESS_COOKIE}=${sessionValue()}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`
}
function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  res.end(JSON.stringify(data))
}
function wantsJson(req: IncomingMessage): boolean {
  if (String(req.headers['content-type'] || '').includes('application/json')) return true
  return !String(req.headers.accept || '').includes('text/html')
}
async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += part.length
    if (size > MAX_LOGIN_BYTES) throw new Error('Die Anmeldung ist zu groß.')
    chunks.push(part)
  }
  return Buffer.concat(chunks).toString('utf8')
}
async function loginCandidate(req: IncomingMessage): Promise<string> {
  const raw = await readBody(req)
  if (String(req.headers['content-type'] || '').includes('application/json')) {
    try {
      const data = JSON.parse(raw) as Record<string, unknown>
      return typeof data.password === 'string' ? data.password : ''
    } catch { return '' }
  }
  const form = new URLSearchParams(raw)
  return form.get('password') || form.get('code') || ''
}
async function handleLogin(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const candidate = await loginCandidate(req).catch(() => '')
  const authenticated = codeMatches(candidate)
  if (!authenticated) await new Promise(resolve => setTimeout(resolve, LOGIN_DELAY_MS))
  const json = wantsJson(req)
  if (authenticated) {
    const headers = { 'Set-Cookie': setCookie(req), 'Cache-Control': 'no-store' }
    if (json) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', ...headers }); res.end(JSON.stringify({ authenticated: true })); return }
    res.writeHead(303, { Location: '/', ...headers })
    res.end()
    return
  }
  if (json) { sendJson(res, 401, { error: 'Der Zugangscode ist nicht richtig.' }); return }
  res.writeHead(303, { Location: '/?zugang=fehler', 'Cache-Control': 'no-store' })
  res.end()
}
export function loginPage(showError: boolean): string {
  const error = showError ? '<p class="error" role="alert">Der Zugangscode ist nicht richtig. Bitte erneut versuchen.</p>' : ''
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/>
<meta name="color-scheme" content="light dark"/>
<meta name="theme-color" content="#34483b"/>
<meta name="robots" content="noindex"/>
<title>Anmeldung – Aktenwerk</title>
<style>
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 24px; background: #f5f3ee; color: #343d35; font-family: 'DM Sans', system-ui, -apple-system, 'Segoe UI', sans-serif; }
.card { width: min(390px, 100%); background: #ffffff; border: 1px solid #dcded5; padding: 34px 30px; }
.mark { width: 44px; height: 44px; display: grid; place-items: center; border: 1px solid #d8d4c7; color: #34483b; font-size: 20px; font-weight: 700; margin-bottom: 24px; }
.overline { display: block; font-size: 10px; font-weight: 800; letter-spacing: 1.8px; color: #8f9188; }
h1 { font: 500 34px/1.1 'Fraunces', Georgia, serif; letter-spacing: -1.7px; color: #34483b; margin: 8px 0 10px; }
.hint { font-size: 13px; line-height: 1.7; color: #7d897f; margin: 0 0 24px; }
label { display: block; font-size: 11px; font-weight: 800; color: #566256; margin-bottom: 7px; }
input { width: 100%; border: 1px solid #dcded5; background: #ffffff; color: inherit; padding: 11px 12px; font-size: 16px; outline: 0; }
input:focus { border-color: #997b60; }
button { width: 100%; margin-top: 16px; min-height: 44px; border: 1px solid #34483b; background: #34483b; color: #ffffff; font-size: 12px; font-weight: 800; letter-spacing: .4px; cursor: pointer; }
button:hover { background: #26392e; }
.error { border: 1px solid #dbb9ae; background: #f7ebe6; color: #a43d31; font-size: 12px; line-height: 1.6; padding: 10px 12px; margin: 0 0 16px; }
.foot { margin-top: 20px; font-size: 11px; line-height: 1.6; color: #a6ada3; }
@media (prefers-color-scheme: dark) {
body { background: #141619; color: #e6e9e4; }
.card { background: #1a1d20; border-color: #2e3336; }
.mark { border-color: #3a4145; color: #8eac91; }
h1 { color: #cfe0d1; }
.overline, .hint, .foot { color: #99a69a; }
label { color: #a6ada3; }
input { background: #141619; border-color: #2e3336; }
button { background: #405a48; border-color: #405a48; }
button:hover { background: #4b6a55; }
.error { background: #2a1d1a; border-color: #5c3a32; color: #e0a094; }
}
</style>
</head>
<body>
<main class="card">
<div class="mark" aria-hidden="true">A</div>
<span class="overline">DIGITALES FAMILIENARCHIV</span>
<h1>Aktenwerk</h1>
<p class="hint">Diese Anwendung ist durch einen Zugangscode geschützt. Ohne Zugangscode bleiben Archiv und API geschlossen.</p>
${error}
<form method="post" action="/api/auth/login">
<label for="password">Zugangscode</label>
<input id="password" name="password" type="password" autocomplete="current-password" autofocus required/>
<button type="submit">Anmelden</button>
</form>
<p class="foot">Der Zugang bleibt auf diesem Gerät 14 Tage gültig.</p>
</main>
</body>
</html>`
}
export function authMiddleware(req: IncomingMessage, res: ServerResponse, next: () => void): void {
  const target = req.url || '/'
  const pathname = target.split('?')[0]
  if (pathname === '/api/auth/status') { sendJson(res, 200, { authenticated: sessionValid(sessionCookie(req)) }); return }
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    handleLogin(req, res).catch(error => sendJson(res, 400, { error: error instanceof Error ? error.message : 'Anmeldung fehlgeschlagen.' }))
    return
  }
  if (sessionValid(sessionCookie(req))) { next(); return }
  // Freigabe-Links sind bewusst ohne den Archiv-Zugangscode erreichbar. Der
  // Link selbst ist das Geheimnis; die API prüft Ablauf, Widerruf und Passwort.
  if (pathname === '/share' || pathname.startsWith('/share/') || pathname.startsWith('/api/share/')) { next(); return }
  const method = req.method || 'GET'
  if ((method === 'GET' || method === 'HEAD') && openStatic(pathname)) { next(); return }
  const accept = String(req.headers.accept || '')
  const html = (method === 'GET' || method === 'HEAD') && !pathname.startsWith('/api/') && (accept.includes('text/html') || pathname === '/')
  if (html) {
    const page = loginPage(target.includes('zugang=fehler'))
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Content-Length': Buffer.byteLength(page) })
    res.end(method === 'HEAD' ? undefined : page)
    return
  }
  sendJson(res, 401, { error: 'Anmeldung erforderlich.' })
}
export function authPlugin(): Plugin {
  return {
    name: 'aktenwerk-auth',
    configureServer(server) { server.middlewares.use(authMiddleware) },
    configurePreviewServer(server) { server.middlewares.use(authMiddleware) },
  }
}
