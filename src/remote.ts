import type { ArchiveDocument, Asset, IdFormat } from './storage'
import { DEFAULT_FORMAT, DEFAULT_TYPES, formatCode, parseDocumentNumber, validateIdFormat } from './storage'
import type { Person, Relation } from './people'
import { normalizePerson, validateRelation } from './people'
import type { ResearchTask } from './research'
import { normalizeResearchTask, researchSort } from './research'
import { newId } from './identity'

type StoredAsset = Omit<Asset, 'blob'>
type StoredDocument = Omit<ArchiveDocument, 'assets'> & { assets: StoredAsset[] }
type Manifest = { format: 'aktenwerk-webdav'; version: 2; idFormat: IdFormat; documentTypes: string[]; sequence: number; documents: StoredDocument[]; personSequence: number; people: Person[]; relations: Relation[]; researchTasks: ResearchTask[] }
type Snapshot = { manifest: Manifest; etag: string | null }
function toStored(doc: ArchiveDocument): StoredDocument {
  const { assets, ...rest } = doc
  return { ...rest, assets: assets.map(({ blob: _blob, ...asset }) => asset) }
}
function fileUrl(docId: string, asset: Pick<Asset, 'id' | 'name'>) {
  return `/api/webdav/file?${new URLSearchParams({ doc: docId, asset: asset.id, name: asset.name })}`
}
async function api(url: string, options?: RequestInit): Promise<Response> {
  const response = await fetch(url, { ...options, cache: 'no-store' })
  const expectsJson = !url.startsWith('/api/webdav/file?') || Boolean(options?.method && options.method !== 'GET')
  if (expectsJson && !response.headers.get('content-type')?.includes('application/json')) throw new Error(response.status === 401 || response.status === 403 ? 'Die Archiv-API ist durch Cloudflare Access gesperrt. Bitte dort anmelden und die Seite neu laden.' : 'Archiv-API fehlt auf dieser Website. Cloudflare Pages benötigt die Functions und einen R2- oder WebDAV-Speicher.')
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data.error || `WebDAV-Anfrage fehlgeschlagen (HTTP ${response.status}).`)
  }
  return response
}
async function snapshot(): Promise<Snapshot> {
  const result = await (await api('/api/webdav/snapshot')).json()
  const manifest = result.manifest as Manifest
  return { etag: result.etag, manifest: { ...manifest, version: 2, personSequence: manifest.personSequence || 0, people: (manifest.people || []).map(normalizePerson), relations: manifest.relations || [], researchTasks: (manifest.researchTasks || []).map(normalizeResearchTask) } }
}
async function putSnapshot(manifest: Manifest, etag: string | null) {
  await api('/api/webdav/snapshot', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...(etag ? { 'If-Match': etag } : {}) }, body: JSON.stringify(manifest) })
}
async function upload(docId: string, asset: Asset) {
  await api(fileUrl(docId, asset), { method: 'PUT', headers: { 'Content-Type': asset.type }, body: asset.blob })
}
async function remove(docId: string, asset: Pick<Asset, 'id' | 'name'>) {
  await api(fileUrl(docId, asset), { method: 'DELETE' })
}
export async function remoteListDocuments(): Promise<ArchiveDocument[]> {
  const { manifest } = await snapshot()
  const docs: ArchiveDocument[] = []
  for (const doc of manifest.documents) {
    const assets: Asset[] = []
    for (const asset of doc.assets) {
      const response = await api(fileUrl(doc.id, asset))
      assets.push({ ...asset, blob: await response.blob(), transcript: asset.transcript || '', ocrText: asset.ocrText || '', notes: asset.notes || '' })
    }
    docs.push({ ...doc, personIds: doc.personIds || [], assets, dateStatus: doc.dateStatus || (doc.year || doc.dateLabel ? 'known' : 'unknown') })
  }
  return docs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}
export async function remoteGetIdFormat(): Promise<IdFormat> { return (await snapshot()).manifest.idFormat || DEFAULT_FORMAT }
export async function remoteGetDocumentTypes(): Promise<string[]> { return (await snapshot()).manifest.documentTypes || DEFAULT_TYPES }
function assetFromFile(file: File): Asset {
  return { id: newId(), name: file.name, type: file.type || 'application/octet-stream', size: file.size, blob: file, transcript: '', ocrText: '', notes: '' }
}
export async function remoteCreateDocument(files: File[], values: Partial<ArchiveDocument>): Promise<ArchiveDocument> {
  const { manifest, etag } = await snapshot()
  const format = manifest.idFormat || DEFAULT_FORMAT
  const number = Math.max(format.nextNumber, manifest.sequence + 1)
  const now = new Date().toISOString()
  const doc: ArchiveDocument = {
    id: newId(), number, code: formatCode(number, format),
    title: values.title?.trim() || 'Unbenanntes Dokument', kind: values.kind || 'Sonstiges',
    dateLabel: values.dateLabel || '', year: values.year || '', dateStatus: values.dateStatus || (values.year ? 'known' : 'unknown'),
    place: values.place || '', people: values.people || [], personIds: values.personIds || [], tags: values.tags || [], source: values.source || '', reference: values.reference || '',
    summary: values.summary || '', notes: values.notes || '', transcript: '', ocrText: '', stage: 'captured',
    assets: files.map(assetFromFile), createdAt: now, updatedAt: now,
  }
  const uploaded: Asset[] = []
  try {
    for (const asset of doc.assets) { await upload(doc.id, asset); uploaded.push(asset) }
    manifest.documents.push(toStored(doc))
    manifest.idFormat = { ...format, nextNumber: number + 1 }
    manifest.sequence = number
    await putSnapshot(manifest, etag)
    return doc
  } catch (error) { for (const asset of uploaded) await remove(doc.id, asset).catch(() => {}); throw error }
}
export async function remoteSaveDocument(doc: ArchiveDocument) {
  const { manifest, etag } = await snapshot()
  const old = manifest.documents.find(item => item.id === doc.id)
  if (!old) throw new Error('Dokument im WebDAV-Archiv nicht gefunden.')
  const oldIds = new Set(old.assets.map(asset => asset.id))
  const newIds = new Set(doc.assets.map(asset => asset.id))
  const uploaded: Asset[] = []
  try {
    for (const asset of doc.assets) if (!oldIds.has(asset.id)) { await upload(doc.id, asset); uploaded.push(asset) }
    manifest.documents = manifest.documents.map(item => item.id === doc.id ? toStored({ ...doc, updatedAt: new Date().toISOString() }) : item)
    await putSnapshot(manifest, etag)
    for (const asset of old.assets) if (!newIds.has(asset.id)) await remove(doc.id, asset).catch(() => {})
  } catch (error) { for (const asset of uploaded) await remove(doc.id, asset).catch(() => {}); throw error }
}
export async function remoteDeleteDocument(id: string) {
  const { manifest, etag } = await snapshot()
  const old = manifest.documents.find(doc => doc.id === id)
  if (!old) return
  manifest.documents = manifest.documents.filter(doc => doc.id !== id)
  manifest.relations = manifest.relations.map(relation => ({ ...relation, documentIds: relation.documentIds.filter(documentId => documentId !== id) }))
  manifest.researchTasks = manifest.researchTasks.map(task => ({ ...task, documentIds: task.documentIds.filter(documentId => documentId !== id) }))
  await putSnapshot(manifest, etag)
  for (const asset of old.assets) await remove(id, asset).catch(() => {})
}
export async function remoteSaveIdFormat(value: IdFormat): Promise<IdFormat> {
  const format = validateIdFormat(value)
  const { manifest, etag } = await snapshot()
  const maxNumber = Math.max(0, ...manifest.documents.map(parseDocumentNumber))
  if (format.nextNumber <= maxNumber) throw new Error(`Die nächste Nummer muss größer als ${maxNumber} sein.`)
  manifest.idFormat = format
  manifest.documents = manifest.documents.map(doc => ({ ...doc, number: parseDocumentNumber(doc), code: formatCode(parseDocumentNumber(doc), format) }))
  await putSnapshot(manifest, etag)
  return format
}
export async function remoteSaveDocumentTypes(types: string[], rename?: { from: string; to: string }): Promise<string[]> {
  const cleaned = types.map(type => type.trim()).filter(Boolean)
  if (!cleaned.length || new Set(cleaned.map(type => type.toLocaleLowerCase('de-DE'))).size !== cleaned.length) throw new Error('Dokumenttypen müssen eindeutig und nicht leer sein.')
  const { manifest, etag } = await snapshot()
  manifest.documentTypes = cleaned
  if (rename) manifest.documents = manifest.documents.map(doc => doc.kind === rename.from ? { ...doc, kind: rename.to } : doc)
  await putSnapshot(manifest, etag)
  return cleaned
}
export async function remoteRestoreDocuments(imported: ArchiveDocument[], importedFormat?: IdFormat, importedTypes?: string[], importedPeople: Person[] = [], importedRelations: Relation[] = [], importedTasks: ResearchTask[] = []) {
  const { manifest, etag } = await snapshot()
  const existing = manifest.documents
  const importedIds = new Set(imported.map(doc => doc.id))
  const used = new Set(existing.filter(doc => !importedIds.has(doc.id)).map(parseDocumentNumber))
  const format = existing.length ? manifest.idFormat : importedFormat ? validateIdFormat(importedFormat) : manifest.idFormat
  let next = Math.max(format.nextNumber, manifest.sequence + 1, ...Array.from(used, number => number + 1), 1)
  let added = 0, replaced = 0, renumbered = 0
  const updates: ArchiveDocument[] = []
  for (const raw of imported) {
    const old = existing.find(doc => doc.id === raw.id)
    if (old) replaced++; else added++
    let number = parseDocumentNumber(raw)
    if (!number || used.has(number)) { number = next++; renumbered++ }
    used.add(number); next = Math.max(next, number + 1)
    updates.push({ ...raw, number, code: formatCode(number, format) })
  }
  const uploaded: Array<{ docId: string; asset: Asset }> = []
  const overwritten: Array<{ docId: string; asset: Asset }> = []
  try {
    for (const doc of updates) for (const asset of doc.assets) {
      const old = existing.find(item => item.id === doc.id)?.assets.find(item => item.id === asset.id)
      if (old) {
        const response = await api(fileUrl(doc.id, old))
        overwritten.push({ docId: doc.id, asset: { ...asset, name: old.name, type: old.type, blob: await response.blob() } })
      }
      await upload(doc.id, asset)
      if (!old) uploaded.push({ docId: doc.id, asset })
    }
    manifest.documents = [...existing.filter(doc => !importedIds.has(doc.id)), ...updates.map(toStored)]
    manifest.idFormat = { ...format, nextNumber: next }
    manifest.sequence = next - 1
    manifest.documentTypes = Array.from(new Set([...(existing.length ? manifest.documentTypes : importedTypes || manifest.documentTypes), ...updates.map(doc => doc.kind)]))
    const peopleById = new Map(manifest.people.map(person => [person.id, person]))
    const usedPersonNumbers = new Set(manifest.people.map(person => person.number))
    let personSequence = Math.max(manifest.personSequence, ...usedPersonNumbers, 0)
    for (const raw of importedPeople) {
      let person = normalizePerson(raw)
      if (!peopleById.has(person.id) && (!person.number || usedPersonNumbers.has(person.number))) {
        personSequence++
        person = { ...person, number: personSequence, code: `P-${String(personSequence).padStart(5, '0')}` }
      }
      usedPersonNumbers.add(person.number)
      personSequence = Math.max(personSequence, person.number)
      peopleById.set(person.id, person)
    }
    manifest.people = Array.from(peopleById.values())
    manifest.personSequence = personSequence
    const relationById = new Map(manifest.relations.map(relation => [relation.id, relation]))
    for (const relation of importedRelations) {
      if (peopleById.has(relation.fromId) && peopleById.has(relation.toId)) relationById.set(relation.id, relation)
    }
    manifest.relations = Array.from(relationById.values())
    const taskById = new Map(manifest.researchTasks.map(task => [task.id, task]))
    for (const raw of importedTasks) {
      const task = normalizeResearchTask(raw)
      if (!task.id || !task.title.trim()) throw new Error('Eine Forschungsfrage im Backup ist unvollständig.')
      taskById.set(task.id, { ...task, personIds: task.personIds.filter(id => peopleById.has(id)), documentIds: task.documentIds.filter(id => manifest.documents.some(doc => doc.id === id)) })
    }
    manifest.researchTasks = Array.from(taskById.values())
    await putSnapshot(manifest, etag)
    for (const doc of updates) {
      const old = existing.find(item => item.id === doc.id)
      for (const asset of old?.assets || []) if (!doc.assets.some(item => item.id === asset.id)) await remove(doc.id, asset).catch(() => {})
    }
    return { added, replaced, renumbered }
  } catch (error) { for (const item of uploaded) await remove(item.docId, item.asset).catch(() => {}); for (const item of overwritten) await upload(item.docId, item.asset).catch(() => {}); throw error }
}
export async function remoteListPeople(): Promise<{ people: Person[]; relations: Relation[] }> {
  const { manifest } = await snapshot()
  return { people: manifest.people, relations: manifest.relations }
}
export async function remoteCreatePerson(name: string): Promise<Person> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Bitte einen Namen oder Arbeitsnamen eingeben.')
  const { manifest, etag } = await snapshot()
  const number = Math.max(manifest.personSequence, ...manifest.people.map(person => person.number), 0) + 1
  const now = new Date().toISOString()
  const person: Person = { id: newId(), number, code: `P-${String(number).padStart(5, '0')}`, name: trimmed, portraitAssetId: '',
    aliases: [], birth: { value: '', precision: 'unknown' }, death: { value: '', precision: 'unknown' },
    birthPlace: '', deathPlace: '', occupation: '', residence: '', biography: '', notes: '', tags: [], fields: [], createdAt: now, updatedAt: now }
  manifest.people.push(person)
  manifest.personSequence = number
  await putSnapshot(manifest, etag)
  return person
}
export async function remoteSavePerson(person: Person): Promise<void> {
  const { manifest, etag } = await snapshot()
  if (!manifest.people.some(item => item.id === person.id)) throw new Error('Person im WebDAV-Archiv nicht gefunden.')
  if (!person.name.trim()) throw new Error('Der Name darf nicht leer sein.')
  manifest.people = manifest.people.map(item => item.id === person.id ? normalizePerson({ ...person, name: person.name.trim(), updatedAt: new Date().toISOString() }) : item)
  await putSnapshot(manifest, etag)
}
export async function remoteDeletePerson(id: string): Promise<void> {
  const { manifest, etag } = await snapshot()
  manifest.people = manifest.people.filter(person => person.id !== id)
  manifest.relations = manifest.relations.filter(relation => relation.fromId !== id && relation.toId !== id)
  manifest.documents = manifest.documents.map(doc => ({ ...doc, personIds: (doc.personIds || []).filter(personId => personId !== id) }))
  manifest.researchTasks = manifest.researchTasks.map(task => ({ ...task, personIds: task.personIds.filter(personId => personId !== id) }))
  await putSnapshot(manifest, etag)
}
export async function remoteAddRelation(input: Omit<Relation, 'id' | 'createdAt'>): Promise<Relation> {
  const { manifest, etag } = await snapshot()
  const relation: Relation = { ...input, id: newId(), createdAt: new Date().toISOString() }
  validateRelation(manifest.people, manifest.relations, relation)
  manifest.relations.push(relation)
  await putSnapshot(manifest, etag)
  return relation
}
export async function remoteDeleteRelation(id: string): Promise<void> {
  const { manifest, etag } = await snapshot()
  manifest.relations = manifest.relations.filter(relation => relation.id !== id)
  await putSnapshot(manifest, etag)
}
export async function remoteListResearchTasks(): Promise<ResearchTask[]> {
  return (await snapshot()).manifest.researchTasks.sort(researchSort)
}
export async function remoteCreateResearchTask(title: string): Promise<ResearchTask> {
  if (!title.trim()) throw new Error('Bitte eine Forschungsfrage benennen.')
  const { manifest, etag } = await snapshot()
  const now = new Date().toISOString()
  const task: ResearchTask = { id: newId(), title: title.trim(), question: '', status: 'open', priority: 'normal', personIds: [], documentIds: [], nextStep: '', finding: '', createdAt: now, updatedAt: now }
  manifest.researchTasks.push(task)
  await putSnapshot(manifest, etag)
  return task
}
export async function remoteSaveResearchTask(value: ResearchTask): Promise<void> {
  const { manifest, etag } = await snapshot()
  if (!value.title.trim()) throw new Error('Die Forschungsfrage braucht einen Titel.')
  if (!manifest.researchTasks.some(task => task.id === value.id)) throw new Error('Forschungsfrage im WebDAV-Archiv nicht gefunden.')
  const personIds = new Set(manifest.people.map(person => person.id))
  const documentIds = new Set(manifest.documents.map(doc => doc.id))
  const task = normalizeResearchTask({ ...value, title: value.title.trim(), personIds: value.personIds.filter(id => personIds.has(id)), documentIds: value.documentIds.filter(id => documentIds.has(id)), updatedAt: new Date().toISOString() })
  manifest.researchTasks = manifest.researchTasks.map(item => item.id === task.id ? task : item)
  await putSnapshot(manifest, etag)
}
export async function remoteDeleteResearchTask(id: string): Promise<void> {
  const { manifest, etag } = await snapshot()
  manifest.researchTasks = manifest.researchTasks.filter(task => task.id !== id)
  await putSnapshot(manifest, etag)
}
export type WebDavStatus = { connected: boolean; mode: 'local' | 'webdav' | 'cloud'; provider?: 'R2' | 'WebDAV'; url?: string; folder?: string; username?: string }
export async function webdavStatus(): Promise<WebDavStatus> { return (await api('/api/webdav/status')).json() }
export async function connectWebDav(input: { url: string; folder: string; username: string; password: string }): Promise<WebDavStatus> {
  return (await api('/api/webdav/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })).json()
}
export async function disconnectWebDav() { await api('/api/webdav/disconnect', { method: 'POST' }) }
export async function resetLocalArchive() { await api('/api/webdav/local/reset', { method: 'POST' }) }
export async function saveBackupToWebDav(blob: Blob): Promise<{ path: string; size: number }> {
  return (await api('/api/webdav/backup', { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: blob })).json()
}
