import type { IncomingMessage, ServerResponse } from 'node:http'
import { Buffer } from 'node:buffer'
import type { Plugin } from 'vite'
import { localDeleteFile, localPutSnapshot, localReadFile, localReset, localSaveBackup, localSnapshot, localWriteFile } from './local'

type Connection = { baseUrl: URL; root: URL; username: string; password: string; folder: string }
let connection: Connection | null = null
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
    if (length > max) throw new Error('Datei oder Anfrage ist zu groß.')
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
    const check = await dav(config, 'PROPFIND', path, undefined, { Depth: '0' })
    if (check.status === 207 || check.ok) continue
    if (check.status !== 404) throw new Error(`WebDAV-Ordner nicht erreichbar (HTTP ${check.status}).`)
    const created = await dav(config, 'MKCOL', path)
    if (![201, 405].includes(created.status)) throw new Error(`WebDAV-Ordner konnte nicht erstellt werden (HTTP ${created.status}).`)
  }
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
async function remoteError(response: Response, action: string): Promise<never> {
  let detail = ''
  try { detail = (await response.text()).slice(0, 160).replace(/<[^>]*>/g, ' ').trim() } catch { /* ignore */ }
  throw new Error(`${action} fehlgeschlagen (HTTP ${response.status})${detail ? `: ${detail}` : ''}.`)
}
async function route(req: IncomingMessage, res: ServerResponse) {
  const host = req.headers.host || '127.0.0.1'
  const origin = req.headers.origin
  if (origin && new URL(origin).host !== host) { send(res, 403, { error: 'Fremde Herkunft nicht erlaubt.' }); return }
  const url = new URL(req.url || '/', `http://${host}`)
  if (!url.pathname.startsWith('/api/webdav/')) { send(res, 404, { error: 'Nicht gefunden.' }); return }
  if (url.pathname === '/api/webdav/status' && req.method === 'GET') {
    send(res, 200, { connected: true, mode: connection ? 'webdav' : 'local', url: connection?.baseUrl.href, folder: connection?.folder, username: connection?.username })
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
    const manifest = await dav(candidate, 'GET', ['archive.json'])
    if (manifest.status === 404) {
      const initial = JSON.stringify({ format: 'aktenwerk-webdav', version: 2, idFormat: { prefix: 'AF', separator: '-', padding: 5, nextNumber: 1 }, documentTypes: ['Brief', 'Urkunde', 'Foto', 'Tagebuch', 'Postkarte', 'Zeitung', 'Notiz', 'Sonstiges'], sequence: 0, documents: [], personSequence: 0, people: [], relations: [] })
      const saved = await dav(candidate, 'PUT', ['archive.json'], initial, { 'Content-Type': 'application/json', 'If-None-Match': '*' })
      if (!saved.ok) await remoteError(saved, 'Archivdatei anlegen')
    } else if (!manifest.ok) await remoteError(manifest, 'Archivdatei lesen')
    else {
      const existing = await manifest.json().catch(() => null)
      if (existing?.format !== 'aktenwerk-webdav' || ![1, 2].includes(existing?.version) || !Array.isArray(existing?.documents)) throw new Error('Der gewählte Ordner enthält kein gültiges Aktenwerk-Archiv.')
    }
    connection = candidate
    send(res, 200, { connected: true, mode: 'webdav', url: base.href, folder: candidate.folder, username })
    return
  }
  if (url.pathname === '/api/webdav/disconnect' && req.method === 'POST') {
    connection = null; send(res, 200, { connected: true, mode: 'local' }); return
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
        const manifest = (await localSnapshot()).manifest as { documents?: Array<{ id: string; assets?: Array<{ id: string; type?: string }> }> }
        const type = manifest.documents?.find(doc => doc.id === url.searchParams.get('doc'))?.assets?.find(asset => asset.id === url.searchParams.get('asset'))?.type || 'application/octet-stream'
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length, 'Cache-Control': 'no-store' })
        res.end(bytes); return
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
      const response = await dav(config, 'GET', ['archive.json'])
      if (!response.ok) await remoteError(response, 'Archiv lesen')
      const manifest = await response.json()
      send(res, 200, { manifest, etag: response.headers.get('etag') })
      return
    }
    if (req.method === 'PUT') {
      const body = await readBody(req, maxJsonBytes)
      const parsed = JSON.parse(body.toString('utf8'))
      if (parsed.format !== 'aktenwerk-webdav' || parsed.version !== 2 || !Array.isArray(parsed.documents) || !Array.isArray(parsed.people) || !Array.isArray(parsed.relations)) throw new Error('Ungültiges Archivformat.')
      const etag = req.headers['if-match']
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (etag && typeof etag === 'string') headers['If-Match'] = etag
      const response = await dav(config, 'PUT', ['archive.json'], body, headers)
      if (response.status === 412) throw new Error('Das WebDAV-Archiv wurde anderswo geändert. Bitte neu laden und erneut versuchen.')
      if (!response.ok) await remoteError(response, 'Archiv speichern')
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
      res.writeHead(200, { 'Content-Type': response.headers.get('content-type') || 'application/octet-stream', 'Content-Length': bytes.length, 'Cache-Control': 'no-store' })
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
  send(res, 404, { error: 'Nicht gefunden.' })
}
export function webdavPlugin(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url?.startsWith('/api/webdav/')) { next(); return }
    route(req, res).catch(error => send(res, 400, { error: error instanceof Error ? error.message : 'WebDAV-Fehler.' }))
  }
  return { name: 'aktenwerk-webdav', configureServer(server) { server.middlewares.use(middleware) }, configurePreviewServer(server) { server.middlewares.use(middleware) } }
}
