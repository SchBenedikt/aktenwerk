type Env = { ARCHIVE_BUCKET?: R2Bucket; AKTENWERK_WEBDAV_URL?: string; AKTENWERK_WEBDAV_USERNAME?: string; AKTENWERK_WEBDAV_PASSWORD?: string; AKTENWERK_API_ORIGIN?: string; AKTENWERK_CF_ACCESS_CLIENT_ID?: string; AKTENWERK_CF_ACCESS_CLIENT_SECRET?: string }
type Storage = { bucket?: R2Bucket; dav?: { root: URL; username: string; password: string }; provider: 'R2' | 'WebDAV' }
import { proxyToLocalApp } from '../../lib/local-origin'

const initialManifest = () => ({
  format: 'aktenwerk-webdav', version: 2,
  idFormat: { prefix: 'AF', separator: '-', padding: 5, nextNumber: 1 },
  documentTypes: ['Brief', 'Urkunde', 'Foto', 'Tagebuch', 'Postkarte', 'Zeitung', 'Notiz', 'Sonstiges'],
  sequence: 0, documents: [], personSequence: 0, people: [], relations: [], researchTasks: [],
})
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
})
const fail = (message: string, status = 400) => json({ error: message }, status)
const safeSegment = (value: string | null, label: string) => {
  if (!value || value === '.' || value === '..' || value.length > 255 || /[\\/\x00-\x1f]/.test(value)) throw new Error(`Ungültige ${label}.`)
  return value
}
const fileKey = (url: URL) => {
  const doc = safeSegment(url.searchParams.get('doc'), 'Dokument-ID')
  const asset = safeSegment(url.searchParams.get('asset'), 'Datei-ID')
  const name = safeSegment(url.searchParams.get('name'), 'Dateiname')
  return { doc, asset, key: `files/${doc}/${asset}--${name}` }
}
async function body(request: Request, maxBytes: number) {
  const announced = Number(request.headers.get('content-length') || 0)
  if (announced > maxBytes) throw new Error('Datei oder Anfrage ist zu groß.')
  const bytes = await request.arrayBuffer()
  if (bytes.byteLength > maxBytes) throw new Error('Datei oder Anfrage ist zu groß.')
  return bytes
}
async function snapshot(bucket: R2Bucket) {
  const current = await bucket.get('archive.json')
  if (!current) return { manifest: initialManifest(), etag: null }
  return { manifest: await current.json<Record<string, unknown>>(), etag: current.httpEtag }
}
function storage(env: Env): Storage | null {
  if (env.ARCHIVE_BUCKET) return { bucket: env.ARCHIVE_BUCKET, provider: 'R2' }
  if (!env.AKTENWERK_WEBDAV_URL || !env.AKTENWERK_WEBDAV_USERNAME || !env.AKTENWERK_WEBDAV_PASSWORD) return null
  const root = new URL(env.AKTENWERK_WEBDAV_URL)
  if (root.protocol !== 'https:' || root.username || root.password || root.search || root.hash) throw new Error('Die konfigurierte WebDAV-URL muss HTTPS ohne Zugangsdaten oder Parameter verwenden.')
  if (!root.pathname.endsWith('/')) root.pathname += '/'
  return { dav: { root, username: env.AKTENWERK_WEBDAV_USERNAME, password: env.AKTENWERK_WEBDAV_PASSWORD }, provider: 'WebDAV' }
}
function davUrl(dav: NonNullable<Storage['dav']>, key: string) {
  return new URL(key.split('/').map(encodeURIComponent).join('/'), dav.root)
}
async function davFetch(dav: NonNullable<Storage['dav']>, key: string, method: string, body?: BodyInit, extra: Record<string, string> = {}) {
  const credentials = new TextEncoder().encode(`${dav.username}:${dav.password}`)
  let raw = ''; for (const byte of credentials) raw += String.fromCharCode(byte)
  return fetch(davUrl(dav, key), { method, headers: { Authorization: `Basic ${btoa(raw)}`, ...extra }, body, redirect: 'manual' })
}
async function readSnapshot(store: Storage) {
  if (store.bucket) return snapshot(store.bucket)
  const response = await davFetch(store.dav!, 'archive.json', 'GET')
  if (response.status === 404) return { manifest: initialManifest(), etag: null }
  if (!response.ok) throw new Error(`WebDAV-Archiv nicht erreichbar (HTTP ${response.status}).`)
  return { manifest: await response.json() as Record<string, unknown>, etag: response.headers.get('etag') }
}
async function writeSnapshot(store: Storage, bytes: ArrayBuffer, expected: string | null) {
  if (store.bucket) {
    const current = await store.bucket.head('archive.json')
    if (current && (!expected || expected !== current.httpEtag)) return false
    if (!current && expected) return false
    const onlyIf = current ? { etagMatches: current.etag } : new Headers({ 'If-None-Match': '*' })
    return Boolean(await store.bucket.put('archive.json', bytes, { onlyIf, httpMetadata: { contentType: 'application/json' } }))
  }
  const response = await davFetch(store.dav!, 'archive.json', 'PUT', bytes, { 'Content-Type': 'application/json', ...(expected ? { 'If-Match': expected } : { 'If-None-Match': '*' }) })
  if (response.status === 412) return false
  if (!response.ok) throw new Error(`WebDAV-Archiv konnte nicht gespeichert werden (HTTP ${response.status}).`)
  return true
}
async function getFile(store: Storage, key: string) {
  if (store.bucket) {
    const object = await store.bucket.get(key)
    return object ? new Response(object.body, { headers: { 'Content-Type': object.httpMetadata?.contentType || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }) : null
  }
  const response = await davFetch(store.dav!, key, 'GET')
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`WebDAV-Datei nicht erreichbar (HTTP ${response.status}).`)
  return new Response(response.body, { headers: { 'Content-Type': response.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
}
async function putFile(store: Storage, key: string, bytes: ArrayBuffer, type: string) {
  if (store.bucket) { await store.bucket.put(key, bytes, { httpMetadata: { contentType: type } }); return }
  const directory = key.slice(0, key.lastIndexOf('/'))
  if (directory) {
    const parts = directory.split('/')
    for (let index = 1; index <= parts.length; index++) {
      const response = await davFetch(store.dav!, `${parts.slice(0, index).join('/')}/`, 'MKCOL')
      if (![201, 405].includes(response.status)) throw new Error(`WebDAV-Ordner konnte nicht angelegt werden (HTTP ${response.status}).`)
    }
  }
  const response = await davFetch(store.dav!, key, 'PUT', bytes, { 'Content-Type': type })
  if (!response.ok) throw new Error(`WebDAV-Datei konnte nicht gespeichert werden (HTTP ${response.status}).`)
}
async function deleteFile(store: Storage, key: string) {
  if (store.bucket) { await store.bucket.delete(key); return }
  const response = await davFetch(store.dav!, key, 'DELETE')
  if (!response.ok && response.status !== 404) throw new Error(`WebDAV-Datei konnte nicht gelöscht werden (HTTP ${response.status}).`)
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url)
  const origin = request.headers.get('origin')
  if (origin && origin !== url.origin) return fail('Fremde Herkunft nicht erlaubt.', 403)
  const local = await proxyToLocalApp(request, env)
  if (local) return local
  try {
    const store = storage(env)
    if (!store) return fail('Cloudflare-Archiv nicht eingerichtet: R2-Bindung ARCHIVE_BUCKET oder die drei AKTENWERK_WEBDAV_*-Secrets im Pages-Projekt setzen und neu deployen.', 503)
    if (url.pathname === '/api/webdav/status' && request.method === 'GET') return json({ connected: true, mode: 'cloud', provider: store.provider })
    if (url.pathname === '/api/webdav/snapshot' && request.method === 'GET') return json(await readSnapshot(store))
    if (url.pathname === '/api/webdav/snapshot' && request.method === 'PUT') {
      const bytes = await body(request, 5 * 1024 * 1024)
      const manifest = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>
      if (manifest.format !== 'aktenwerk-webdav' || manifest.version !== 2 || !Array.isArray(manifest.documents) || !Array.isArray(manifest.people) || !Array.isArray(manifest.relations) || !Array.isArray(manifest.researchTasks)) return fail('Ungültiges Archivformat.')
      const expected = request.headers.get('if-match')
      if (!await writeSnapshot(store, bytes, expected)) return fail('Das Cloud-Archiv wurde in einem anderen Tab geändert. Bitte neu laden und erneut versuchen.', 412)
      return json({ saved: true })
    }
    if (url.pathname === '/api/webdav/file') {
      const { doc, asset, key } = fileKey(url)
      if (request.method === 'GET') {
        const { manifest } = await readSnapshot(store)
        const document = (manifest.documents as Array<{ id: string; assets: Array<{ id: string }> }>).find(item => item.id === doc)
        if (!document?.assets.some(item => item.id === asset)) return fail('Datei im Cloud-Archiv nicht gefunden.', 404)
        return await getFile(store, key) || fail('Datei im Cloud-Archiv nicht gefunden.', 404)
      }
      if (request.method === 'PUT') {
        const bytes = await body(request, 100 * 1024 * 1024)
        await putFile(store, key, bytes, request.headers.get('content-type') || 'application/octet-stream')
        return json({ saved: true })
      }
      if (request.method === 'DELETE') { await deleteFile(store, key); return json({ deleted: true }) }
    }
    if (url.pathname === '/api/webdav/backup' && request.method === 'POST') {
      const bytes = await body(request, 100 * 1024 * 1024)
      const marker = new Uint8Array(bytes).slice(0, 4)
      if (marker[0] !== 80 || marker[1] !== 75 || marker[2] !== 3 || marker[3] !== 4) return fail('Bitte ein gültiges ZIP-Backup übertragen.')
      const name = `aktenwerk-vollbackup-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}.zip`
      const path = `backups/${name}`
      await putFile(store, path, bytes, 'application/zip')
      return json({ saved: true, path, size: bytes.byteLength })
    }
    if (url.pathname === '/api/webdav/connect' || url.pathname === '/api/webdav/disconnect' || url.pathname === '/api/webdav/local/reset') {
      return fail('Die Cloudflare-Version verwendet einen fest konfigurierten R2- oder WebDAV-Speicher. Interaktives Verbinden und Trennen ist nur im eigenen App-Server verfügbar.', 501)
    }
    return fail('Nicht gefunden.', 404)
  } catch (error) { return fail(error instanceof Error ? error.message : 'Cloud-Archiv-Fehler.', 400) }
}
