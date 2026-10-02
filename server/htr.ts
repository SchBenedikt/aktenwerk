import type { IncomingMessage, ServerResponse } from 'node:http'
import { Buffer } from 'node:buffer'
import type { Plugin } from 'vite'

const tokenUrl = 'https://account.readcoop.eu/auth/realms/readcoop/protocol/openid-connect/token'
const apiBase = 'https://transkribus.eu/processing/v2/processes'
let session: { accessToken: string; refreshToken?: string; expiresAt: number; username: string } | null = null
function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}
async function body(req: IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = []; let size = 0
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += part.length
    if (size > max) throw new Error('Datei oder Anfrage ist zu groß.')
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}
async function token(parameters: URLSearchParams) {
  const response = await fetch(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: parameters })
  const data = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok || typeof data.access_token !== 'string') throw new Error(`Transkribus-Anmeldung fehlgeschlagen (HTTP ${response.status}). Ein Scholar-Tarif oder höher ist für die API erforderlich.`)
  return data
}
async function accessToken(): Promise<string> {
  if (!session) throw new Error('Transkribus ist nicht verbunden.')
  if (session.expiresAt > Date.now() + 15000) return session.accessToken
  if (!session.refreshToken) throw new Error('Transkribus-Sitzung abgelaufen. Bitte neu verbinden.')
  const data = await token(new URLSearchParams({ grant_type: 'refresh_token', client_id: 'processing-api-client', refresh_token: session.refreshToken }))
  session.accessToken = String(data.access_token)
  session.refreshToken = typeof data.refresh_token === 'string' ? data.refresh_token : session.refreshToken
  session.expiresAt = Date.now() + Number(data.expires_in || 300) * 1000
  return session.accessToken
}
async function upstream(url: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${await accessToken()}`, ...init.headers }, redirect: 'manual' })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(`Transkribus-Anfrage fehlgeschlagen (HTTP ${response.status}): ${String(data.message || data.reasonPhrase || '').slice(0, 180)}`)
  return data as Record<string, unknown>
}
async function route(req: IncomingMessage, res: ServerResponse) {
  const origin = req.headers.origin
  if (origin && new URL(origin).host !== req.headers.host) { send(res, 403, { error: 'Fremde Herkunft nicht erlaubt.' }); return }
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
  if (url.pathname === '/api/htr/status' && req.method === 'GET') { send(res, 200, { connected: Boolean(session), username: session?.username }); return }
  if (url.pathname === '/api/htr/connect' && req.method === 'POST') {
    const input = JSON.parse((await body(req, 10000)).toString('utf8'))
    const username = String(input.username || '').trim(), password = String(input.password || '')
    if (!username || !password) throw new Error('Benutzername und Passwort fehlen.')
    const data = await token(new URLSearchParams({ grant_type: 'password', client_id: 'processing-api-client', username, password }))
    session = { accessToken: String(data.access_token), refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : undefined, expiresAt: Date.now() + Number(data.expires_in || 300) * 1000, username }
    send(res, 200, { connected: true, username }); return
  }
  if (url.pathname === '/api/htr/disconnect' && req.method === 'POST') { session = null; send(res, 200, { connected: false }); return }
  if (!session) { send(res, 409, { error: 'Transkribus ist nicht verbunden.' }); return }
  if (url.pathname === '/api/htr/jobs' && req.method === 'POST') {
    const modelId = Number(url.searchParams.get('model'))
    if (!Number.isSafeInteger(modelId) || modelId < 1) throw new Error('Ungültige Modell-ID.')
    const type = String(req.headers['content-type'] || '')
    if (!['image/jpeg', 'image/png', 'image/tiff'].includes(type)) throw new Error('Transkribus unterstützt JPEG, PNG und TIFF.')
    const bytes = await body(req, 20 * 1024 * 1024)
    const result = await upstream(apiBase, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { textRecognition: { htrId: modelId } }, image: { base64: bytes.toString('base64') } }) })
    send(res, 200, { processId: result.processId, status: result.status }); return
  }
  const match = url.pathname.match(/^\/api\/htr\/jobs\/(\d+)$/)
  if (match && req.method === 'GET') {
    const result = await upstream(`${apiBase}/${match[1]}`)
    const content = result.content as { text?: string; regions?: Array<{ lines?: Array<{ text?: string }> }> } | undefined
    const text = content?.text || content?.regions?.flatMap(region => region.lines?.map(line => line.text || '') || []).join('\n') || ''
    send(res, 200, { processId: result.processId, status: result.status, text, message: result.message || '' }); return
  }
  send(res, 404, { error: 'Nicht gefunden.' })
}
export function htrPlugin(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url?.startsWith('/api/htr/')) { next(); return }
    route(req, res).catch(error => send(res, 400, { error: error instanceof Error ? error.message : 'HTR-Fehler.' }))
  }
  return { name: 'aktenwerk-htr', configureServer(server) { server.middlewares.use(middleware) }, configurePreviewServer(server) { server.middlewares.use(middleware) } }
}
