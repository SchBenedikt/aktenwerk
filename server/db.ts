import { createHash, randomUUID } from 'node:crypto'
import { chmod, copyFile, mkdir, readFile as readFileFromDisk, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

export type ArchiveManifest = {
  format: 'aktenwerk-webdav'
  version: 2
  idFormat: { prefix: string; separator: string; padding: number; nextNumber: number }
  documentTypes: string[]
  sequence: number
  documents: Array<{ id: string; [key: string]: unknown }>
  personSequence: number
  people: Array<{ id: string; [key: string]: unknown }>
  relations: Array<{ id: string; [key: string]: unknown }>
  researchTasks: Array<{ id: string; [key: string]: unknown }>
  projectSequence: number
  projects: Array<{ id: string; [key: string]: unknown }>
}
type DbRow = { data: Uint8Array }
type Migration = { version: number; name: string; sql: string }

const MIGRATION_DIRECTORY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations')
const MAX_FILE_BYTES = 100 * 1024 * 1024
const DEFAULT_DATA_DIRECTORY = '.aktenwerk-data'

export function initialManifest(): ArchiveManifest {
  return {
    format: 'aktenwerk-webdav', version: 2,
    idFormat: { prefix: 'SCH', separator: '-', padding: 5, nextNumber: 1 },
    documentTypes: ['Brief', 'Urkunde', 'Foto', 'Tagebuch', 'Postkarte', 'Zeitung', 'Notiz', 'Sonstiges'],
    sequence: 0, documents: [], personSequence: 0, people: [], relations: [], researchTasks: [], projectSequence: 0, projects: [],
  }
}

export function dataDirectory(): string {
  const base = path.resolve(process.env.AKTENWERK_DATA_DIR || path.join(process.cwd(), DEFAULT_DATA_DIRECTORY))
  if (base === path.parse(base).root || base === process.cwd()) throw new Error('Bitte einen eigenen Archivordner für AKTENWERK_DATA_DIR wählen.')
  return base
}

export function databasePath(): string {
  return path.join(dataDirectory(), 'archive.sqlite')
}

export function etagOf(bytes: Uint8Array): string {
  return `"${createHash('sha256').update(bytes).digest('hex')}"`
}

function tableExists(store: DatabaseSync, name: string): boolean {
  return Boolean(store.prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
}

function migrationsApplied(store: DatabaseSync): number {
  if (!tableExists(store, 'schema_migrations')) return 0
  const row = store.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations').get() as { version: number } | undefined
  return Number(row?.version || 0)
}

async function loadMigrations(): Promise<Migration[]> {
  let entries: string[]
  try { entries = await readdir(MIGRATION_DIRECTORY) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`Datenbank-Migrationen fehlen (${MIGRATION_DIRECTORY}).`)
    throw error
  }
  const files = entries.filter(name => /^\d{3}-[a-z0-9-]+\.sql$/.test(name)).sort()
  const versions = new Set<number>()
  return Promise.all(files.map(async file => {
    const version = Number(file.slice(0, 3))
    if (versions.has(version)) throw new Error(`Doppelte Datenbank-Migrationsnummer ${version}.`)
    versions.add(version)
    return { version, name: file.slice(4, -4), sql: await readFileFromDisk(path.join(MIGRATION_DIRECTORY, file), 'utf8') }
  }))
}

function configure(store: DatabaseSync): void {
  store.exec('PRAGMA journal_mode = WAL;')
  store.exec('PRAGMA synchronous = FULL;')
  store.exec('PRAGMA busy_timeout = 5000;')
  store.exec('PRAGMA foreign_keys = ON;')
}

async function backUpBeforeMigrations(store: DatabaseSync, directory: string, applied: number): Promise<void> {
  try {
    const info = await stat(databasePath())
    if (!info.size) return
    store.exec('PRAGMA wal_checkpoint(TRUNCATE);')
    store.close()
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    await copyFile(databasePath(), path.join(directory, `archive.sqlite.pre-v${applied}-${stamp}.bak`))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

async function openDatabase(): Promise<DatabaseSync> {
  const directory = dataDirectory()
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = databasePath()
  const existing = await stat(file).then(info => info.size > 0).catch(() => false)
  let store = new DatabaseSync(file)
  configure(store)
  const migrations = await loadMigrations()
  const applied = migrationsApplied(store)
  const pending = migrations.filter(migration => migration.version > applied).sort((a, b) => a.version - b.version)
  if (pending.length && existing) {
    try {
      await backUpBeforeMigrations(store, directory, applied)
    } finally {
      // backUpBeforeMigrations schließt die Verbindung nur bei vorhandener Datei.
      if (store.isOpen) store.close()
    }
    store = new DatabaseSync(file)
    configure(store)
  }
  store.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);')
  for (const migration of pending) {
    store.exec('BEGIN IMMEDIATE;')
    try {
      store.exec(migration.sql)
      store.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(migration.version, migration.name, new Date().toISOString())
      store.exec('COMMIT;')
    } catch (error) {
      store.exec('ROLLBACK;')
      store.close()
      throw new Error(`Datenbank-Migration ${migration.version} (${migration.name}) fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (pending.length) store.exec(`PRAGMA user_version = ${pending[pending.length - 1].version};`)
  const archiveRow = store.prepare('SELECT 1 AS found FROM archive WHERE id = 1').get()
  if (!archiveRow) store.prepare('INSERT INTO archive (id, data, updated_at) VALUES (1, ?, ?)').run(Buffer.from(JSON.stringify(initialManifest())), new Date().toISOString())
  migrateProjectSignatures(store)
  syncProjectResearch(store)
  await chmod(file, 0o600).catch(() => {})
  return store
}

let db: DatabaseSync | null = null
let opening: Promise<DatabaseSync> | null = null

export async function database(): Promise<DatabaseSync> {
  if (db) return db
  if (opening) return opening
  opening = openDatabase()
  try {
    db = await opening
    return db
  } finally { opening = null }
}

function signatureNumber(code: unknown): number {
  const match = String(code || '').match(/(\d+)$/)
  return match ? Number(match[1]) : 0
}

function formatSignature(number: number, format: { prefix: string; separator: string; padding: number }): string {
  return `${format.prefix}${format.separator}${String(number).padStart(format.padding, '0')}`
}

/**
 * Dokumente, Projekte und Quellenkandidaten teilen sich einen laufenden
 * Signaturzähler. Diese Prüfung repariert fehlende, falsch formatierte und
 * doppelte Signaturen, bevor ein Archivstand geschrieben wird. Sie ist
 * idempotent und lässt gültige, eindeutige Signaturen unangetastet.
 */
function enforceUniqueSignatures(manifest: ArchiveManifest): boolean {
  const format = manifest.idFormat
  if (!format) return false
  const numbers: number[] = []
  const collect = (entity: Record<string, unknown>) => { const number = signatureNumber(entity.code); if (number) numbers.push(number) }
  for (const doc of manifest.documents) collect(doc)
  for (const project of manifest.projects) {
    collect(project)
    for (const candidate of (project.candidates as Array<Record<string, unknown>>) || []) collect(candidate)
  }
  const used = new Set<number>()
  let next = Math.max(Number(format.nextNumber) || 1, (Number(manifest.sequence) || 0) + 1, ...numbers.map(number => number + 1), 1)
  let changed = false
  const claim = (entity: Record<string, unknown>) => {
    const number = signatureNumber(entity.code)
    if (number > 0 && !used.has(number) && entity.code === formatSignature(number, format)) {
      entity.number = number
      used.add(number)
      next = Math.max(next, number + 1)
      return
    }
    while (used.has(next)) next++
    entity.number = next
    entity.code = formatSignature(next, format)
    used.add(next)
    next++
    changed = true
  }
  for (const doc of manifest.documents) claim(doc)
  for (const project of manifest.projects) {
    claim(project)
    for (const candidate of (project.candidates as Array<Record<string, unknown>>) || []) claim(candidate)
  }
  if (!changed) return false
  manifest.idFormat = { ...format, nextNumber: Math.max(next, ...Array.from(used).map(number => number + 1)) }
  manifest.sequence = Math.max(Number(manifest.sequence) || 0, ...Array.from(used))
  return true
}

/** Stellt alte Projektkennungen (PJ-…) und Kandidatenkürzel (Q1) beim Start um. */
function migrateProjectSignatures(store: DatabaseSync): void {
  const row = store.prepare('SELECT data FROM archive WHERE id = 1').get() as DbRow | undefined
  if (!row) return
  const manifest = JSON.parse(Buffer.from(row.data).toString('utf8')) as ArchiveManifest
  if (!enforceUniqueSignatures(manifest)) return
  store.prepare('UPDATE archive SET data = ?, updated_at = ? WHERE id = 1').run(Buffer.from(JSON.stringify(manifest)), new Date().toISOString())
}

/** Bestehende Projektfragen erscheinen nach dem Update sofort in der Forschung. */
function syncProjectResearch(store: DatabaseSync): void {
  const row = store.prepare('SELECT data FROM archive WHERE id = 1').get() as DbRow | undefined
  if (!row) return
  const manifest = JSON.parse(Buffer.from(row.data).toString('utf8')) as ArchiveManifest
  const now = new Date().toISOString()
  let changed = false
  for (const project of manifest.projects) {
    const question = String(project.question || '').trim()
    if (!question) continue
    const title = String(project.name || 'Projekt')
    const task = manifest.researchTasks.find(item => item.projectId === project.id)
    if (!task) {
      manifest.researchTasks.push({
        id: randomUUID(), projectId: project.id, title, question, status: 'open', priority: 'normal',
        personIds: [], documentIds: [], nextStep: '', finding: '', sourceAssessments: [], hypothesis: '', method: '',
        conflicts: '', confidence: 'open', journal: [], createdAt: now, updatedAt: now,
      })
      changed = true
    } else if (task.title !== title || task.question !== question) {
      task.title = title
      task.question = question
      task.updatedAt = now
      changed = true
    }
  }
  if (changed) store.prepare('UPDATE archive SET data = ?, updated_at = ? WHERE id = 1').run(Buffer.from(JSON.stringify(manifest)), now)
}

export async function schemaVersion(): Promise<number> {
  return migrationsApplied(await database())
}

export function fileKey(parts: string[]): string {
  if (!parts.length || parts.some(part => !part || part === '.' || part === '..' || part.includes('/') || part.includes('\\'))) throw new Error('Ungültiger Archivpfad.')
  return parts[0] === 'files' ? parts.slice(1).join('/') : parts.join('/')
}

export async function readSnapshot(): Promise<{ manifest: ArchiveManifest; etag: string }> {
  const row = (await database()).prepare('SELECT data FROM archive WHERE id = 1').get() as DbRow | undefined
  const bytes = Buffer.from(row?.data || Buffer.from(JSON.stringify(initialManifest())))
  return { manifest: JSON.parse(bytes.toString('utf8')) as ArchiveManifest, etag: etagOf(bytes) }
}

function serialWrite(work: () => Promise<void>): Promise<void> {
  const run = writeQueue.then(work, work)
  writeQueue = run.catch(() => {})
  return run
}
let writeQueue: Promise<unknown> = Promise.resolve()

async function saveManifest(manifest: ArchiveManifest, expected?: string): Promise<void> {
  const bytes = Buffer.from(JSON.stringify(manifest))
  const store = await database()
  const current = store.prepare('SELECT data FROM archive WHERE id = 1').get() as DbRow | undefined
  if (expected && (!current || expected !== etagOf(current.data))) throw new Error('Das Archiv wurde in einem anderen Tab geändert. Bitte neu laden und erneut versuchen.')
  store.prepare('INSERT INTO archive (id, data, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').run(bytes, new Date().toISOString())
}

export async function putSnapshot(manifest: ArchiveManifest, expected?: string): Promise<void> {
  enforceUniqueSignatures(manifest)
  return serialWrite(async () => {
    const store = await database()
    store.exec('BEGIN IMMEDIATE;')
    try { await saveManifest(manifest, expected); store.exec('COMMIT;') }
    catch (error) { store.exec('ROLLBACK;'); throw error }
  })
}

export async function readFile(parts: string[]): Promise<Buffer | null> {
  const key = fileKey(parts)
  const row = (await database()).prepare('SELECT data FROM files WHERE path = ?').get(key) as DbRow | undefined
  return row ? Buffer.from(row.data) : null
}

export async function writeFile(parts: string[], bytes: Buffer): Promise<void> {
  if (bytes.length > MAX_FILE_BYTES) throw new Error(`Die Datei ist zu groß (Höchstgrenze ${MAX_FILE_BYTES / 1048576} MB).`)
  const key = fileKey(parts)
  ;(await database()).prepare('INSERT INTO files (path, data) VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data').run(key, bytes)
}

export async function deleteFile(parts: string[]): Promise<void> {
  ;(await database()).prepare('DELETE FROM files WHERE path = ?').run(fileKey(parts))
}

export async function saveBackup(bytes: Buffer): Promise<string> {
  const name = `aktenwerk-vollbackup-${new Date().toISOString().replace(/[:.]/g, '-')}-${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}.zip`
  ;(await database()).prepare('INSERT INTO backups (path, data, created_at) VALUES (?, ?, ?)').run(name, bytes, new Date().toISOString())
  return `backups/${name}`
}

export async function getSetting<T>(key: string): Promise<T | null> {
  if (!tableExists(await database(), 'metadata')) return null
  const row = (await database()).prepare('SELECT value FROM metadata WHERE key = ?').get(key) as { value: string } | undefined
  return row ? JSON.parse(row.value) as T : null
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  ;(await database()).prepare('INSERT INTO metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value))
}

export async function deleteSetting(key: string): Promise<void> {
  ;(await database()).prepare('DELETE FROM metadata WHERE key = ?').run(key)
}

export type DatabaseStats = {
  schemaVersion: number
  documents: number
  people: number
  relations: number
  researchTasks: number
  projects: number
  files: number
  fileBytes: number
  backups: number
  updatedAt: string | null
}

export async function stats(): Promise<DatabaseStats> {
  const store = await database()
  const snapshot = await readSnapshot()
  const files = store.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM files').get() as { count: number; bytes: number }
  const backups = store.prepare('SELECT COUNT(*) AS count FROM backups').get() as { count: number }
  const stamp = store.prepare('SELECT updated_at FROM archive WHERE id = 1').get() as { updated_at: string | null } | undefined
  return {
    schemaVersion: migrationsApplied(store),
    documents: snapshot.manifest.documents.length,
    people: snapshot.manifest.people.length,
    relations: snapshot.manifest.relations.length,
    researchTasks: snapshot.manifest.researchTasks.length,
    projects: (snapshot.manifest.projects || []).length,
    files: Number(files?.count || 0),
    fileBytes: Number(files?.bytes || 0),
    backups: Number(backups?.count || 0),
    updatedAt: stamp?.updated_at || null,
  }
}

export async function hasContent(): Promise<boolean> {
  const snapshot = await readSnapshot()
  return snapshot.manifest.documents.length > 0 || snapshot.manifest.people.length > 0 || snapshot.manifest.relations.length > 0 || snapshot.manifest.researchTasks.length > 0 || (snapshot.manifest.projects || []).length > 0
}

export type ImportedFile = { path: string; data: Buffer }

export async function replaceArchive(manifest: ArchiveManifest, files: ImportedFile[], statsValue: Record<string, unknown>, source: string): Promise<void> {
  return serialWrite(async () => {
    const store = await database()
    store.exec('BEGIN IMMEDIATE;')
    try {
      store.prepare('DELETE FROM files;').run()
      const insert = store.prepare('INSERT INTO files (path, data) VALUES (?, ?)')
      for (const file of files) insert.run(file.path, file.data)
      const bytes = Buffer.from(JSON.stringify(manifest))
      store.prepare('INSERT INTO archive (id, data, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').run(bytes, new Date().toISOString())
      store.prepare('INSERT INTO import_runs (source, imported_at, stats) VALUES (?, ?, ?)').run(source, new Date().toISOString(), JSON.stringify(statsValue))
      store.exec('COMMIT;')
    } catch (error) { store.exec('ROLLBACK;'); throw error }
  })
}

export async function resetArchive(): Promise<void> {
  return serialWrite(async () => {
    const store = await database()
    store.exec('PRAGMA secure_delete = ON; BEGIN IMMEDIATE;')
    try {
      store.prepare('UPDATE archive SET data = ?, updated_at = ? WHERE id = 1').run(Buffer.from(JSON.stringify(initialManifest())), new Date().toISOString())
      store.exec('DELETE FROM files; DELETE FROM backups; COMMIT;')
    } catch (error) { store.exec('ROLLBACK;'); throw error }
    store.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM;')
  })
}

export async function backupDatabaseFile(label = 'manuell'): Promise<string> {
  const store = await database()
  store.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const safeLabel = label.replace(/[^a-z0-9-]/gi, '-').slice(0, 40)
  const target = path.join(dataDirectory(), `archive.sqlite.pre-${safeLabel}-${stamp}.bak`)
  await copyFile(databasePath(), target)
  return target
}

export async function closeDatabase(): Promise<void> {
  if (!db) return
  db.close()
  db = null
}
