import type { IncomingMessage, ServerResponse } from 'node:http'
import { rejectOrigin } from './origin'
import { Buffer } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import type { Plugin } from 'vite'
import { localDeleteFile, localDeleteSetting, localGetSetting, localPutSnapshot, localReadFile, localReset, localSaveBackup, localSetSetting, localSnapshot, localWriteFile } from './local'

type Connection = { baseUrl: URL; root: URL; username: string; password: string; folder: string }
type SplitIndex = {
  format: 'aktenwerk-webdav'; version: 3; storage: 'split-v1'
  idFormat: unknown; documentTypes: string[]; sequence: number; personSequence: number
  records: { documents: Record<string, string>; people: Record<string, string>; relations: Record<string, string>; researchTasks: Record<string, string> }
}
let connection: Connection | null = null
let connectionRestored = false
const ensuredFolders = new Map<string, Promise<void>>()
const manifestCache = new Map<string, { etag: string | null; manifest: any }>()
const connectionSetting = 'webdav_connection'
const maxJsonBytes = 5 * 1024 * 1024
const maxFileBytes = 100 * 1024 * 1024
const maxBackupBytes = 250 * 1024 * 1024

function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}
async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    length += part.length
    if (length > max) throw new Error(`Die Übertragung ist zu groß (Höchstgrenze ${Math.round(max / 1048576)} MB pro Anfrage).`)
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}
function urlAt(root: URL, parts: string[]): URL {
  const suffix = parts.map(part => encodeURIComponent(part)).join('/')
  return new URL(`${root.href.replace(/\/$/, '')}/${suffix}`)
}
function authHeaders(config: Connection, extras: Record<string, string> = {}): Headers {
  return new Headers({ Authorization: `Basic ${Buffer.from(`${config.username}:${config.password}`).toString('base64')}`, ...extras })
}
async function dav(config: Connection, method: string, path: string[], body?: Buffer | string, extras: Record<string, string> = {}): Promise<Response> {
  return fetch(urlAt(config.root, path), { method, headers: authHeaders(config, extras), body, redirect: 'manual' })
}
async function ensureFolder(config: Connection, parts: string[]) {
  for (let i = 1; i <= parts.length; i++) {
    const path = parts.slice(0, i)
    const key = `${config.root.href}|${path.join('/')}`
    let pending = ensuredFolders.get(key)
    if (!pending) {
      pending = (async () => {
        const created = await dav(config, 'MKCOL', path)
        if (![201, 405].includes(created.status)) throw new Error(`WebDAV-Ordner konnte nicht erstellt werden (HTTP ${created.status}).`)
      })()
      ensuredFolders.set(key, pending)
      pending.catch(() => ensuredFolders.delete(key))
    }
    await pending
  }
}
function normalizeDavEtag(value: string | null | undefined): string | null {
  return value ? value.replace(/-gzip(?="?$)/, '') : null
}
const recordKinds = ['documents', 'people', 'relations', 'researchTasks'] as const
type RecordKind = typeof recordKinds[number]
function splitIndex(value: any): value is SplitIndex {
  return value?.format === 'aktenwerk-webdav' && value?.version === 3 && value?.storage === 'split-v1' && value?.records && recordKinds.every(kind => value.records[kind] && typeof value.records[kind] === 'object')
}
function recordKey(kind: RecordKind, id: string, hash: string) { return ['records', kind, id, `${hash}.json`] }
function recordMap(kind: RecordKind, manifest: any): Record<string, unknown> {
  if (kind === 'documents') return Object.fromEntries((manifest.documents || []).map((item: any) => [item.id, item]))
  if (kind === 'people') return Object.fromEntries((manifest.people || []).map((item: any) => [item.id, item]))
  if (kind === 'relations') return Object.fromEntries((manifest.relations || []).map((item: any) => [item.id, item]))
  return Object.fromEntries((manifest.researchTasks || []).map((item: any) => [item.id, item]))
}
async function writeRecord(config: Connection, kind: RecordKind, id: string, record: unknown, previousHash?: string): Promise<string> {
  const bytes = Buffer.from(JSON.stringify(record))
  const hash = createHash('sha256').update(bytes).digest('hex')
  if (previousHash === hash) return hash
  const path = recordKey(kind, id, hash)
  await ensureFolder(config, path.slice(0, -1))
  const response = await dav(config, 'PUT', path, bytes, { 'Content-Type': 'application/json', 'If-None-Match': '*' })
  if (!response.ok && response.status !== 412) await remoteError(response, `${kind}-Datensatz speichern`)
  return hash
}
async function readRecord<T>(config: Connection, kind: RecordKind, id: string, hash: string): Promise<T> {
  const response = await dav(config, 'GET', recordKey(kind, id, hash))
  if (!response.ok) await remoteError(response, `${kind}-Datensatz lesen`)
  return await response.json() as T
}
function makeSplitIndex(manifest: any, records: SplitIndex['records']): SplitIndex {
  return { format: 'aktenwerk-webdav', version: 3, storage: 'split-v1', idFormat: manifest.idFormat, documentTypes: manifest.documentTypes || [], sequence: manifest.sequence || 0, personSequence: manifest.personSequence || 0, records }
}
async function saveSplitIndex(config: Connection, index: SplitIndex, etag: string | null) {
  const bytes = Buffer.from(JSON.stringify(index))
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (etag) headers['If-Match'] = etag
  else headers['If-None-Match'] = '*'
  const response = await dav(config, 'PUT', ['archive.json'], bytes, headers)
  if (response.status === 412) throw new Error('Das WebDAV-Archiv wurde gleichzeitig geändert. Bitte neu laden und erneut versuchen.')
  if (!response.ok) await remoteError(response, 'Archivindex speichern')
  return normalizeDavEtag(response.headers.get('etag'))
}
async function writeSplitRecords(config: Connection, manifest: any, previous?: SplitIndex['records']) {
  const records: SplitIndex['records'] = { documents: {}, people: {}, relations: {}, researchTasks: {} }
  for (const kind of recordKinds) {
    const entries = Object.entries(recordMap(kind, manifest))
    const stored = await Promise.all(entries.map(async ([id, record]) => [id, await writeRecord(config, kind, id, record, previous?.[kind]?.[id])] as const))
    records[kind] = Object.fromEntries(stored)
  }
  return records
}
async function loadSplitManifest(config: Connection, index: SplitIndex) {
  const collections = await Promise.all(recordKinds.map(async kind => {
    const entries = await Promise.all(Object.entries(index.records[kind]).map(([id, hash]) => readRecord(config, kind, id, hash)))
    return [kind, entries] as const
  }))
  const data = Object.fromEntries(collections) as Record<RecordKind, unknown[]>
  return {
    format: index.format, version: 2, idFormat: index.idFormat, documentTypes: index.documentTypes,
    sequence: index.sequence, personSequence: index.personSequence, ...data,
  }
}
async function readDavManifest(config: Connection, migrate = true): Promise<{ manifest: any; etag: string | null }> {
  const response = await dav(config, 'GET', ['archive.json'])
  if (response.status === 404) return { manifest: { format: 'aktenwerk-webdav', version: 2, idFormat: { prefix: 'AF', separator: '-', padding: 5, nextNumber: 1 }, documentTypes: ['Brief', 'Urkunde', 'Foto', 'Tagebuch', 'Postkarte', 'Zeitung', 'Notiz', 'Sonstiges'], sequence: 0, documents: [], personSequence: 0, people: [], relations: [], researchTasks: [] }, etag: null }
  if (!response.ok) await remoteError(response, 'Archiv lesen')
  const etag = normalizeDavEtag(response.headers.get('etag'))
  const cached = manifestCache.get(config.root.href)
  if (cached && cached.etag === etag) return { manifest: cached.manifest, etag }
  const stored = await response.json()
  if (splitIndex(stored)) {
    const manifest = await loadSplitManifest(config, stored)
    manifestCache.set(config.root.href, { etag, manifest })
    return { manifest, etag }
  }
  if (stored?.format !== 'aktenwerk-webdav' || ![1, 2].includes(stored?.version) || !Array.isArray(stored?.documents)) throw new Error('Der WebDAV-Ordner enthält kein gültiges Aktenwerk-Archiv.')
  const legacy = { ...stored, version: 2, people: stored.people || [], relations: stored.relations || [], researchTasks: stored.researchTasks || [] }
  if (!migrate) return { manifest: legacy, etag }
  const records = await writeSplitRecords(config, legacy)
  try { await saveSplitIndex(config, makeSplitIndex(legacy, records), etag) }
  catch (error) {
    const latest = await dav(config, 'GET', ['archive.json'])
    if (!latest.ok) throw error
    const latestIndex = await latest.json()
    if (!splitIndex(latestIndex)) throw error
    const latestEtag = normalizeDavEtag(latest.headers.get('etag'))
    const manifest = await loadSplitManifest(config, latestIndex)
    manifestCache.set(config.root.href, { etag: latestEtag, manifest })
    return { manifest, etag: latestEtag }
  }
  const latest = await dav(config, 'GET', ['archive.json'])
  if (!latest.ok) await remoteError(latest, 'Archivindex prüfen')
  const latestEtag = normalizeDavEtag(latest.headers.get('etag'))
  const manifest = await loadSplitManifest(config, await latest.json())
  manifestCache.set(config.root.href, { etag: latestEtag, manifest })
  return { manifest, etag: latestEtag }
}
async function putDavManifest(config: Connection, manifest: any, expected: string | null) {
  const current = await dav(config, 'GET', ['archive.json'])
  const currentEtag = current.ok ? normalizeDavEtag(current.headers.get('etag')) : null
  if ((current.status !== 404 && !current.ok) || currentEtag !== expected) throw new Error('Das WebDAV-Archiv wurde anderswo geändert. Bitte neu laden und erneut versuchen.')
  const oldIndex = current.status === 404 ? null : await current.json().catch(() => null)
  const previous = oldIndex && splitIndex(oldIndex) ? oldIndex.records : undefined
  const records = await writeSplitRecords(config, manifest, previous)
  const etag = await saveSplitIndex(config, makeSplitIndex(manifest, records), expected)
  manifestCache.set(config.root.href, { etag, manifest })
}
function safeSegment(value: string, label: string): string {
  if (!value || value === '.' || value === '..' || value.includes('/') || value.includes('\\')) throw new Error(`Ungültiger ${label}.`)
  return value
}
function fileParts(url: URL): string[] {
  const docId = safeSegment(url.searchParams.get('doc') || '', 'Dokument-ID')
  const assetId = safeSegment(url.searchParams.get('asset') || '', 'Datei-ID')
  const name = safeSegment(url.searchParams.get('name') || '', 'Dateiname').replace(/[\x00-\x1f]/g, '_')
  return ['files', docId, `${assetId}--${name}`]
}
function pdfParts(url: URL): string[] { return ['derived', safeSegment(url.searchParams.get('doc') || '', 'Dokument-ID'), 'document.pdf'] }
async function remoteError(response: Response, action: string): Promise<never> {
  let detail = ''
  try {
    const body = (await response.text()).slice(0, 4096)
    const message = body.match(/<(?:[\w-]+:)?message\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?message>/i)?.[1]
    detail = (message || body).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240)
  } catch { /* ignore */ }
  if (/secure view policy/i.test(detail)) throw new Error('Nextcloud blockiert Downloads in diesem Ordner durch die Secure-View-Richtlinie. Bitte Secure View deaktivieren oder einen Ordner mit Lese- und Schreibrecht wählen.')
  throw new Error(`${action} fehlgeschlagen (HTTP ${response.status})${detail ? `: ${detail}` : ''}.`)
}
async function verifyReadWrite(config: Connection) {
  const name = `.aktenwerk-probe-${randomUUID()}.txt`
  const expected = Buffer.from(`Aktenwerk ${randomUUID()}`)
  try {
    const written = await dav(config, 'PUT', [name], expected, { 'Content-Type': 'text/plain', 'If-None-Match': '*' })
    if (!written.ok) await remoteError(written, 'WebDAV-Schreibtest')
    const read = await dav(config, 'GET', [name])
    if (!read.ok) await remoteError(read, 'WebDAV-Lesetest')
    const actual = Buffer.from(await read.arrayBuffer())
    if (!actual.equals(expected)) throw new Error('Der WebDAV-Lesetest lieferte andere Daten zurück als gespeichert wurden.')
  } finally {
    await dav(config, 'DELETE', [name]).catch(() => {})
  }
}
function sniffContentType(bytes: Buffer): string {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length > 7 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (bytes.length > 11 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  if (bytes.length > 4 && bytes.subarray(0, 4).toString('latin1') === '%PDF') return 'application/pdf'
  if (bytes.length > 7 && ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a))) return 'image/tiff'
  return 'application/octet-stream'
}
function knownType(manifest: unknown, doc: string | null, asset: string | null): string | undefined {
  const documents = (manifest as { documents?: Array<{ id: string; assets: Array<{ id: string; type?: string }> }> } | null)?.documents
  return documents?.find(item => item.id === doc)?.assets?.find(item => item.id === asset)?.type
}
async function route(req: IncomingMessage, res: ServerResponse) {
  const host = req.headers.host || '127.0.0.1'
  const blocked = rejectOrigin(req)
  if (blocked) { send(res, 403, { error: blocked }); return }
  const url = new URL(req.url || '/', `http://${host}`)
  if (!url.pathname.startsWith('/api/webdav/')) { send(res, 404, { error: 'Nicht gefunden.' }); return }
  if (!connectionRestored) {
    connectionRestored = true
    const saved = await localGetSetting<{ url: string; folder: string; username: string; password: string }>(connectionSetting)
    if (saved) {
      const baseUrl = new URL(saved.url)
      const base = new URL(baseUrl.href.endsWith('/') ? baseUrl.href : `${baseUrl.href}/`)
      const folderParts = saved.folder.split('/').filter(Boolean).map(part => safeSegment(part, 'Ordnername'))
      connection = { baseUrl: base, root: urlAt(base, folderParts), username: saved.username, password: saved.password, folder: folderParts.join('/') }
    }
  }
  if (url.pathname === '/api/webdav/status' && req.method === 'GET') {
    send(res, 200, { connected: true, mode: connection ? 'webdav' : 'local', url: connection?.baseUrl.href, folder: connection?.folder, username: connection?.username })
    return
  }
  if (url.pathname === '/api/webdav/revision' && req.method === 'GET') {
    if (!connection) { send(res, 200, { revision: (await localSnapshot()).etag }); return }
    const response = await dav(connection, 'GET', ['archive.json'])
    if (!response.ok) await remoteError(response, 'Archivrevision lesen')
    const bytes = Buffer.from(await response.arrayBuffer())
    send(res, 200, { revision: normalizeDavEtag(response.headers.get('etag')) || `"${createHash('sha256').update(bytes).digest('hex')}"` })
    return
  }
  if (url.pathname === '/api/webdav/connect' && req.method === 'POST') {
    const input = JSON.parse((await readBody(req, maxJsonBytes)).toString('utf8'))
    const baseUrl = new URL(String(input.url || ''))
    if (baseUrl.protocol !== 'https:' && !(baseUrl.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(baseUrl.hostname))) throw new Error('WebDAV benötigt HTTPS (oder localhost für Tests).')
    if (baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) throw new Error('Die WebDAV-URL darf keine Zugangsdaten oder Parameter enthalten.')
    const folderParts = String(input.folder || 'Aktenwerk').split('/').filter(Boolean).map(part => safeSegment(part, 'Ordnername'))
    if (!folderParts.length) throw new Error('Bitte einen Zielordner angeben.')
    const username = String(input.username || '').trim(), password = String(input.password || '')
    if (!username || !password) throw new Error('Benutzername und App-Passwort fehlen.')
    const base = new URL(baseUrl.href.endsWith('/') ? baseUrl.href : `${baseUrl.href}/`)
    const candidate: Connection = { baseUrl: base, root: base, username, password, folder: folderParts.join('/') }
    const check = await fetch(base, { method: 'PROPFIND', headers: authHeaders(candidate, { Depth: '0' }), redirect: 'manual' })
    if (check.status !== 207 && !check.ok) await remoteError(check, 'WebDAV-Anmeldung')
    await ensureFolder(candidate, folderParts)
    candidate.root = urlAt(base, folderParts)
    await verifyReadWrite(candidate)
    const manifest = await dav(candidate, 'GET', ['archive.json'])
    if (manifest.status === 404) {
      const initial = JSON.stringify({ format: 'aktenwerk-webdav', version: 2, idFormat: { prefix: 'AF', separator: '-', padding: 5, nextNumber: 1 }, documentTypes: ['Brief', 'Urkunde', 'Foto', 'Tagebuch', 'Postkarte', 'Zeitung', 'Notiz', 'Sonstiges'], sequence: 0, documents: [], personSequence: 0, people: [], relations: [], researchTasks: [] })
      const saved = await dav(candidate, 'PUT', ['archive.json'], initial, { 'Content-Type': 'application/json', 'If-None-Match': '*' })
      if (!saved.ok) await remoteError(saved, 'Archivdatei anlegen')
    } else if (!manifest.ok) await remoteError(manifest, 'Archivdatei lesen')
    else {
      const existing = await manifest.json().catch(() => null)
      if (splitIndex(existing)) { /* current split-file index */ }
      else if (existing?.format !== 'aktenwerk-webdav' || ![1, 2].includes(existing?.version) || !Array.isArray(existing?.documents)) throw new Error('Der gewählte Ordner enthält kein gültiges Aktenwerk-Archiv.')
    }
    connection = candidate
    ensuredFolders.clear()
    await localSetSetting(connectionSetting, { url: base.href, folder: candidate.folder, username, password })
    send(res, 200, { connected: true, mode: 'webdav', url: base.href, folder: candidate.folder, username })
    return
  }
  if (url.pathname === '/api/webdav/disconnect' && req.method === 'POST') {
    connection = null; ensuredFolders.clear(); await localDeleteSetting(connectionSetting); send(res, 200, { connected: true, mode: 'local' }); return
  }
  if (url.pathname === '/api/webdav/local/reset' && req.method === 'POST') {
    if (!connection) throw new Error('Lokaler Bestand kann nur nach dem Verbinden mit WebDAV entfernt werden.')
    await localReset()
    send(res, 200, { removed: true })
    return
  }
  if (!connection) {
    if (url.pathname === '/api/webdav/backup' && req.method === 'POST') {
      const bytes = await readBody(req, maxBackupBytes)
      if (bytes.length < 4 || bytes.subarray(0, 4).toString('binary') !== 'PK\x03\x04') throw new Error('Bitte ein gültiges ZIP-Backup übertragen.')
      const location = await localSaveBackup(bytes)
      send(res, 200, { saved: true, path: location, size: bytes.length })
      return
    }
    if (url.pathname === '/api/webdav/snapshot') {
      if (req.method === 'GET') { send(res, 200, await localSnapshot()); return }
      if (req.method === 'PUT') {
        const body = await readBody(req, maxJsonBytes)
        const parsed = JSON.parse(body.toString('utf8'))
        if (parsed.format !== 'aktenwerk-webdav' || parsed.version !== 2 || !Array.isArray(parsed.documents) || !Array.isArray(parsed.people) || !Array.isArray(parsed.relations)) throw new Error('Ungültiges Archivformat.')
        await localPutSnapshot(body, typeof req.headers['if-match'] === 'string' ? req.headers['if-match'] : undefined)
        send(res, 200, { saved: true }); return
      }
    }
    if (url.pathname === '/api/webdav/file') {
      const parts = fileParts(url)
      if (req.method === 'GET') {
        const bytes = await localReadFile(parts)
        if (!bytes) { send(res, 404, { error: 'Datei im Serverarchiv nicht gefunden.' }); return }
        const manifest = (await localSnapshot()).manifest
        const known = knownType(manifest, url.searchParams.get('doc'), url.searchParams.get('asset'))
        const type = known && !known.includes('octet-stream') ? known : sniffContentType(bytes)
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length, 'Cache-Control': 'no-store' })
        res.end(bytes); return
      }
      if (req.method === 'PUT') { await localWriteFile(parts, await readBody(req, maxFileBytes)); send(res, 200, { saved: true }); return }
      if (req.method === 'DELETE') { await localDeleteFile(parts); send(res, 200, { deleted: true }); return }
    }
    if (url.pathname === '/api/webdav/pdf') {
      const parts = pdfParts(url)
      if (req.method === 'GET') {
        const bytes = await localReadFile(parts)
        if (!bytes) { send(res, 404, { error: 'PDF-Nutzungskopie nicht gefunden.' }); return }
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': bytes.length, 'Cache-Control': 'no-store' }); res.end(bytes); return
      }
      if (req.method === 'PUT') { await localWriteFile(parts, await readBody(req, maxFileBytes)); send(res, 200, { saved: true }); return }
      if (req.method === 'DELETE') { await localDeleteFile(parts); send(res, 200, { deleted: true }); return }
    }
    send(res, 404, { error: 'Nicht gefunden.' })
    return
  }
  const config = connection
  if (url.pathname === '/api/webdav/backup' && req.method === 'POST') {
    const bytes = await readBody(req, maxBackupBytes)
    if (bytes.length < 4 || bytes.subarray(0, 4).toString('binary') !== 'PK\x03\x04') throw new Error('Bitte ein gültiges ZIP-Backup übertragen.')
    await ensureFolder(config, ['backups'])
    const name = `aktenwerk-vollbackup-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`
    const saved = await dav(config, 'PUT', ['backups', name], bytes, { 'Content-Type': 'application/zip', 'If-None-Match': '*' })
    if (!saved.ok) await remoteError(saved, 'WebDAV-Backup speichern')
    send(res, 200, { saved: true, path: `backups/${name}`, size: bytes.length })
    return
  }
  if (url.pathname === '/api/webdav/snapshot') {
    if (req.method === 'GET') {
      send(res, 200, await readDavManifest(config))
      return
    }
    if (req.method === 'PUT') {
      const body = await readBody(req, maxJsonBytes)
      const parsed = JSON.parse(body.toString('utf8'))
      if (parsed.format !== 'aktenwerk-webdav' || parsed.version !== 2 || !Array.isArray(parsed.documents) || !Array.isArray(parsed.people) || !Array.isArray(parsed.relations)) throw new Error('Ungültiges Archivformat.')
      const etag = req.headers['if-match']
      await putDavManifest(config, parsed, typeof etag === 'string' ? normalizeDavEtag(etag) : null)
      send(res, 200, { saved: true })
      return
    }
  }
  if (url.pathname === '/api/webdav/file') {
    const parts = fileParts(url)
    if (req.method === 'GET') {
      const response = await dav(config, 'GET', parts)
      if (!response.ok) await remoteError(response, 'Datei lesen')
      const bytes = Buffer.from(await response.arrayBuffer())
      const remoteType = response.headers.get('content-type') || ''
      const type = remoteType && !remoteType.includes('octet-stream') ? remoteType : sniffContentType(bytes)
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length, 'Cache-Control': 'no-store' })
      res.end(bytes); return
    }
    if (req.method === 'PUT') {
      await ensureFolder(config, parts.slice(0, -1))
      const bytes = await readBody(req, maxFileBytes)
      const response = await dav(config, 'PUT', parts, bytes, { 'Content-Type': req.headers['content-type'] || 'application/octet-stream' })
      if (!response.ok) await remoteError(response, 'Datei speichern')
      send(res, 200, { saved: true }); return
    }
    if (req.method === 'DELETE') {
      const response = await dav(config, 'DELETE', parts)
      if (!response.ok && response.status !== 404) await remoteError(response, 'Datei löschen')
      send(res, 200, { deleted: true }); return
    }
  }
  if (url.pathname === '/api/webdav/pdf') {
    const parts = pdfParts(url)
    if (req.method === 'GET') {
      const response = await dav(config, 'GET', parts)
      if (!response.ok) await remoteError(response, 'PDF-Nutzungskopie lesen')
      const bytes = Buffer.from(await response.arrayBuffer())
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': bytes.length, 'Cache-Control': 'no-store' }); res.end(bytes); return
    }
    if (req.method === 'PUT') {
      await ensureFolder(config, parts.slice(0, -1))
      const bytes = await readBody(req, maxFileBytes)
      const response = await dav(config, 'PUT', parts, bytes, { 'Content-Type': 'application/pdf' })
      if (!response.ok) await remoteError(response, 'PDF-Nutzungskopie speichern')
      send(res, 200, { saved: true }); return
    }
    if (req.method === 'DELETE') {
      const response = await dav(config, 'DELETE', parts)
      if (!response.ok && response.status !== 404) await remoteError(response, 'PDF-Nutzungskopie löschen')
      send(res, 200, { deleted: true }); return
    }
  }
  send(res, 404, { error: 'Nicht gefunden.' })
}
export function webdavPlugin(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url?.startsWith('/api/webdav/')) { next(); return }
    route(req, res).catch(error => send(res, 400, { error: error instanceof Error ? error.message : 'WebDAV-Fehler.' }))
  }
  return { name: 'aktenwerk-webdav', configureServer(server) { server.middlewares.use(middleware) }, configurePreviewServer(server) { server.middlewares.use(middleware) } }
}
