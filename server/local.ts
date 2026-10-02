import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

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
function file(parts: string[]): string {
  const base = root()
  const target = path.resolve(base, ...parts)
  if (target !== base && !target.startsWith(base + path.sep)) throw new Error('Ungültiger Dateipfad.')
  return target
}
function etag(bytes: Buffer): string { return `"${createHash('sha256').update(bytes).digest('hex')}"` }
async function atomicWrite(target: string, bytes: Buffer) {
  await mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${randomUUID()}.tmp`
  try { await writeFile(temporary, bytes); await rename(temporary, target) }
  catch (error) { await rm(temporary, { force: true }).catch(() => {}); throw error }
}

let writeQueue: Promise<unknown> = Promise.resolve()
function serial<T>(run: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(run, run)
  writeQueue = result.catch(() => {})
  return result
}

export async function localSnapshot(): Promise<{ manifest: unknown; etag: string }> {
  const target = file(['archive.json'])
  let bytes: Buffer
  try { bytes = await readFile(target) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    await mkdir(root(), { recursive: true })
    try { await writeFile(target, JSON.stringify(initialManifest()), { flag: 'wx' }) }
    catch (creationError) { if ((creationError as NodeJS.ErrnoException).code !== 'EEXIST') throw creationError }
    bytes = await readFile(target)
  }
  return { manifest: JSON.parse(bytes.toString('utf8')), etag: etag(bytes) }
}

export async function localPutSnapshot(bytes: Buffer, expected?: string): Promise<void> {
  return serial(async () => {
    const current = await localSnapshot()
    if (!expected || expected !== current.etag) throw new Error('Das Serverarchiv wurde in einem anderen Tab geändert. Bitte neu laden und erneut versuchen.')
    await atomicWrite(file(['archive.json']), bytes)
  })
}

export async function localReadFile(parts: string[]): Promise<Buffer | null> {
  try { return await readFile(file(parts)) }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
}
export async function localWriteFile(parts: string[], bytes: Buffer): Promise<void> { await atomicWrite(file(parts), bytes) }
export async function localDeleteFile(parts: string[]): Promise<void> { await rm(file(parts), { force: true }) }
export async function localSaveBackup(bytes: Buffer): Promise<string> {
  const name = `aktenwerk-vollbackup-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.zip`
  const location = `backups/${name}`
  await atomicWrite(file(['backups', name]), bytes)
  return location
}
export async function localReset(): Promise<void> {
  await serial(async () => {
    const { manifest } = await localSnapshot()
    if ((manifest as { format?: string }).format !== 'aktenwerk-webdav') throw new Error('Serverarchiv konnte nicht sicher erkannt werden.')
    await rm(file(['archive.json']), { force: true })
    await rm(file(['files']), { recursive: true, force: true })
    await rm(file(['backups']), { recursive: true, force: true })
  })
}
