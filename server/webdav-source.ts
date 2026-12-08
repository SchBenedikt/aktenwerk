export type WebDavConnectionInput = { url: string; folder?: string; username: string; password: string }
export type WebDavImport = {
  manifest: Record<string, unknown>
  files: Array<{ path: string; data: Buffer }>
  stats: {
    documents: number
    assets: number
    pdfCopies: number
    people: number
    relations: number
    researchTasks: number
    bytes: number
    missing: string[]
    source: string
  }
}

const MAX_JSON_BYTES = 10 * 1024 * 1024
const MAX_FILE_BYTES = 100 * 1024 * 1024
const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024
const RECORD_KINDS = ['documents', 'people', 'relations', 'researchTasks'] as const
type RecordKind = typeof RECORD_KINDS[number]

type Source = { root: URL; username: string; password: string; label: string }
type SplitIndex = {
  format: 'aktenwerk-webdav'; version: 3; storage: 'split-v1'
  idFormat: unknown; documentTypes: string[]; sequence: number; personSequence: number
  records: Record<RecordKind, Record<string, string>>
}

function safeSegment(value: string, label: string): string {
  if (!value || value === '.' || value === '..' || value.length > 255 || /[\\/\x00-\x1f]/.test(value)) throw new Error(`Ungültiger ${label}.`)
  return value
}

function sourceFrom(input: WebDavConnectionInput): Source {
  let base: URL
  try { base = new URL(String(input.url || '').trim()) }
  catch { throw new Error('Bitte eine gültige WebDAV-URL angeben.') }
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname))) throw new Error('WebDAV benötigt HTTPS (oder localhost für Tests).')
  if (base.username || base.password || base.search || base.hash) throw new Error('Die WebDAV-URL darf keine Zugangsdaten oder Parameter enthalten.')
  const username = String(input.username || '').trim()
  const password = String(input.password || '')
  if (!username || !password) throw new Error('Benutzername und App-Passwort fehlen.')
  const folder = String(input.folder || '').split('/').filter(Boolean).map(part => safeSegment(part, 'Ordnername'))
  const root = new URL(base.href.endsWith('/') ? base.href : `${base.href}/`)
  for (const part of folder) root.pathname = `${root.pathname.replace(/\/$/, '')}/${encodeURIComponent(part)}`
  if (!root.pathname.endsWith('/')) root.pathname += '/'
  return { root, username, password, label: `${base.origin}${root.pathname}` }
}

function urlAt(source: Source, parts: string[]): URL {
  return new URL(parts.map(part => encodeURIComponent(part)).join('/'), source.root)
}

function headers(source: Source): Headers {
  return new Headers({ Authorization: `Basic ${Buffer.from(`${source.username}:${source.password}`).toString('base64')}` })
}

async function request(source: Source, parts: string[]): Promise<Response> {
  return fetch(urlAt(source, parts), { method: 'GET', headers: headers(source), redirect: 'manual' })
}

async function readBytes(response: Response, max: number, label: string): Promise<Buffer> {
  const announced = Number(response.headers.get('content-length') || 0)
  if (announced > max) throw new Error(`${label} ist zu groß (Höchstgrenze ${Math.round(max / 1048576)} MB).`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length > max) throw new Error(`${label} ist zu groß (Höchstgrenze ${Math.round(max / 1048576)} MB).`)
  return bytes
}

async function remoteError(response: Response, label: string): Promise<never> {
  let detail = ''
  try {
    const body = (await response.text()).slice(0, 2048)
    const message = body.match(/<(?:[\w-]+:)?message\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?message>/i)?.[1]
    detail = (message || body).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)
  } catch { /* optionale Fehlermeldung */ }
  if (/secure view policy/i.test(detail)) throw new Error('Nextcloud blockiert Downloads in diesem Ordner durch die Secure-View-Richtlinie. Bitte Secure View deaktivieren oder einen Ordner mit Lesezugriff wählen.')
  throw new Error(`${label} fehlgeschlagen (HTTP ${response.status})${detail ? `: ${detail}` : ''}.`)
}

function isSplitIndex(value: unknown): value is SplitIndex {
  const candidate = value as Partial<SplitIndex> | null
  return candidate?.format === 'aktenwerk-webdav' && candidate.version === 3 && candidate.storage === 'split-v1' &&
    Boolean(candidate.records) && RECORD_KINDS.every(kind => candidate.records?.[kind] && typeof candidate.records[kind] === 'object')
}

function normalizeManifest(stored: Record<string, unknown>): Record<string, unknown> {
  if (stored.format !== 'aktenwerk-webdav' || ![1, 2].includes(Number(stored.version)) || !Array.isArray(stored.documents)) {
    throw new Error('Der WebDAV-Ordner enthält kein gültiges Aktenwerk-Archiv.')
  }
  return {
    ...stored,
    version: 2,
    people: Array.isArray(stored.people) ? stored.people : [],
    relations: Array.isArray(stored.relations) ? stored.relations : [],
    researchTasks: Array.isArray(stored.researchTasks) ? stored.researchTasks : [],
  }
}

async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await work(items[index])
    }
  })
  await Promise.all(workers)
  return results
}

async function readSplitManifest(source: Source, index: SplitIndex): Promise<Record<string, unknown>> {
  const collections = await Promise.all(RECORD_KINDS.map(async kind => {
    const entries = Object.entries(index.records[kind] || {})
    const records = await mapLimit(entries, 4, async ([id, hash]) => {
      safeSegment(id, 'Datensatz-ID')
      safeSegment(String(hash), 'Datensatz-Prüfsumme')
      const response = await request(source, ['records', kind, id, `${hash}.json`])
      if (!response.ok) await remoteError(response, `Archivdatensatz ${id} lesen`)
      return await response.json() as unknown
    })
    return [kind, records] as const
  }))
  return {
    format: 'aktenwerk-webdav', version: 2, idFormat: index.idFormat, documentTypes: index.documentTypes || [],
    sequence: index.sequence || 0, personSequence: index.personSequence || 0,
    ...Object.fromEntries(collections),
  }
}

export async function readWebDavArchive(input: WebDavConnectionInput): Promise<WebDavImport> {
  const source = sourceFrom(input)
  const response = await request(source, ['archive.json'])
  if (response.status === 404) throw new Error(`Im WebDAV-Ordner ${source.root.pathname} liegt kein Aktenwerk-Archiv (archive.json fehlt).`)
  if (!response.ok) await remoteError(response, 'WebDAV-Archiv lesen')
  const stored = await readBytes(response, MAX_JSON_BYTES, 'Archivindex')
  let manifest: Record<string, unknown>
  try { manifest = JSON.parse(stored.toString('utf8')) as Record<string, unknown> }
  catch { throw new Error('Die Archivdatei im WebDAV-Ordner ist kein gültiges JSON.') }
  manifest = isSplitIndex(manifest) ? await readSplitManifest(source, manifest) : normalizeManifest(manifest)

  const documents = manifest.documents as Array<Record<string, unknown>>
  const files: Array<{ path: string; data: Buffer }> = []
  const missing: string[] = []
  let bytes = 0
  let assets = 0
  let pdfCopies = 0
  for (const [index, doc] of documents.entries()) {
    const documentId = safeSegment(String(doc.id || ''), `Dokument-ID (Eintrag ${index + 1})`)
    const documentAssets = Array.isArray(doc.assets) ? doc.assets as Array<Record<string, unknown>> : []
    for (const asset of documentAssets) {
      const assetId = safeSegment(String(asset.id || ''), 'Datei-ID')
      const name = String(asset.name || assetId).replace(/[\\/\x00-\x1f]/g, '_')
      const response = await request(source, ['files', documentId, `${assetId}--${name}`])
      if (response.status === 404) { missing.push(`${documentId}/${name}`); continue }
      if (!response.ok) await remoteError(response, `Originaldatei ${name} lesen`)
      const data = await readBytes(response, MAX_FILE_BYTES, `Originaldatei ${name}`)
      bytes += data.length
      if (bytes > MAX_TOTAL_BYTES) throw new Error('Der WebDAV-Bestand überschreitet die Importgrenze von 2 GB.')
      files.push({ path: `${documentId}/${assetId}--${name}`, data })
      assets++
    }
    if (doc.pdfCopy) {
      const response = await request(source, ['derived', documentId, 'document.pdf'])
      if (response.ok) {
        const data = await readBytes(response, MAX_FILE_BYTES, `PDF-Nutzungskopie ${documentId}`)
        bytes += data.length
        files.push({ path: `derived/${documentId}/document.pdf`, data })
        pdfCopies++
      } else if (response.status !== 404) await remoteError(response, `PDF-Nutzungskopie ${documentId} lesen`)
    }
  }
  const sourceLabel = source.label.replace(/\/$/, '')
  return {
    manifest,
    files,
    stats: {
      documents: documents.length,
      assets,
      pdfCopies,
      people: (manifest.people as unknown[] | undefined)?.length || 0,
      relations: (manifest.relations as unknown[] | undefined)?.length || 0,
      researchTasks: (manifest.researchTasks as unknown[] | undefined)?.length || 0,
      bytes,
      missing,
      source: sourceLabel,
    },
  }
}

