type Env = { ARCHIVE_BUCKET?: R2Bucket; AKTENWERK_WEBDAV_URL?: string; AKTENWERK_WEBDAV_USERNAME?: string; AKTENWERK_WEBDAV_PASSWORD?: string; AKTENWERK_API_ORIGIN?: string; AKTENWERK_CF_ACCESS_CLIENT_ID?: string; AKTENWERK_CF_ACCESS_CLIENT_SECRET?: string }
type Storage = { bucket?: R2Bucket; dav?: { root: URL; username: string; password: string }; provider: 'R2' | 'WebDAV' }
type SplitIndex = { format: 'aktenwerk-webdav'; version: 3; storage: 'split-v1'; idFormat: unknown; documentTypes: string[]; sequence: number; personSequence: number; records: Record<'documents' | 'people' | 'relations' | 'researchTasks', Record<string, string>> }
import { proxyToLocalApp } from '../../lib/local-origin'
import { originRejection } from '../../lib/origin'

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
  const limit = `Die Übertragung ist zu groß (Höchstgrenze ${Math.round(maxBytes / 1048576)} MB pro Anfrage).`
  const announced = Number(request.headers.get('content-length') || 0)
  if (announced > maxBytes) throw new Error(limit)
  const bytes = await request.arrayBuffer()
  if (bytes.byteLength > maxBytes) throw new Error(limit)
  return bytes
}
async function rawSnapshot(store: Storage) {
  if (!store.bucket) {
    const response = await davFetch(store.dav!, 'archive.json', 'GET')
    if (response.status === 404) return { manifest: initialManifest(), etag: null as string | null }
    if (!response.ok) throw new Error(`WebDAV-Archiv nicht erreichbar (HTTP ${response.status}).`)
    return { manifest: await response.json() as Record<string, unknown>, etag: normalizeDavEtag(response.headers.get('etag')) }
  }
  return snapshot(store.bucket)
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
function normalizeDavEtag(value: string | null | undefined) {
  return value ? value.replace(/-gzip(?="?$)/, '') : null
}
const recordKinds = ['documents', 'people', 'relations', 'researchTasks'] as const
function isSplitIndex(value: any): value is SplitIndex { return value?.format === 'aktenwerk-webdav' && value.version === 3 && value.storage === 'split-v1' && value.records && recordKinds.every(kind => value.records[kind] && typeof value.records[kind] === 'object') }
function recordsOf(kind: typeof recordKinds[number], manifest: any): Record<string, unknown> {
  const collection = kind === 'researchTasks' ? manifest.researchTasks : manifest[kind]
  return Object.fromEntries((collection || []).map((item: any) => [item.id, item]))
}
function recordKey(kind: typeof recordKinds[number], id: string, hash: string) { return `records/${kind}/${id}/${hash}.json` }
async function writeSplitRecords(store: Storage, manifest: any, previous?: SplitIndex['records']) {
  const refs: SplitIndex['records'] = { documents: {}, people: {}, relations: {}, researchTasks: {} }
  for (const kind of recordKinds) {
    const items = Object.entries(recordsOf(kind, manifest))
    const written = await Promise.all(items.map(async ([id, item]) => {
      const bytes = new TextEncoder().encode(JSON.stringify(item))
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('')
      if (previous?.[kind]?.[id] !== hash) await putFile(store, recordKey(kind, id, hash), bytes.buffer, 'application/json')
      return [id, hash] as const
    }))
    refs[kind] = Object.fromEntries(written)
  }
  return refs
}
async function loadSplitManifest(store: Storage, index: SplitIndex) {
  const collections = await Promise.all(recordKinds.map(async kind => {
    const items = await Promise.all(Object.entries(index.records[kind]).map(async ([id, hash]) => {
      const response = await getFile(store, recordKey(kind, id, hash))
      if (!response) throw new Error(`Archivdatensatz ${id} fehlt.`)
      return response.json()
    }))
    return [kind, items] as const
  }))
  const data = Object.fromEntries(collections)
  return { format: index.format, version: 2, idFormat: index.idFormat, documentTypes: index.documentTypes, sequence: index.sequence, personSequence: index.personSequence, ...data }
}
function makeSplitIndex(manifest: any, records: SplitIndex['records']): SplitIndex {
  return { format: 'aktenwerk-webdav', version: 3, storage: 'split-v1', idFormat: manifest.idFormat, documentTypes: manifest.documentTypes || [], sequence: manifest.sequence || 0, personSequence: manifest.personSequence || 0, records }
}
async function writeIndex(store: Storage, index: SplitIndex, expected: string | null) {
  const bytes = new TextEncoder().encode(JSON.stringify(index))
  if (store.bucket) {
    const current = await store.bucket.head('archive.json')
    if ((current?.httpEtag || null) !== expected) return false
    const onlyIf = current ? { etagMatches: current.etag } : new Headers({ 'If-None-Match': '*' })
    return Boolean(await store.bucket.put('archive.json', bytes, { onlyIf, httpMetadata: { contentType: 'application/json' } }))
  }
  const response = await davFetch(store.dav!, 'archive.json', 'PUT', bytes, { 'Content-Type': 'application/json', ...(expected ? { 'If-Match': expected } : { 'If-None-Match': '*' }) })
  if (response.status === 412) return false
  if (!response.ok) throw new Error(`WebDAV-Archivindex konnte nicht gespeichert werden (HTTP ${response.status}).`)
  return true
}
async function writeSnapshot(store: Storage, manifest: any, expected: string | null) {
  const current = await rawSnapshot(store)
  if (current.etag !== expected) return false
  const previous = isSplitIndex(current.manifest) ? current.manifest.records : undefined
  const records = await writeSplitRecords(store, manifest, previous)
  return writeIndex(store, makeSplitIndex(manifest, records), expected)
}
async function readSnapshot(store: Storage, migrate = true): Promise<{ manifest: Record<string, unknown>; etag: string | null }> {
  const current = await rawSnapshot(store)
  if (current.etag === null) return { manifest: current.manifest, etag: null }
  if (isSplitIndex(current.manifest)) return { manifest: await loadSplitManifest(store, current.manifest), etag: current.etag }
  const legacy = current.manifest as any
  if (legacy.format !== 'aktenwerk-webdav' || ![1, 2].includes(legacy.version) || !Array.isArray(legacy.documents)) throw new Error('Das Cloud-Archiv hat ein unbekanntes Format.')
  const manifest = { ...legacy, version: 2, people: legacy.people || [], relations: legacy.relations || [], researchTasks: legacy.researchTasks || [] }
  if (!migrate) return { manifest, etag: current.etag }
  if (!await writeSnapshot(store, manifest, current.etag)) {
    const latest = await rawSnapshot(store)
    if (!isSplitIndex(latest.manifest)) throw new Error('Das Cloud-Archiv wurde gleichzeitig geändert. Bitte erneut laden.')
    return { manifest: await loadSplitManifest(store, latest.manifest), etag: latest.etag }
  }
  const latest = await rawSnapshot(store)
  if (!isSplitIndex(latest.manifest)) throw new Error('Der geteilte Archivindex konnte nicht bestätigt werden.')
  return { manifest: await loadSplitManifest(store, latest.manifest), etag: latest.etag }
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
  const blocked = originRejection(request)
  if (blocked) return fail(blocked, 403)
  const local = await proxyToLocalApp(request, env)
  if (local) return local
  try {
    const store = storage(env)
    if (!store) return fail('Cloudflare-Archiv nicht eingerichtet: R2-Bindung ARCHIVE_BUCKET oder die drei AKTENWERK_WEBDAV_*-Secrets im Pages-Projekt setzen und neu deployen.', 503)
    if (url.pathname === '/api/webdav/status' && request.method === 'GET') return json({ connected: true, mode: 'cloud', provider: store.provider })
    if (url.pathname === '/api/webdav/revision' && request.method === 'GET') {
      const current = await rawSnapshot(store)
      return json({ revision: current.etag || JSON.stringify(current.manifest) })
    }
    if (url.pathname === '/api/webdav/snapshot' && request.method === 'GET') return json(await readSnapshot(store))
    if (url.pathname === '/api/webdav/snapshot' && request.method === 'PUT') {
      const bytes = await body(request, 5 * 1024 * 1024)
      const manifest = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>
      if (manifest.format !== 'aktenwerk-webdav' || manifest.version !== 2 || !Array.isArray(manifest.documents) || !Array.isArray(manifest.people) || !Array.isArray(manifest.relations) || !Array.isArray(manifest.researchTasks)) return fail('Ungültiges Archivformat.')
      const expected = request.headers.get('if-match')
      if (!await writeSnapshot(store, manifest, expected)) return fail('Das Cloud-Archiv wurde in einem anderen Tab geändert. Bitte neu laden und erneut versuchen.', 412)
      return json({ saved: true })
    }
    if (url.pathname === '/api/webdav/file') {
      const { doc, asset, key } = fileKey(url)
      if (request.method === 'GET') {
        const { manifest } = await readSnapshot(store)
        const document = (manifest.documents as Array<{ id: string; assets: Array<{ id: string; type?: string }> }>).find(item => item.id === doc)
        const meta = document?.assets.find(item => item.id === asset)
        if (!meta) return fail('Datei im Cloud-Archiv nicht gefunden.', 404)
        const file = await getFile(store, key)
        if (!file) return fail('Datei im Cloud-Archiv nicht gefunden.', 404)
        const stored = file.headers.get('content-type') || ''
        if (meta.type && (!stored || stored.includes('octet-stream'))) {
          return new Response(await file.arrayBuffer(), { headers: { 'Content-Type': meta.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
        }
        return file
      }
      if (request.method === 'PUT') {
        const bytes = await body(request, 100 * 1024 * 1024)
        await putFile(store, key, bytes, request.headers.get('content-type') || 'application/octet-stream')
        return json({ saved: true })
      }
      if (request.method === 'DELETE') { await deleteFile(store, key); return json({ deleted: true }) }
    }
    if (url.pathname === '/api/webdav/pdf') {
      const doc = safeSegment(url.searchParams.get('doc'), 'Dokument-ID')
      const key = `derived/${doc}/document.pdf`
      if (request.method === 'GET') return await getFile(store, key) || fail('PDF-Nutzungskopie nicht gefunden.', 404)
      if (request.method === 'PUT') { await putFile(store, key, await body(request, 100 * 1024 * 1024), 'application/pdf'); return json({ saved: true }) }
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
