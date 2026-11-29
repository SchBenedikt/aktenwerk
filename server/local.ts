import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

type DbRow = { data: Uint8Array }
const initialManifest = () => ({
  format: 'aktenwerk-webdav', version: 2,
  idFormat: { prefix: 'AF', separator: '-', padding: 5, nextNumber: 1 },
  documentTypes: ['Brief', 'Urkunde', 'Foto', 'Tagebuch', 'Postkarte', 'Zeitung', 'Notiz', 'Sonstiges'],
  sequence: 0, documents: [], personSequence: 0, people: [], relations: [], researchTasks: [],
})

function root(): string {
  const base = path.resolve(process.env.AKTENWERK_DATA_DIR || path.join(process.cwd(), '.aktenwerk-data'))
  if (base === path.parse(base).root || base === process.cwd()) throw new Error('Bitte einen eigenen Archivordner für AKTENWERK_DATA_DIR wählen.')
  return base
}
function fileParts(parts: string[]) {
  if (!parts.length || parts.some(part => !part || part === '.' || part === '..' || part.includes('/') || part.includes('\\'))) throw new Error('Ungültiger Archivpfad.')
  const base = root()
  const target = path.resolve(base, ...parts)
  if (!target.startsWith(base + path.sep)) throw new Error('Ungültiger Archivpfad.')
  return target
}
function etag(bytes: Uint8Array): string { return `"${createHash('sha256').update(bytes).digest('hex')}"` }
function isMissing(error: unknown) { return Boolean(error && typeof error === 'object' && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT') }
async function insertLegacyFiles(database: DatabaseSync, relative: string) {
  const absolute = fileParts(relative.split('/'))
  let entries
  try { entries = await readdir(absolute, { withFileTypes: true }) }
  catch (error) { if (isMissing(error)) return; throw error }
  for (const entry of entries) {
    const itemRelative = `${relative}/${entry.name}`
    if (entry.isDirectory()) await insertLegacyFiles(database, itemRelative)
    else if (entry.isFile()) {
      const bytes = await readFile(fileParts(itemRelative.split('/')))
      if (relative === 'files' || relative.startsWith('files/')) {
        database.prepare('INSERT OR IGNORE INTO files (path, data) VALUES (?, ?)').run(itemRelative.slice('files/'.length), bytes)
      } else if (relative === 'backups' || relative.startsWith('backups/')) {
        database.prepare('INSERT OR IGNORE INTO backups (path, data) VALUES (?, ?)').run(itemRelative.slice('backups/'.length), bytes)
      }
    }
  }
}

let db: DatabaseSync | null = null
let opening: Promise<DatabaseSync> | null = null
async function database(): Promise<DatabaseSync> {
  if (db) return db
  if (opening) return opening
  opening = (async () => {
    const directory = root()
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const databasePath = path.join(directory, 'archive.sqlite')
    const database = new DatabaseSync(databasePath)
    await chmod(databasePath, 0o600)
    database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS archive (id INTEGER PRIMARY KEY CHECK (id = 1), data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS backups (path TEXT PRIMARY KEY, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `)
    const existing = database.prepare('SELECT data FROM archive WHERE id = 1').get() as DbRow | undefined
    if (!existing) {
      let legacy: Buffer
      try { legacy = await readFile(fileParts(['archive.json'])) }
      catch (error) { if (!isMissing(error)) { database.close(); throw error }; legacy = Buffer.from(JSON.stringify(initialManifest())) }
      JSON.parse(legacy.toString('utf8'))
      database.prepare('INSERT INTO archive (id, data) VALUES (1, ?)').run(legacy)
    }
    const migrated = database.prepare("SELECT value FROM metadata WHERE key = 'filesystem_migrated'").get() as { value: string } | undefined
    if (!migrated) {
      await insertLegacyFiles(database, 'files')
      await insertLegacyFiles(database, 'backups')
      database.prepare("INSERT OR REPLACE INTO metadata (key, value) VALUES ('filesystem_migrated', '1')").run()
    }
    db = database
    return database
  })()
  try { return await opening } finally { opening = null }
}

export async function localSnapshot(): Promise<{ manifest: unknown; etag: string }> {
  const row = await (await database()).prepare('SELECT data FROM archive WHERE id = 1').get() as DbRow
  const bytes = Buffer.from(row.data)
  return { manifest: JSON.parse(bytes.toString('utf8')), etag: etag(bytes) }
}

let writeQueue: Promise<unknown> = Promise.resolve()
function serial<T>(run: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(run, run)
  writeQueue = result.catch(() => {})
  return result
}

export async function localPutSnapshot(bytes: Buffer, expected?: string): Promise<void> {
  return serial(async () => {
    const store = await database()
    store.exec('BEGIN IMMEDIATE')
    try {
      const current = store.prepare('SELECT data FROM archive WHERE id = 1').get() as DbRow
      if (!expected || expected !== etag(current.data)) throw new Error('Das Serverarchiv wurde in einem anderen Tab geändert. Bitte neu laden und erneut versuchen.')
      store.prepare('UPDATE archive SET data = ? WHERE id = 1').run(bytes)
      store.exec('COMMIT')
    } catch (error) { store.exec('ROLLBACK'); throw error }
  })
}

export async function localReadFile(parts: string[]): Promise<Buffer | null> {
  const relative = parts.join('/')
  if (!parts.length || parts.some(part => !part || part === '.' || part === '..' || part.includes('/') || part.includes('\\'))) throw new Error('Ungültiger Archivpfad.')
  const db = await database()
  const table = parts[0] === 'files' || parts[0] === 'derived' ? 'files' : null
  if (table) {
    const key = parts[0] === 'files' ? parts.slice(1).join('/') : parts.join('/')
    const row = db.prepare('SELECT data FROM files WHERE path = ?').get(key) as DbRow | undefined
    return row ? Buffer.from(row.data) : null
  }
  const target = fileParts(relative.split('/'))
  try { return await readFile(target) } catch (error) { if (isMissing(error)) return null; throw error }
}
export async function localWriteFile(parts: string[], bytes: Buffer): Promise<void> {
  if (!['files', 'derived'].includes(parts[0]) || parts.length < 3) throw new Error('Ungültiger Dateiablagepfad.')
  const key = parts[0] === 'files' ? parts.slice(1).join('/') : parts.join('/')
  ;(await database()).prepare('INSERT OR REPLACE INTO files (path, data) VALUES (?, ?)').run(key, bytes)
}
export async function localDeleteFile(parts: string[]): Promise<void> {
  if (!['files', 'derived'].includes(parts[0]) || parts.length < 3) throw new Error('Ungültiger Dateiablagepfad.')
  const key = parts[0] === 'files' ? parts.slice(1).join('/') : parts.join('/')
  ;(await database()).prepare('DELETE FROM files WHERE path = ?').run(key)
}
export async function localSaveBackup(bytes: Buffer): Promise<string> {
  const name = `aktenwerk-vollbackup-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.zip`
  ;(await database()).prepare('INSERT INTO backups (path, data) VALUES (?, ?)').run(name, bytes)
  return `backups/${name}`
}
export async function localGetSetting<T>(key: string): Promise<T | null> {
  const row = (await database()).prepare('SELECT value FROM metadata WHERE key = ?').get(key) as { value: string } | undefined
  return row ? JSON.parse(row.value) as T : null
}
export async function localSetSetting(key: string, value: unknown): Promise<void> {
  ;(await database()).prepare('INSERT OR REPLACE INTO metadata (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))
}
export async function localDeleteSetting(key: string): Promise<void> {
  ;(await database()).prepare('DELETE FROM metadata WHERE key = ?').run(key)
}
export async function localReset(): Promise<void> {
  return serial(async () => {
    const store = await database()
    const row = store.prepare('SELECT data FROM archive WHERE id = 1').get() as DbRow | undefined
    if (!row || (JSON.parse(Buffer.from(row.data).toString('utf8')) as { format?: string }).format !== 'aktenwerk-webdav') throw new Error('Serverarchiv konnte nicht sicher erkannt werden.')
    store.exec('PRAGMA secure_delete = ON;')
    store.exec('BEGIN IMMEDIATE')
    try {
      store.prepare('UPDATE archive SET data = ? WHERE id = 1').run(Buffer.from(JSON.stringify(initialManifest())))
      store.exec('DELETE FROM files; DELETE FROM backups; COMMIT;')
    } catch (error) { store.exec('ROLLBACK'); throw error }
    store.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM;')
    await Promise.all([
      rm(fileParts(['archive.json']), { force: true }),
      rm(fileParts(['files']), { recursive: true, force: true }),
      rm(fileParts(['backups']), { recursive: true, force: true }),
    ])
  })
}
