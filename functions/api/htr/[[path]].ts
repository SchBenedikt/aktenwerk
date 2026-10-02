type Env = { AKTENWERK_SESSION_SECRET?: string; AKTENWERK_API_ORIGIN?: string; AKTENWERK_CF_ACCESS_CLIENT_ID?: string; AKTENWERK_CF_ACCESS_CLIENT_SECRET?: string }
type Session = { accessToken: string; refreshToken?: string; expiresAt: number; username: string }
import { proxyToLocalApp } from '../../lib/local-origin'
const tokenUrl = 'https://account.readcoop.eu/auth/realms/readcoop/protocol/openid-connect/token'
const apiBase = 'https://transkribus.eu/processing/v2/processes'
const cookieName = 'aktenwerk_htr'
const json = (value: unknown, status = 200, cookie?: string) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(cookie ? { 'Set-Cookie': cookie } : {}) },
})
const fail = (message: string, status = 400) => json({ error: message }, status)
function base64url(bytes: Uint8Array): string {
  let raw = ''; for (const byte of bytes) raw += String.fromCharCode(byte)
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function unbase64url(value: string): Uint8Array<ArrayBuffer> {
  const raw = atob(value.replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}
function base64(bytes: Uint8Array) { let raw = ''; for (const byte of bytes) raw += String.fromCharCode(byte); return btoa(raw) }
async function key(secret: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
async function encode(session: Session, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(secret), new TextEncoder().encode(JSON.stringify(session)))
  return `${base64url(iv)}.${base64url(new Uint8Array(encrypted))}`
}
async function decode(value: string, secret: string): Promise<Session | null> {
  try {
    const [iv, encrypted] = value.split('.')
    const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unbase64url(iv) }, await key(secret), unbase64url(encrypted))
    return JSON.parse(new TextDecoder().decode(raw)) as Session
  } catch { return null }
}
const cookie = (value: string, maxAge = 28800) => `${cookieName}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/api/htr; Max-Age=${maxAge}`
async function token(parameters: URLSearchParams) {
  const response = await fetch(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: parameters })
  const data = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok || typeof data.access_token !== 'string') throw new Error(`Transkribus-Anmeldung fehlgeschlagen (HTTP ${response.status}). API-Zugriff benötigt Scholar oder höher.`)
  return data
}
async function accessToken(session: Session) {
  if (session.expiresAt > Date.now() + 15000) return session
  if (!session.refreshToken) throw new Error('Transkribus-Sitzung abgelaufen. Bitte neu verbinden.')
  const data = await token(new URLSearchParams({ grant_type: 'refresh_token', client_id: 'processing-api-client', refresh_token: session.refreshToken }))
  return { ...session, accessToken: String(data.access_token), refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : session.refreshToken, expiresAt: Date.now() + Number(data.expires_in || 300) * 1000 }
}
async function upstream(url: string, session: Session, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${session.accessToken}`, ...init.headers }, redirect: 'manual' })
  const data = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) throw new Error(`Transkribus-Anfrage fehlgeschlagen (HTTP ${response.status}): ${String(data.message || data.reasonPhrase || '').slice(0, 180)}`)
  return data
}
export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url)
  const origin = request.headers.get('origin')
  if (origin && origin !== url.origin) return fail('Fremde Herkunft nicht erlaubt.', 403)
  const local = await proxyToLocalApp(request, env)
  if (local) return local
  const secret = env.AKTENWERK_SESSION_SECRET
  if (!secret || secret.length < 32) return fail('Transkribus in Cloudflare nicht eingerichtet: AKTENWERK_SESSION_SECRET als Secret mit mindestens 32 zufälligen Zeichen setzen und neu deployen.', 503)
  try {
    const stored = request.headers.get('cookie')?.split(';').map(item => item.trim()).find(item => item.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1) || ''
    const existing = stored ? await decode(stored, secret) : null
    if (url.pathname === '/api/htr/status' && request.method === 'GET') return json({ connected: Boolean(existing), username: existing?.username })
    if (url.pathname === '/api/htr/connect' && request.method === 'POST') {
      const input = await request.json() as { username?: string; password?: string }
      const username = String(input.username || '').trim(), password = String(input.password || '')
      if (!username || !password) return fail('Benutzername und Passwort fehlen.')
      const data = await token(new URLSearchParams({ grant_type: 'password', client_id: 'processing-api-client', username, password }))
      const session: Session = { accessToken: String(data.access_token), refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : undefined, expiresAt: Date.now() + Number(data.expires_in || 300) * 1000, username }
      return json({ connected: true, username }, 200, cookie(await encode(session, secret)))
    }
    if (url.pathname === '/api/htr/disconnect' && request.method === 'POST') return json({ connected: false }, 200, cookie('', 0))
    if (!existing) return fail('Transkribus ist nicht verbunden.', 409)
    const session = await accessToken(existing)
    let result: Record<string, unknown>
    if (url.pathname === '/api/htr/jobs' && request.method === 'POST') {
      const modelId = Number(url.searchParams.get('model'))
      if (!Number.isSafeInteger(modelId) || modelId < 1) return fail('Ungültige Modell-ID.')
      const type = request.headers.get('content-type') || ''
      if (!['image/jpeg', 'image/png', 'image/tiff'].includes(type)) return fail('Transkribus unterstützt JPEG, PNG und TIFF.')
      const bytes = await request.arrayBuffer()
      if (bytes.byteLength > 20 * 1024 * 1024) return fail('Bild ist größer als 20 MB.')
      result = await upstream(apiBase, session, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { textRecognition: { htrId: modelId } }, image: { base64: base64(new Uint8Array(bytes)) } }) })
      return json({ processId: result.processId, status: result.status }, 200, cookie(await encode(session, secret)))
    }
    const match = url.pathname.match(/^\/api\/htr\/jobs\/(\d+)$/)
    if (match && request.method === 'GET') {
      result = await upstream(`${apiBase}/${match[1]}`, session)
      const content = result.content as { text?: string; regions?: Array<{ lines?: Array<{ text?: string }> }> } | undefined
      const text = content?.text || content?.regions?.flatMap(region => region.lines?.map(line => line.text || '') || []).join('\n') || ''
      return json({ processId: result.processId, status: result.status, text, message: result.message || '' }, 200, cookie(await encode(session, secret)))
    }
    return fail('Nicht gefunden.', 404)
  } catch (error) { return fail(error instanceof Error ? error.message : 'HTR-Fehler.') }
}
