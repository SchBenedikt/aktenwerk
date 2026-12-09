import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { database, readFile, readSnapshot } from './db'

export type ShareSettings = {
  showNotes: boolean
  showCandidateNotes: boolean
  showProvenance: boolean
  showSources: boolean
  allowDownloads: boolean
}

export const DEFAULT_SHARE_SETTINGS: ShareSettings = {
  showNotes: true,
  showCandidateNotes: true,
  showProvenance: true,
  showSources: true,
  allowDownloads: false,
}

type ShareRow = {
  id: string
  project_id: string
  label: string
  password_hash: string | null
  settings: string
  created_at: string
  expires_at: string | null
  revoked_at: string | null
}

export type ShareSummary = {
  id: string
  projectId: string
  label: string
  settings: ShareSettings
  createdAt: string
  expiresAt: string | null
  revokedAt: string | null
  passwordProtected: boolean
}

export type SharedCandidate = {
  code: string
  title: string
  kind: string
  status: string
  dateLabel?: string
  place?: string
  repository?: string
  reference?: string
  url?: string
  note?: string
  documentId: string
}

export type SharedSource = {
  id: string
  code: string
  title: string
  kind: string
  year: string
  dateLabel: string
  dateStatus: string
  reference: string
  source: string
  summary: string
  repository: string
  collection: string
  folio: string
  sourceUrl: string
  accessedAt: string
  citation: string
  assets?: Array<{ id: string; name: string; type: string; size: number }>
}

export type SharedProject = {
  code: string
  name: string
  question: string
  note: string
  createdAt: string
  updatedAt: string
  candidates: SharedCandidate[]
}

export type ShareView = {
  share: { label: string; createdAt: string; expiresAt: string | null }
  settings: ShareSettings
  project: SharedProject
  sources: SharedSource[]
  downloadKey?: string
  previewKey?: string
}

const MAX_PASSWORD_BYTES = 200
const WRONG_PASSWORD_DELAY_MS = 250

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' })
  res.end(JSON.stringify(data))
}

function settingsOf(row: ShareRow): ShareSettings {
  try { return { ...DEFAULT_SHARE_SETTINGS, ...JSON.parse(row.settings) as Partial<ShareSettings> } }
  catch { return { ...DEFAULT_SHARE_SETTINGS } }
}

function summaryOf(row: ShareRow): ShareSummary {
  return { id: row.id, projectId: row.project_id, label: row.label, settings: settingsOf(row), createdAt: row.created_at, expiresAt: row.expires_at, revokedAt: row.revoked_at, passwordProtected: Boolean(row.password_hash) }
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, 32)
  return `${salt.toString('base64url')}:${hash.toString('base64url')}`
}

function passwordMatches(stored: string, password: string): boolean {
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  const expected = Buffer.from(hash, 'base64url')
  const actual = scryptSync(password, Buffer.from(salt, 'base64url'), expected.length)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

function shareSecret(): string {
  return `aktenwerk-share:${process.env.AKTENWERK_ACCESS_PASSWORD || 'SchaechnerServer'}`
}

export function shareDownloadKey(id: string): string {
  return createHmac('sha256', shareSecret()).update(`download:${id}`).digest('hex').slice(0, 32)
}

export function sharePreviewKey(id: string): string {
  return createHmac('sha256', shareSecret()).update(`preview:${id}`).digest('hex').slice(0, 32)
}

export function normalizeSettings(value: Partial<ShareSettings> | undefined): ShareSettings {
  const merged = { ...DEFAULT_SHARE_SETTINGS, ...(value || {}) }
  return {
    showNotes: Boolean(merged.showNotes),
    showCandidateNotes: Boolean(merged.showCandidateNotes),
    showProvenance: Boolean(merged.showProvenance),
    showSources: Boolean(merged.showSources),
    allowDownloads: Boolean(merged.allowDownloads),
  }
}

export type CreateShareInput = {
  projectId: string
  label?: string
  password?: string
  expiresAt?: string | null
  settings?: Partial<ShareSettings>
}

export async function createShare(input: CreateShareInput): Promise<ShareSummary> {
  if (!input.projectId) throw new Error('Bitte ein Projekt auswählen.')
  if (input.password && Buffer.byteLength(input.password) > MAX_PASSWORD_BYTES) throw new Error('Das Freigabepasswort ist zu lang.')
  if (input.expiresAt && Number.isNaN(Date.parse(input.expiresAt))) throw new Error('Ungültiges Ablaufdatum.')
  const id = randomBytes(24).toString('base64url')
  const label = (input.label || '').trim().slice(0, 120) || 'Freigabe'
  const settings = normalizeSettings(input.settings)
  const now = new Date().toISOString()
  const password = input.password ? hashPassword(input.password) : null
  ;(await database()).prepare('INSERT INTO shares (id, project_id, label, password_hash, settings, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)')
    .run(id, input.projectId, label, password, JSON.stringify(settings), now, input.expiresAt || null)
  return { id, projectId: input.projectId, label, settings, createdAt: now, expiresAt: input.expiresAt || null, revokedAt: null, passwordProtected: Boolean(password) }
}

export async function listShares(projectId?: string): Promise<ShareSummary[]> {
  const store = await database()
  const rows = (projectId
    ? store.prepare('SELECT * FROM shares WHERE project_id = ? ORDER BY created_at DESC').all(projectId)
    : store.prepare('SELECT * FROM shares ORDER BY created_at DESC').all()) as unknown as ShareRow[]
  return rows.map(summaryOf)
}

export async function deleteShare(id: string): Promise<void> {
  if (!id) throw new Error('Freigabe fehlt.')
  ;(await database()).prepare('DELETE FROM shares WHERE id = ?').run(id)
}

async function shareRow(id: string): Promise<ShareRow | null> {
  if (!/^[A-Za-z0-9_-]{10,80}$/.test(id)) return null
  const row = (await database()).prepare('SELECT * FROM shares WHERE id = ?').get(id) as ShareRow | undefined
  return row || null
}

type ServerCandidate = {
  id: string; code: string; title: string; kind: string; dateLabel: string; place: string; repository: string; reference: string; url: string; note: string; status: string; documentId: string
}
type ServerNote = { id: string; text: string; shared: boolean; createdAt: string; updatedAt: string }
type ServerProject = {
  id: string; code: string; name: string; question: string; notes: ServerNote[]; createdAt: string; updatedAt: string; candidates: ServerCandidate[]
}

// Das Laufzeitimage enthält bewusst kein Frontend-Quellverzeichnis. Die
// Freigabe normalisiert Projektfelder daher serverseitig selbst.
function normalizeProject(value: Record<string, unknown> | undefined): ServerProject {
  const project = (value || {}) as Record<string, unknown>
  const candidates = Array.isArray(project.candidates) ? project.candidates as Array<Record<string, unknown>> : []
  const createdAt = String(project.createdAt || '')
  const legacyNote = String(project.note || '').trim()
  const notes = Array.isArray(project.notes) ? (project.notes as Array<Record<string, unknown>>).map((note, index) => ({
    id: String(note.id || `note-${index + 1}`),
    text: String(note.text || ''),
    shared: note.shared !== false,
    createdAt: String(note.createdAt || createdAt),
    updatedAt: String(note.updatedAt || note.createdAt || createdAt),
  })) : []
  return {
    id: String(project.id || ''),
    code: String(project.code || ''),
    name: String(project.name || ''),
    question: String(project.question || ''),
    notes: notes.length ? notes : legacyNote ? [{ id: 'legacy-note', text: legacyNote, shared: true, createdAt, updatedAt: String(project.updatedAt || createdAt) }] : [],
    createdAt: String(project.createdAt || ''),
    updatedAt: String(project.updatedAt || ''),
    candidates: candidates.map((candidate, index) => ({
      id: String(candidate.id || ''),
      code: String(candidate.code || `Q${index + 1}`),
      title: String(candidate.title || ''),
      kind: String(candidate.kind || 'Sonstiges'),
      dateLabel: String(candidate.dateLabel || ''),
      place: String(candidate.place || ''),
      repository: String(candidate.repository || ''),
      reference: String(candidate.reference || ''),
      url: String(candidate.url || ''),
      note: String(candidate.note || ''),
      status: String(candidate.status || (candidate.documentId ? 'linked' : 'idea')),
      documentId: String(candidate.documentId || ''),
    })),
  }
}

type ShareAccess = { row: ShareRow; project: ServerProject }

async function openShare(id: string, password: string): Promise<ShareAccess> {
  const row = await shareRow(id)
  if (!row || row.revoked_at) throw Object.assign(new Error('Dieser Freigabe-Link ist nicht mehr gültig.'), { status: 404 })
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) throw Object.assign(new Error('Dieser Freigabe-Link ist abgelaufen.'), { status: 410 })
  if (row.password_hash) {
    const candidate = password.slice(0, MAX_PASSWORD_BYTES)
    if (!passwordMatches(row.password_hash, candidate)) {
      await new Promise(resolve => setTimeout(resolve, WRONG_PASSWORD_DELAY_MS))
      throw Object.assign(new Error('Das Freigabepasswort ist nicht richtig.'), { status: 401, passwordRequired: true })
    }
  }
  const manifest = (await readSnapshot()).manifest
  const raw = (manifest.projects || []).find(project => project.id === row.project_id) as Record<string, unknown> | undefined
  if (!raw) throw Object.assign(new Error('Das freigegebene Projekt wurde gelöscht.'), { status: 404 })
  return { row, project: normalizeProject(raw) }
}

function sourceOf(document: Record<string, unknown>, includeAssets: boolean): SharedSource {
  const description = (document.description || {}) as Record<string, string>
  return {
    id: String(document.id),
    code: String(document.code || ''),
    title: String(document.title || ''),
    kind: String(document.kind || ''),
    year: String(document.year || ''),
    dateISO: String(document.dateISO || ''),
    dateLabel: String(document.dateLabel || ''),
    dateStatus: String(document.dateStatus || ''),
    reference: String(document.reference || ''),
    source: String(document.source || ''),
    summary: String(document.summary || ''),
    repository: description.repository || '',
    collection: description.collection || '',
    folio: description.folio || '',
    sourceUrl: description.sourceUrl || '',
    accessedAt: description.accessedAt || '',
    citation: description.citation || '',
    ...(includeAssets ? { assets: ((document.assets || []) as Array<{ id: string; name: string; type?: string; size?: number }>).map(asset => ({ id: asset.id, name: asset.name, type: asset.type || 'application/octet-stream', size: Number(asset.size || 0) })) } : {}),
  }
}

export async function readSharedProject(id: string, password: string): Promise<ShareView> {
  return viewOf(await openShare(id, password))
}

async function viewOf(access: ShareAccess): Promise<ShareView> {
  const { row, project } = access
  const settings = settingsOf(row)
  const manifest = (await readSnapshot()).manifest
  const candidates = project.candidates.map(candidate => {
    const shared: SharedCandidate = { code: candidate.code, title: candidate.title, kind: candidate.kind, status: candidate.status, documentId: settings.showSources ? candidate.documentId : '' }
    if (settings.showProvenance) {
      shared.repository = candidate.repository; shared.reference = candidate.reference; shared.url = candidate.url
      if (candidate.dateLabel) shared.dateLabel = candidate.dateLabel
      if (candidate.place) shared.place = candidate.place
    }
    if (settings.showCandidateNotes) shared.note = candidate.note
    return shared
  })
  let sources: SharedSource[] = []
  if (settings.showSources) {
    const linked = new Set(project.candidates.map(candidate => candidate.documentId).filter(Boolean))
    sources = (manifest.documents as Array<Record<string, unknown>>)
      .filter(document => linked.has(String(document.id)))
      .map(document => sourceOf(document, true))
      .sort((a, b) => a.code.localeCompare(b.code))
  }
  return {
    share: { label: row.label, createdAt: row.created_at, expiresAt: row.expires_at },
    settings,
    project: {
      code: project.code, name: project.name, question: project.question,
      notes: settings.showNotes ? project.notes.filter(note => note.shared && note.text.trim()) : [],
      createdAt: project.createdAt, updatedAt: project.updatedAt,
      candidates,
    },
    sources,
    downloadKey: settings.allowDownloads ? shareDownloadKey(row.id) : undefined,
    previewKey: settings.showSources ? sharePreviewKey(row.id) : undefined,
  }
}

async function readBody(req: IncomingMessage, max = 8 * 1024): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += part.length
    if (size > max) throw new Error('Die Anfrage ist zu groß.')
    chunks.push(part)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function safeSegment(value: string | null): string {
  if (!value || value === '.' || value === '..' || value.length > 255 || /[\\/\x00-\x1f]/.test(value)) throw new Error('Ungültige Dateiangabe.')
  return value
}

const PREVIEW_IMAGE_TYPE = /^image\/(?:png|jpe?g|webp|gif|avif|bmp|tiff)$/i

async function handlePreview(req: IncomingMessage, res: ServerResponse, id: string, url: URL): Promise<void> {
  const row = await shareRow(id)
  if (!row || row.revoked_at) { sendJson(res, 404, { error: 'Dieser Freigabe-Link ist nicht mehr gültig.' }); return }
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) { sendJson(res, 410, { error: 'Dieser Freigabe-Link ist abgelaufen.' }); return }
  if (!settingsOf(row).showSources) { sendJson(res, 403, { error: 'Quellen sind für diese Freigabe nicht freigegeben.' }); return }
  if (url.searchParams.get('key') !== sharePreviewKey(id)) { sendJson(res, 403, { error: 'Kein Zugriff auf diese Vorschau.' }); return }
  const manifest = (await readSnapshot()).manifest
  const raw = (manifest.projects || []).find(project => project.id === row.project_id) as Record<string, unknown> | undefined
  if (!raw) { sendJson(res, 404, { error: 'Das freigegebene Projekt wurde gelöscht.' }); return }
  const project = normalizeProject(raw)
  const docId = safeSegment(url.searchParams.get('doc'))
  const assetId = safeSegment(url.searchParams.get('asset'))
  const name = safeSegment(url.searchParams.get('name'))
  if (!project.candidates.some(candidate => candidate.documentId === docId)) { sendJson(res, 403, { error: 'Diese Quelle gehört nicht zur Freigabe.' }); return }
  const document = (manifest.documents as Array<{ id: string; assets?: Array<{ id: string; name?: string; type?: string }> }>).find(item => item.id === docId)
  const asset = document?.assets?.find(item => item.id === assetId)
  if (!asset) { sendJson(res, 404, { error: 'Datei nicht gefunden.' }); return }
  const type = String(asset.type || '')
  if (!PREVIEW_IMAGE_TYPE.test(type)) { sendJson(res, 415, { error: 'Für diese Datei gibt es keine Bildvorschau.' }); return }
  const bytes = await readFile(['files', docId, `${assetId}--${name}`])
  if (!bytes) { sendJson(res, 404, { error: 'Datei nicht gefunden.' }); return }
  const fileName = asset.name || name
  const fallbackName = fileName.replace(/[^\x20-\x7E]|["\\]/g, '_')
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': bytes.length,
    'Content-Disposition': `inline; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    'Cache-Control': 'private, max-age=300',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
  })
  res.end(req.method === 'HEAD' ? undefined : bytes)
}

async function handleFile(req: IncomingMessage, res: ServerResponse, id: string, url: URL): Promise<void> {
  const row = await shareRow(id)
  if (!row || row.revoked_at) { sendJson(res, 404, { error: 'Dieser Freigabe-Link ist nicht mehr gültig.' }); return }
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) { sendJson(res, 410, { error: 'Dieser Freigabe-Link ist abgelaufen.' }); return }
  if (!settingsOf(row).allowDownloads) { sendJson(res, 403, { error: 'Downloads sind für diese Freigabe nicht erlaubt.' }); return }
  if (url.searchParams.get('key') !== shareDownloadKey(id)) { sendJson(res, 403, { error: 'Kein Zugriff auf diese Datei.' }); return }
  const manifest = (await readSnapshot()).manifest
  const raw = (manifest.projects || []).find(project => project.id === row.project_id) as Record<string, unknown> | undefined
  if (!raw) { sendJson(res, 404, { error: 'Das freigegebene Projekt wurde gelöscht.' }); return }
  const project = normalizeProject(raw)
  const docId = safeSegment(url.searchParams.get('doc'))
  const assetId = safeSegment(url.searchParams.get('asset'))
  const name = safeSegment(url.searchParams.get('name'))
  if (!project.candidates.some(candidate => candidate.documentId === docId)) { sendJson(res, 403, { error: 'Diese Quelle gehört nicht zur Freigabe.' }); return }
  const document = (manifest.documents as Array<{ id: string; assets?: Array<{ id: string; name?: string; type?: string }> }>).find(item => item.id === docId)
  const asset = document?.assets?.find(item => item.id === assetId)
  if (!asset) { sendJson(res, 404, { error: 'Datei nicht gefunden.' }); return }
  const bytes = await readFile(['files', docId, `${assetId}--${name}`])
  if (!bytes) { sendJson(res, 404, { error: 'Datei nicht gefunden.' }); return }
  const fileName = asset.name || name
  const fallbackName = fileName.replace(/[^\x20-\x7E]|["\\]/g, '_')
  res.writeHead(200, {
    'Content-Type': asset.type || 'application/octet-stream',
    'Content-Length': bytes.length,
    'Content-Disposition': `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
    'Referrer-Policy': 'no-referrer',
  })
  res.end(req.method === 'HEAD' ? undefined : bytes)
}

export async function handleShare(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
  const pathname = url.pathname
  if (!pathname.startsWith('/api/share/')) return false
  const parts = pathname.slice('/api/share/'.length).split('/').filter(Boolean)
  const id = parts[0] || ''
  try {
    if (parts.length === 2 && parts[1] === 'file' && (req.method === 'GET' || req.method === 'HEAD')) {
      await handleFile(req, res, id, url)
      return true
    }
    if (parts.length === 2 && parts[1] === 'asset' && (req.method === 'GET' || req.method === 'HEAD')) {
      await handlePreview(req, res, id, url)
      return true
    }
    if (parts.length === 1 && req.method === 'POST') {
      const body = await readBody(req)
      const password = String((JSON.parse(body || '{}') as { password?: unknown }).password || '')
      const access = await openShare(id, password)
      sendJson(res, 200, await viewOf(access))
      return true
    }
    sendJson(res, 404, { error: 'Nicht gefunden.' })
  } catch (error) {
    const status = (error as { status?: number }).status || 400
    const passwordRequired = (error as { passwordRequired?: boolean }).passwordRequired
    sendJson(res, status, { error: error instanceof Error ? error.message : 'Freigabe fehlgeschlagen.', ...(passwordRequired ? { passwordRequired: true } : {}) })
  }
  return true
}

export function sharePlugin(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url?.startsWith('/api/share/')) { next(); return }
    void handleShare(req, res)
  }
  return { name: 'aktenwerk-share', configureServer(server) { server.middlewares.use(middleware) }, configurePreviewServer(server) { server.middlewares.use(middleware) } }
}
