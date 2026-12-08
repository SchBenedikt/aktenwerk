import type { Person, Relation } from './people'
import type { ResearchTask } from './research'
import type { Project } from './projects'
import { newId } from './identity'

export type Stage = 'captured' | 'described' | 'transcribed' | 'verified'
/** Markierter Bereich auf einer Bildseite; Koordinaten als Anteile der Bildbreite und -höhe (0–1). */
export type Annotation = { id: string; x: number; y: number; width: number; height: number; note: string; createdAt: string }
export type Asset = { id: string; name: string; type: string; size: number; blob: Blob; transcript: string; ocrText: string; notes: string; annotations?: Annotation[]; reviewedAt?: string; remote?: boolean; remoteUrl?: string; missing?: boolean; forceUpload?: boolean }
export type SourceDescription = {
  repository: string; collection: string; creator: string; folio: string
  language: string; medium: string; extent: string; condition: string; rights: string; reliability: string
  sourceUrl: string; accessedAt: string; citation: string; critique: string; transcriptionPolicy: string
}
export type PdfCopy = { name: string; size: number; createdAt: string; blob?: Blob; remoteUrl?: string }
export type ArchiveDocument = {
  id: string; number: number; code: string; title: string; kind: string
  /** Archivdokument, das einem Projekt zugeordnet wurde. */
  projectId?: string
  /** Exaktes Datum als JJJJ-MM-TT, wenn Tag und Monat bekannt sind. */
  dateISO?: string
  dateLabel: string; year: string; dateStatus: 'known' | 'approx' | 'unknown'; place: string; people: string[]; personIds: string[]; tags: string[]
  source: string; reference: string; summary: string; notes: string
  description?: SourceDescription
  transcript: string; ocrText: string; stage: Stage; assets: Asset[]; pdfCopy?: PdfCopy
  createdAt: string; updatedAt: string
}
export type IdFormat = { prefix: string; separator: string; padding: number; nextNumber: number }
export const DEFAULT_FORMAT: IdFormat = { prefix: 'SCH', separator: '-', padding: 5, nextNumber: 1 }
export const DEFAULT_TYPES = ['Brief', 'Urkunde', 'Foto', 'Tagebuch', 'Postkarte', 'Zeitung', 'Notiz', 'Sonstiges']
export function formatCode(number: number, format: IdFormat): string { return `${format.prefix}${format.separator}${String(number).padStart(format.padding, '0')}` }
export function formatExactDate(value?: string): string {
  const match = (value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  return match ? `${match[3]}.${match[2]}.${match[1]}` : ''
}
/** Beste verfügbare Datumsangabe: genaues Datum, sonst Freitext, sonst Jahr. */
export function documentDate(doc: Pick<ArchiveDocument, 'dateISO' | 'dateLabel' | 'year'>): string {
  return formatExactDate(doc.dateISO) || doc.dateLabel || doc.year
}
/** Sortierbare Datumsangabe, die ein exaktes Datum bevorzugt. */
export function documentDateSort(doc: Pick<ArchiveDocument, 'dateISO' | 'dateLabel' | 'year'>): string {
  return doc.dateISO || doc.year || doc.dateLabel || ''
}
export function normalizeAnnotations(value: unknown): Annotation[] {
  if (!Array.isArray(value)) return []
  const clamp = (number: unknown) => Math.min(1, Math.max(0, Number(number) || 0))
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map(item => ({ id: String(item.id || newId()), note: String(item.note || ''), createdAt: String(item.createdAt || ''), x: clamp(item.x), y: clamp(item.y), width: clamp(item.width), height: clamp(item.height) }))
    .filter(item => item.width > 0 && item.height > 0)
}
export function parseDocumentNumber(doc: { number?: number; code?: string }): number {
  if (Number.isSafeInteger(doc.number) && (doc.number ?? 0) > 0) return doc.number!
  return Number(doc.code?.match(/(\d+)$/)?.[1] || 0)
}
export function validateIdFormat(value: IdFormat): IdFormat {
  const prefix = value.prefix.trim().toUpperCase()
  if (!/^[A-Z0-9ÄÖÜ]{1,12}$/.test(prefix)) throw new Error('Das Kürzel muss 1–12 Buchstaben oder Zahlen enthalten.')
  if (!['-', '/', '_', ''].includes(value.separator)) throw new Error('Ungültiges Trennzeichen.')
  if (!Number.isInteger(value.padding) || value.padding < 2 || value.padding > 9) throw new Error('Die Stellenzahl muss zwischen 2 und 9 liegen.')
  if (!Number.isSafeInteger(value.nextNumber) || value.nextNumber < 1) throw new Error('Die nächste Nummer muss eine positive ganze Zahl sein.')
  return { prefix, separator: value.separator, padding: value.padding, nextNumber: value.nextNumber }
}
export async function listDocuments(): Promise<ArchiveDocument[]> { return (await import('./remote')).remoteListDocuments() }
export async function getIdFormat(): Promise<IdFormat> { return (await import('./remote')).remoteGetIdFormat() }
export async function getDocumentTypes(): Promise<string[]> { return (await import('./remote')).remoteGetDocumentTypes() }
export async function saveDocumentTypes(types: string[], rename?: { from: string; to: string }): Promise<string[]> { return (await import('./remote')).remoteSaveDocumentTypes(types, rename) }
export async function saveIdFormat(value: IdFormat): Promise<IdFormat> { return (await import('./remote')).remoteSaveIdFormat(value) }
export async function createDocument(files: File[], values: Partial<ArchiveDocument>, onProgress?: (label: string) => void): Promise<ArchiveDocument> { return (await import('./remote')).remoteCreateDocument(files, values, onProgress) }
export async function saveDocument(doc: ArchiveDocument): Promise<void> { return (await import('./remote')).remoteSaveDocument(doc) }
export async function deleteDocument(id: string): Promise<void> { return (await import('./remote')).remoteDeleteDocument(id) }
export async function addAssets(doc: ArchiveDocument, files: File[]): Promise<ArchiveDocument> {
  const assets = files.map(file => ({ id: newId(), name: file.name, type: file.type || 'application/octet-stream', size: file.size, blob: file, transcript: '', ocrText: '', notes: '', annotations: [] }))
  const updated = { ...doc, assets: [...doc.assets, ...assets] }
  await saveDocument(updated)
  return updated
}
export async function restoreDocuments(imported: ArchiveDocument[], importedFormat?: IdFormat, importedTypes?: string[], people: Person[] = [], relations: Relation[] = [], researchTasks: ResearchTask[] = [], projects: Project[] = []): Promise<{ added: number; replaced: number; renumbered: number }> {
  return (await import('./remote')).remoteRestoreDocuments(imported, importedFormat, importedTypes, people, relations, researchTasks, projects)
}

// This reader exists only to move archives created by older Aktenwerk versions
// into the local server database. No new record is ever written to IndexedDB.
const LEGACY_DB = 'aktenwerk-archiv'
function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })
}
export type LegacyArchive = { documents: ArchiveDocument[]; idFormat: IdFormat; documentTypes: string[] }
export async function readLegacyArchive(): Promise<LegacyArchive | null> {
  if (typeof indexedDB === 'undefined' || !indexedDB.databases) return null
  const databases = await indexedDB.databases()
  if (!databases.some(info => info.name === LEGACY_DB)) return null
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(LEGACY_DB)
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    if (!db.objectStoreNames.contains('documents')) return null
    const tx = db.transaction(Array.from(db.objectStoreNames).filter(name => ['documents', 'files', 'settings'].includes(name)), 'readonly')
    const docs = await request(tx.objectStore('documents').getAll() as IDBRequest<ArchiveDocument[]>)
    const storedFiles = db.objectStoreNames.contains('files') ? await request(tx.objectStore('files').getAll() as IDBRequest<Array<{ id: string; blob: Blob }>>) : []
    const blobs = new Map(storedFiles.map(file => [file.id, file.blob]))
    const settings = db.objectStoreNames.contains('settings') ? tx.objectStore('settings') : null
    const format = settings ? await request(settings.get('idFormat') as IDBRequest<IdFormat | undefined>) : undefined
    const types = settings ? await request(settings.get('documentTypes') as IDBRequest<string[] | undefined>) : undefined
    const documents = docs.map(doc => ({
      ...doc, number: parseDocumentNumber(doc), personIds: doc.personIds || [], dateStatus: doc.dateStatus || (doc.year || doc.dateLabel ? 'known' : 'unknown'),
      assets: (doc.assets || []).map((asset, index) => ({ ...asset, blob: asset.blob || blobs.get(asset.id) || new Blob(),
        transcript: asset.transcript ?? (index === 0 ? doc.transcript || '' : ''), ocrText: asset.ocrText ?? (index === 0 ? doc.ocrText || '' : ''), notes: asset.notes || '', annotations: normalizeAnnotations(asset.annotations) })),
    }))
    if (documents.some(doc => doc.assets.some(asset => !asset.blob.size && asset.size > 0))) throw new Error('Im alten Browserarchiv fehlt mindestens eine Originaldatei. Der Bestand wird nicht gelöscht.')
    return { documents, idFormat: format || DEFAULT_FORMAT, documentTypes: types || DEFAULT_TYPES }
  } finally { db.close() }
}
export async function removeLegacyArchive(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  await new Promise<void>((resolve, reject) => {
    const deleted = indexedDB.deleteDatabase(LEGACY_DB)
    deleted.onsuccess = () => resolve()
    deleted.onerror = () => reject(deleted.error)
    deleted.onblocked = () => reject(new Error('Das alte Browserarchiv ist noch in einem anderen Tab geöffnet. Bitte alte Tabs schließen und erneut versuchen.'))
  })
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem('aktenwerk-storage-mode')
    localStorage.removeItem('aktenwerk-webdav-details')
  }
}
