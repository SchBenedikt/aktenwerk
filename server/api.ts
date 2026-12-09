import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { deleteFile, putSnapshot, readFile, readSnapshot, resetArchive, saveBackup, schemaVersion, stats, writeFile, type ArchiveManifest } from './db'
import { ensureEnvironmentImport, importFromWebDav, webdavImportConfigured } from './import'
import { createShare, deleteShare, listShares } from './shares'
import { rejectOrigin } from './origin'

const MAX_JSON_BYTES = 25 * 1024 * 1024
const MAX_FILE_BYTES = 100 * 1024 * 1024
const MAX_BACKUP_BYTES = 250 * 1024 * 1024
const ARCHIVE_PREFIX = '/api/archive/'

export function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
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

function safeSegment(value: string | null, label: string): string {
  if (!value || value === '.' || value === '..' || value.length > 255 || /[\\/\x00-\x1f]/.test(value)) throw new Error(`Ungültige ${label}.`)
  return value
}

function fileParts(url: URL): string[] {
  const doc = safeSegment(url.searchParams.get('doc'), 'Dokument-ID')
  const asset = safeSegment(url.searchParams.get('asset'), 'Datei-ID')
  const name = safeSegment(url.searchParams.get('name'), 'Dateiname')
  return ['files', doc, `${asset}--${name}`]
}

function pdfParts(url: URL): string[] {
  return ['derived', safeSegment(url.searchParams.get('doc'), 'Dokument-ID'), 'document.pdf']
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

function validateManifest(value: unknown): void {
  const manifest = value as Record<string, unknown> | null
  if (manifest?.format !== 'aktenwerk-webdav' || manifest.version !== 2 || !Array.isArray(manifest.documents) || !Array.isArray(manifest.people) || !Array.isArray(manifest.relations) || !Array.isArray(manifest.researchTasks)) {
    throw new Error('Ungültiges Archivformat.')
  }
  if (!manifest.idFormat || typeof manifest.idFormat !== 'object') throw new Error('Ungültiges Signaturformat.')
  if (!Array.isArray(manifest.documentTypes)) throw new Error('Ungültige Dokumenttypen.')
  if (!Number.isSafeInteger(manifest.sequence) || !Number.isSafeInteger(manifest.personSequence)) throw new Error('Ungültiger Archivzähler.')
  if (manifest.documents.some(doc => !doc || typeof (doc as { id?: unknown }).id !== 'string' || !Array.isArray((doc as { assets?: unknown }).assets))) throw new Error('Ein Dokument im Archiv ist unvollständig.')
  if (manifest.people.some(person => !person || typeof (person as { id?: unknown }).id !== 'string')) throw new Error('Eine Person im Archiv ist unvollständig.')
  if (manifest.relations.some(relation => !relation || typeof (relation as { id?: unknown }).id !== 'string')) throw new Error('Eine Beziehung im Archiv ist unvollständig.')
  if (manifest.researchTasks.some(task => !task || typeof (task as { id?: unknown }).id !== 'string')) throw new Error('Eine Forschungsfrage im Archiv ist unvollständig.')
  if (manifest.projects !== undefined) {
    if (!Array.isArray(manifest.projects)) throw new Error('Ungültige Projektliste.')
    if (manifest.projects.some(project => !project || typeof (project as { id?: unknown }).id !== 'string' || !Array.isArray((project as { candidates?: unknown }).candidates))) throw new Error('Ein Projekt im Archiv ist unvollständig.')
  }
}

async function route(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
  const host = req.headers.host || '127.0.0.1'
  const url = new URL(req.url || '/', `http://${host}`)
  await ensureEnvironmentImport()
  if (pathname === '/api/archive/status' && req.method === 'GET') {
    const counts = await stats()
    sendJson(res, 200, {
      connected: true,
      mode: 'local',
      database: { engine: 'sqlite', schemaVersion: await schemaVersion(), ...counts },
      import: { webdavConfigured: webdavImportConfigured() },
    })
    return
  }
  if (pathname === '/api/archive/revision' && req.method === 'GET') {
    sendJson(res, 200, { revision: (await readSnapshot()).etag })
    return
  }
  if (pathname === '/api/archive/snapshot') {
    if (req.method === 'GET') { sendJson(res, 200, await readSnapshot()); return }
    if (req.method === 'PUT') {
      const parsed = JSON.parse((await readBody(req, MAX_JSON_BYTES)).toString('utf8')) as unknown
      validateManifest(parsed)
      await putSnapshot(parsed as ArchiveManifest, typeof req.headers['if-match'] === 'string' ? req.headers['if-match'] : undefined)
      sendJson(res, 200, { saved: true })
      return
    }
  }
  if (pathname === '/api/archive/file') {
    const parts = fileParts(url)
    if (req.method === 'GET') {
      const bytes = await readFile(parts)
      if (!bytes) { sendJson(res, 404, { error: 'Datei im Archiv nicht gefunden.' }); return }
      const known = knownType((await readSnapshot()).manifest, url.searchParams.get('doc'), url.searchParams.get('asset'))
      const type = known && !known.includes('octet-stream') ? known : sniffContentType(bytes)
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      res.end(bytes)
      return
    }
    if (req.method === 'PUT') { await writeFile(parts, await readBody(req, MAX_FILE_BYTES)); sendJson(res, 200, { saved: true }); return }
    if (req.method === 'DELETE') { await deleteFile(parts); sendJson(res, 200, { deleted: true }); return }
  }
  if (pathname === '/api/archive/pdf') {
    const parts = pdfParts(url)
    if (req.method === 'GET') {
      const bytes = await readFile(parts)
      if (!bytes) { sendJson(res, 404, { error: 'PDF-Nutzungskopie nicht gefunden.' }); return }
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': bytes.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      res.end(bytes)
      return
    }
    if (req.method === 'PUT') { await writeFile(parts, await readBody(req, MAX_FILE_BYTES)); sendJson(res, 200, { saved: true }); return }
    if (req.method === 'DELETE') { await deleteFile(parts); sendJson(res, 200, { deleted: true }); return }
  }
  if (pathname === '/api/archive/backup' && req.method === 'POST') {
    const bytes = await readBody(req, MAX_BACKUP_BYTES)
    if (bytes.length < 4 || bytes.subarray(0, 4).toString('binary') !== 'PK\x03\x04') throw new Error('Bitte ein gültiges ZIP-Backup übertragen.')
    const location = await saveBackup(bytes)
    sendJson(res, 200, { saved: true, path: location, size: bytes.length })
    return
  }
  if (pathname === '/api/archive/reset' && req.method === 'POST') {
    await resetArchive()
    sendJson(res, 200, { reset: true })
    return
  }
  if (pathname === '/api/archive/shares') {
    if (req.method === 'GET') { sendJson(res, 200, { shares: await listShares(url.searchParams.get('project') || undefined) }); return }
    if (req.method === 'POST') {
      const input = JSON.parse((await readBody(req, MAX_JSON_BYTES)).toString('utf8')) as Record<string, unknown>
      const projectId = String(input.projectId || '')
      const snapshot = await readSnapshot()
      if (!snapshot.manifest.projects.some(project => project.id === projectId)) throw new Error('Projekt im Archiv nicht gefunden.')
      const share = await createShare({
        projectId,
        label: typeof input.label === 'string' ? input.label : undefined,
        password: typeof input.password === 'string' ? input.password : undefined,
        expiresAt: typeof input.expiresAt === 'string' && input.expiresAt ? input.expiresAt : null,
        settings: input.settings && typeof input.settings === 'object' ? input.settings as Record<string, boolean> : undefined,
      })
      sendJson(res, 200, { share })
      return
    }
    if (req.method === 'DELETE') { await deleteShare(String(url.searchParams.get('id') || '')); sendJson(res, 200, { deleted: true }); return }
  }
  if (pathname === '/api/archive/import/webdav' && req.method === 'POST') {
    const input = JSON.parse((await readBody(req, MAX_JSON_BYTES)).toString('utf8')) as Record<string, unknown>
    const result = await importFromWebDav({
      url: String(input.url || ''),
      folder: String(input.folder || ''),
      username: String(input.username || ''),
      password: String(input.password || ''),
    }, { replace: input.replace === true })
    sendJson(res, 200, { imported: true, ...result })
    return
  }
  sendJson(res, 404, { error: 'Nicht gefunden.' })
}

export async function handleArchive(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const pathname = (req.url || '/').split('?')[0]
  if (!pathname.startsWith(ARCHIVE_PREFIX)) return false
  const blocked = rejectOrigin(req)
  if (blocked) { sendJson(res, 403, { error: blocked }); return true }
  try { await route(req, res, pathname) }
  catch (error) { sendJson(res, 400, { error: error instanceof Error ? error.message : 'Archivfehler.' }) }
  return true
}

export function archivePlugin(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url?.startsWith(ARCHIVE_PREFIX)) { next(); return }
    void handleArchive(req, res)
  }
  return { name: 'aktenwerk-archive', configureServer(server) { server.middlewares.use(middleware) }, configurePreviewServer(server) { server.middlewares.use(middleware) } }
}
