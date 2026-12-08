import { backupDatabaseFile, hasContent, replaceArchive, stats, type ArchiveManifest } from './db'
import { readWebDavArchive, type WebDavConnectionInput } from './webdav-source'

export type ImportResult = {
  source: string
  replaced: boolean
  databaseBackup: string | null
  documents: number
  assets: number
  pdfCopies: number
  people: number
  relations: number
  researchTasks: number
  bytes: number
  missing: string[]
}

export async function importFromWebDav(input: WebDavConnectionInput, options: { replace?: boolean } = {}): Promise<ImportResult> {
  const imported = await readWebDavArchive(input)
  const current = await hasContent()
  if (current && !options.replace) {
    const counts = await stats()
    throw new Error(`Die lokale Datenbank enthält bereits ${counts.documents} Dokumente und ${counts.people} Personen. Setze "Vorhandene Daten ersetzen", um sie durch den WebDAV-Bestand zu ersetzen.`)
  }
  const databaseBackup = current ? await backupDatabaseFile('webdav-import') : null
  await replaceArchive(imported.manifest as ArchiveManifest, imported.files, { ...imported.stats, replaced: current }, imported.stats.source)
  return { ...imported.stats, replaced: current, databaseBackup }
}

let environmentImport: Promise<ImportResult | null> | null = null

export function webdavImportConfigured(): boolean {
  return Boolean(process.env.AKTENWERK_IMPORT_WEBDAV_URL)
}

/**
 * Einmaliger Import beim Start: Wenn die Datenbank leer ist und die
 * AKTENWERK_IMPORT_WEBDAV_*-Variablen gesetzt sind, wird der WebDAV-Bestand
 * automatisch in die lokale Datenbank übernommen. Danach wird WebDAV nie
 * wieder für das Speichern verwendet.
 */
export function ensureEnvironmentImport(): Promise<ImportResult | null> {
  if (environmentImport) return environmentImport
  environmentImport = (async () => {
    const url = process.env.AKTENWERK_IMPORT_WEBDAV_URL
    if (!url) return null
    const username = process.env.AKTENWERK_IMPORT_WEBDAV_USERNAME || ''
    const password = process.env.AKTENWERK_IMPORT_WEBDAV_PASSWORD || ''
    if (!username || !password) {
      console.warn('[import] AKTENWERK_IMPORT_WEBDAV_USERNAME/PASSWORD fehlen; automatischer Import wird übersprungen.')
      return null
    }
    if (await hasContent()) return null
    try {
      const result = await importFromWebDav({ url, username, password, folder: process.env.AKTENWERK_IMPORT_WEBDAV_FOLDER || '' }, { replace: false })
      console.log(`[import] WebDAV-Bestand übernommen: ${result.documents} Dokumente, ${result.assets} Dateien, ${result.people} Personen.`)
      return result
    } catch (error) {
      console.error(`[import] Automatischer WebDAV-Import fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  })()
  return environmentImport
}
