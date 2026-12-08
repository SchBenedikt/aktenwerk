import type { ArchiveDocument, Asset, IdFormat, PdfCopy } from './storage'
import { DEFAULT_FORMAT, DEFAULT_TYPES, formatCode, normalizeAnnotations, parseDocumentNumber, validateIdFormat } from './storage'
import type { Person, Relation } from './people'
import { normalizePerson, validateRelation } from './people'
import type { ResearchTask } from './research'
import { normalizeResearchTask, researchSort } from './research'
import type { Project, SourceCandidate } from './projects'
import { linkCandidate, normalizeCandidate, normalizeProject } from './projects'
import { newId } from './identity'
import { createAccessPdf } from './pdf'

type StoredAsset = Omit<Asset, 'blob' | 'remote' | 'remoteUrl' | 'missing' | 'forceUpload'>
type StoredPdfCopy = Omit<PdfCopy, 'blob' | 'remoteUrl'>
type StoredDocument = Omit<ArchiveDocument, 'assets' | 'pdfCopy'> & { assets: StoredAsset[]; pdfCopy?: StoredPdfCopy }
type Manifest = { format: 'aktenwerk-webdav'; version: 2; idFormat: IdFormat; documentTypes: string[]; sequence: number; documents: StoredDocument[]; personSequence: number; people: Person[]; relations: Relation[]; researchTasks: ResearchTask[]; projectSequence: number; projects: Project[] }
type Snapshot = { manifest: Manifest; etag: string | null }
async function loadDocuments(manifest: Manifest): Promise<ArchiveDocument[]> {
  return manifest.documents.map(doc => ({
    ...doc,
    personIds: doc.personIds || [],
    assets: doc.assets.map(asset => ({ ...asset, blob: new Blob([], { type: asset.type || 'application/octet-stream' }), remote: true, remoteUrl: remoteAssetUrl(doc.id, asset), transcript: asset.transcript || '', ocrText: asset.ocrText || '', notes: asset.notes || '', annotations: normalizeAnnotations(asset.annotations) })),
    pdfCopy: doc.pdfCopy ? { ...doc.pdfCopy, remoteUrl: remotePdfUrl(doc.id) } : undefined,
    dateStatus: doc.dateStatus || (doc.year || doc.dateLabel ? 'known' : 'unknown'),
  })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}
function toStored(doc: ArchiveDocument): StoredDocument {
  const { assets, pdfCopy, ...rest } = doc
  const storedPdf = pdfCopy ? { name: pdfCopy.name, size: pdfCopy.size, createdAt: pdfCopy.createdAt } : undefined
  return { ...rest, pdfCopy: storedPdf, assets: assets.map(({ blob: _blob, remote: _remote, remoteUrl: _remoteUrl, missing: _missing, forceUpload: _forceUpload, ...asset }) => asset) }
}
export function remoteAssetUrl(docId: string, asset: Pick<Asset, 'id' | 'name'>) {
  return `/api/archive/file?${new URLSearchParams({ doc: docId, asset: asset.id, name: asset.name })}`
}
export function remotePdfUrl(docId: string) { return `/api/archive/pdf?${new URLSearchParams({ doc: docId })}` }
async function api(url: string, options?: RequestInit): Promise<Response> {
  const headers = new Headers(options?.headers)
  headers.set('X-Aktenwerk', '1')
  const response = await fetch(url, { ...options, cache: 'no-store', headers })
  const binaryGet = (url.startsWith('/api/archive/file?') || url.startsWith('/api/archive/pdf?')) && (!options?.method || options.method === 'GET')
  const expectsJson = !binaryGet
  if (expectsJson && !response.headers.get('content-type')?.includes('application/json')) throw new Error(response.status === 401 || response.status === 403 ? 'Die Archiv-API ist gesperrt. Bitte anmelden und die Seite neu laden.' : 'Der Aktenwerk-Server antwortet nicht mit der Archiv-API. Bitte Deployment und Datenbank prüfen.')
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data.error || `Archiv-Anfrage fehlgeschlagen (HTTP ${response.status}).`)
  }
  return response
}
async function snapshot(): Promise<Snapshot> {
  const result = await (await api('/api/archive/snapshot')).json()
  const manifest = result.manifest as Manifest
  return { etag: result.etag, manifest: { ...manifest, version: 2, idFormat: manifest.idFormat || DEFAULT_FORMAT, personSequence: manifest.personSequence || 0, people: (manifest.people || []).map(normalizePerson), relations: manifest.relations || [], researchTasks: (manifest.researchTasks || []).map(normalizeResearchTask), projectSequence: manifest.projectSequence || 0, projects: (manifest.projects || []).map(normalizeProject) } }
}
async function putSnapshot(manifest: Manifest, etag: string | null) {
  await api('/api/archive/snapshot', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...(etag ? { 'If-Match': etag } : {}) }, body: JSON.stringify(manifest) })
}
async function upload(docId: string, asset: Asset) {
  await api(remoteAssetUrl(docId, asset), { method: 'PUT', headers: { 'Content-Type': asset.type }, body: asset.blob })
}
async function remove(docId: string, asset: Pick<Asset, 'id' | 'name'>) {
  await api(remoteAssetUrl(docId, asset), { method: 'DELETE' })
}
async function uploadPdf(docId: string, blob: Blob) { await api(remotePdfUrl(docId), { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: blob }) }
async function removePdf(docId: string) { await api(remotePdfUrl(docId), { method: 'DELETE' }) }
export async function remoteLoadAsset(docId: string, asset: Asset): Promise<Asset> {
  if (!asset.remote && !asset.missing) return asset
  try { return { ...asset, blob: await (await api(remoteAssetUrl(docId, asset))).blob(), remote: false, missing: false } }
  catch (error) {
    if (error instanceof Error && /Datei .*nicht gefunden/.test(error.message)) return { ...asset, blob: new Blob([], { type: asset.type }), remote: false, missing: true }
    throw error
  }
}
export async function remoteHydrateDocuments(documents: ArchiveDocument[], progress?: (value: number) => void): Promise<ArchiveDocument[]> {
  const total = documents.reduce((count, doc) => count + doc.assets.length + (doc.pdfCopy ? 1 : 0), 0)
  let done = 0
  const hydrated: ArchiveDocument[] = []
  for (const doc of documents) {
    const assets = await Promise.all(doc.assets.map(async asset => {
      const loaded = await remoteLoadAsset(doc.id, asset)
      if (loaded.missing) throw new Error(`Originaldatei ${doc.code} · ${asset.name} fehlt auf dem Server.`)
      done++; progress?.(total ? done / total : 1)
      return loaded
    }))
    let pdfCopy = doc.pdfCopy
    if (pdfCopy && !pdfCopy.blob) {
      try {
        const response = await api(remotePdfUrl(doc.id))
        const blob = await response.blob()
        pdfCopy = blob.size ? { ...pdfCopy, blob } : undefined
      } catch { pdfCopy = undefined }
      done++; progress?.(total ? done / total : 1)
    }
    hydrated.push({ ...doc, assets, pdfCopy })
  }
  return hydrated
}
export async function remoteEnsurePdfCopy(document: ArchiveDocument): Promise<ArchiveDocument> {
  if (!document.assets.length) return document
  if (document.pdfCopy?.blob) return document
  if (document.pdfCopy) {
    try {
      const blob = await (await api(remotePdfUrl(document.id))).blob()
      if (blob.size) return { ...document, pdfCopy: { ...document.pdfCopy, blob } }
    } catch { /* Regenerate a missing or unreadable derived copy from the originals. */ }
  }
  if (document.assets.length === 1 && document.assets[0].type === 'application/pdf') {
    const asset = await remoteLoadAsset(document.id, document.assets[0])
    if (asset.missing || !asset.blob.size) throw new Error(`Original-PDF für ${document.code} fehlt.`)
    return { ...document, assets: [asset], pdfCopy: { name: asset.name, size: asset.size, createdAt: document.updatedAt, blob: asset.blob, remoteUrl: remotePdfUrl(document.id) } }
  }
  const assets = await Promise.all(document.assets.map(asset => remoteLoadAsset(document.id, asset)))
  if (assets.some(asset => asset.missing)) throw new Error(`PDF für ${document.code} nicht möglich: Eine Originaldatei fehlt.`)
  let pdf: Blob | null = null
  try { pdf = await createAccessPdf(assets.map(asset => new File([asset.blob], asset.name, { type: asset.type })), document.title) } catch { pdf = null }
  if (!pdf) return document
  await uploadPdf(document.id, pdf)
  const { manifest, etag } = await snapshot()
  const pdfCopy: PdfCopy = { name: document.pdfCopy?.name || `${document.code.replaceAll('/', '-')}.pdf`, size: pdf.size, createdAt: new Date().toISOString(), blob: pdf, remoteUrl: remotePdfUrl(document.id) }
  manifest.documents = manifest.documents.map(item => item.id === document.id ? { ...item, pdfCopy: { name: pdfCopy.name, size: pdfCopy.size, createdAt: pdfCopy.createdAt } } : item)
  await putSnapshot(manifest, etag)
  return { ...document, assets, pdfCopy }
}
export async function remoteListDocuments(): Promise<ArchiveDocument[]> {
  const { manifest } = await snapshot()
  return loadDocuments(manifest)
}
export async function remoteLoadArchive(): Promise<{ documents: ArchiveDocument[]; people: Person[]; relations: Relation[]; researchTasks: ResearchTask[]; projects: Project[]; idFormat: IdFormat; documentTypes: string[]; revision: string }> {
  const current = await snapshot()
  return {
    documents: await loadDocuments(current.manifest),
    people: current.manifest.people,
    relations: current.manifest.relations,
    researchTasks: [...current.manifest.researchTasks].sort(researchSort),
    projects: current.manifest.projects,
    idFormat: current.manifest.idFormat || DEFAULT_FORMAT,
    documentTypes: current.manifest.documentTypes || DEFAULT_TYPES,
    revision: current.etag || JSON.stringify(current.manifest),
  }
}
export async function remoteGetIdFormat(): Promise<IdFormat> { return (await snapshot()).manifest.idFormat || DEFAULT_FORMAT }
export async function remoteGetDocumentTypes(): Promise<string[]> { return (await snapshot()).manifest.documentTypes || DEFAULT_TYPES }
function assetFromFile(file: File): Asset {
  return { id: newId(), name: file.name, type: file.type || 'application/octet-stream', size: file.size, blob: file, transcript: '', ocrText: '', notes: '', annotations: [] }
}
export async function remoteCreateDocument(files: File[], values: Partial<ArchiveDocument>, onProgress?: (label: string) => void): Promise<ArchiveDocument> {
  const { manifest, etag } = await snapshot()
  const format = manifest.idFormat || DEFAULT_FORMAT
  const number = Math.max(format.nextNumber, manifest.sequence + 1)
  const now = new Date().toISOString()
  const code = formatCode(number, format)
  const title = values.title?.trim() || code
  const singlePdf = files.length === 1 && files[0].type === 'application/pdf'
  const pdfName = `${formatCode(number, format).replaceAll('/', '-')}.pdf`
  const doc: ArchiveDocument = {
    id: newId(), number, code,
    title, kind: values.kind || 'Sonstiges',
    dateISO: values.dateISO || '', dateLabel: values.dateLabel || '', year: values.year || '', dateStatus: values.dateStatus || (values.year ? 'known' : 'unknown'),
    place: values.place || '', people: values.people || [], personIds: values.personIds || [], tags: values.tags || [], source: values.source || '', reference: values.reference || '',
    summary: values.summary || '', notes: values.notes || '', transcript: '', ocrText: '', stage: 'captured',
    description: values.description,
    assets: files.map(assetFromFile), pdfCopy: undefined, createdAt: now, updatedAt: now,
  }
  const uploaded: Asset[] = []
  const total = doc.assets.length
  let finished = 0
  const tick = () => { finished++; if (total) onProgress?.(`Datei ${finished} von ${total} wird gesichert …`) }
  try {
    const transfers = await Promise.allSettled(doc.assets.map(async asset => { await upload(doc.id, asset); uploaded.push(asset); tick() }))
    const failed = transfers.find(result => result.status === 'rejected')
    if (failed?.status === 'rejected') throw failed.reason
    manifest.documents.push(toStored(doc))
    manifest.idFormat = { ...format, nextNumber: number + 1 }
    manifest.sequence = number
    onProgress?.('Metadaten werden gesichert …')
    await putSnapshot(manifest, etag)
  } catch (error) {
    for (const asset of uploaded) await remove(doc.id, asset).catch(() => {})
    throw error
  }
  let pdfCopy: ArchiveDocument['pdfCopy']
  if (!singlePdf) {
    onProgress?.('PDF-Nutzungskopie wird erstellt …')
    let pdf: Blob | null = null
    try { pdf = await createAccessPdf(files, title) } catch { pdf = null }
    if (pdf) {
      try {
        await uploadPdf(doc.id, pdf)
        const fresh = await snapshot()
        if (fresh.manifest.documents.some(item => item.id === doc.id)) {
          const storedCopy = { name: pdfName, size: pdf.size, createdAt: now }
          fresh.manifest.documents = fresh.manifest.documents.map(item => item.id === doc.id ? { ...item, pdfCopy: storedCopy } : item)
          await putSnapshot(fresh.manifest, fresh.etag)
          pdfCopy = { ...storedCopy, remoteUrl: remotePdfUrl(doc.id) }
        } else await removePdf(doc.id).catch(() => {})
      } catch { await removePdf(doc.id).catch(() => {}) }
    }
  }
  return { ...doc, pdfCopy }
}
export async function remoteSaveDocument(doc: ArchiveDocument, conflictRetry = 0) {
  const { manifest, etag } = await snapshot()
  const old = manifest.documents.find(item => item.id === doc.id)
  if (!old) throw new Error('Dokument im Archiv nicht gefunden.')
  const oldIds = new Set(old.assets.map(asset => asset.id))
  const newIds = new Set(doc.assets.map(asset => asset.id))
  const uploaded: Asset[] = []
  try {
    for (const asset of doc.assets) if (!oldIds.has(asset.id) || asset.forceUpload) { await upload(doc.id, asset); uploaded.push(asset) }
    let saved = { ...doc, updatedAt: new Date().toISOString() }
    const pagesChanged = old.assets.map(asset => asset.id).join('|') !== doc.assets.map(asset => asset.id).join('|')
    if (pagesChanged && doc.assets.length) {
      if (doc.assets.length === 1 && doc.assets[0].type === 'application/pdf') {
        if (old.pdfCopy) await removePdf(doc.id).catch(() => {})
        saved = { ...saved, pdfCopy: undefined }
      } else {
        const assets = await Promise.all(doc.assets.map(asset => remoteLoadAsset(doc.id, asset)))
        if (assets.some(asset => asset.missing)) throw new Error('Eine Originaldatei fehlt; die PDF-Nutzungskopie konnte nicht erneuert werden.')
        let pdf: Blob | null = null
        try { pdf = await createAccessPdf(assets.map(asset => new File([asset.blob], asset.name, { type: asset.type })), doc.title) } catch { pdf = null }
        if (pdf) {
          await uploadPdf(doc.id, pdf)
          saved = { ...saved, pdfCopy: { name: doc.pdfCopy?.name || `${doc.code.replaceAll('/', '-')}.pdf`, size: pdf.size, createdAt: new Date().toISOString(), remoteUrl: remotePdfUrl(doc.id) } }
        }
      }
    }
    if (pagesChanged && !doc.assets.length) { await removePdf(doc.id).catch(() => {}); saved = { ...saved, pdfCopy: undefined } }
    manifest.documents = manifest.documents.map(item => item.id === doc.id ? toStored(saved) : item)
    await putSnapshot(manifest, etag)
    for (const asset of old.assets) if (!newIds.has(asset.id)) await remove(doc.id, asset).catch(() => {})
  } catch (error) {
    for (const asset of uploaded) await remove(doc.id, asset).catch(() => {})
    const message = error instanceof Error ? error.message : String(error)
    // A different tab may have changed the archive after our snapshot was read.
    // Re-read it and apply this document once more, preserving unrelated records.
    if (conflictRetry < 2 && /gleichzeitig geändert|anderswo geändert|in einem anderen Tab geändert/i.test(message)) {
      return remoteSaveDocument(doc, conflictRetry + 1)
    }
    throw error
  }
}
export async function remoteDeleteDocument(id: string) {
  const { manifest, etag } = await snapshot()
  const old = manifest.documents.find(doc => doc.id === id)
  if (!old) return
  manifest.documents = manifest.documents.filter(doc => doc.id !== id)
  manifest.relations = manifest.relations.map(relation => ({ ...relation, documentIds: relation.documentIds.filter(documentId => documentId !== id) }))
  manifest.researchTasks = manifest.researchTasks.map(task => ({ ...task, documentIds: task.documentIds.filter(documentId => documentId !== id) }))
  manifest.projects = manifest.projects.map(project => ({ ...project, candidates: project.candidates.map(candidate => candidate.documentId === id ? linkCandidate(candidate, '') : candidate) }))
  await putSnapshot(manifest, etag)
  for (const asset of old.assets) await remove(id, asset).catch(() => {})
  if (old.pdfCopy) await removePdf(id).catch(() => {})
}
export async function remoteSaveIdFormat(value: IdFormat): Promise<IdFormat> {
  const format = validateIdFormat(value)
  const { manifest, etag } = await snapshot()
  const maxNumber = Math.max(0, ...signatureNumbers(manifest))
  if (format.nextNumber <= maxNumber) throw new Error(`Die nächste Nummer muss größer als ${maxNumber} sein.`)
  manifest.idFormat = format
  manifest.documents = manifest.documents.map(doc => ({ ...doc, number: parseDocumentNumber(doc), code: formatCode(parseDocumentNumber(doc), format) }))
  manifest.projects = manifest.projects.map(project => ({
    ...project,
    number: signatureNumber(project.code),
    code: signatureNumber(project.code) > 0 ? formatCode(signatureNumber(project.code), format) : project.code,
    candidates: project.candidates.map(candidate => ({ ...candidate, number: signatureNumber(candidate.code), code: formatCode(signatureNumber(candidate.code), format) })),
  }))
  manifest.sequence = Math.max(manifest.sequence || 0, maxNumber)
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
export async function remoteRestoreDocuments(imported: ArchiveDocument[], importedFormat?: IdFormat, importedTypes?: string[], importedPeople: Person[] = [], importedRelations: Relation[] = [], importedTasks: ResearchTask[] = [], importedProjects: Project[] = []) {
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
      if (asset.missing) continue
      const old = existing.find(item => item.id === doc.id)?.assets.find(item => item.id === asset.id)
      if (old) {
        const response = await api(remoteAssetUrl(doc.id, old))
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
    const projectById = new Map(manifest.projects.map(project => [project.id, project]))
    for (const raw of importedProjects) {
      const project = normalizeProject(raw)
      if (!project.id || !project.name.trim()) throw new Error('Ein Projekt im Backup ist unvollständig.')
      const candidates = project.candidates.map(candidate => ({ ...normalizeCandidate(candidate), documentId: manifest.documents.some(doc => doc.id === candidate.documentId) ? candidate.documentId : '' }))
      projectById.set(project.id, { ...project, candidates })
    }
    manifest.projects = Array.from(projectById.values())
    assignUniqueProjectSignatures(manifest)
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
export async function remoteGetRevision(): Promise<string> {
  const result = await (await api('/api/archive/revision')).json()
  return result.revision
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
  if (!manifest.people.some(item => item.id === person.id)) throw new Error('Person im Archiv nicht gefunden.')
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
  const task: ResearchTask = { id: newId(), title: title.trim(), question: '', status: 'open', priority: 'normal', personIds: [], documentIds: [], nextStep: '', finding: '', sourceAssessments: [], createdAt: now, updatedAt: now }
  manifest.researchTasks.push(task)
  await putSnapshot(manifest, etag)
  return task
}
export async function remoteSaveResearchTask(value: ResearchTask): Promise<void> {
  const { manifest, etag } = await snapshot()
  if (!value.title.trim()) throw new Error('Die Forschungsfrage braucht einen Titel.')
  if (!manifest.researchTasks.some(task => task.id === value.id)) throw new Error('Forschungsfrage im Archiv nicht gefunden.')
  const personIds = new Set(manifest.people.map(person => person.id))
  const documentIds = new Set(manifest.documents.map(doc => doc.id))
  const now = new Date().toISOString()
  const task = normalizeResearchTask({ ...value, title: value.title.trim(), personIds: value.personIds.filter(id => personIds.has(id)), documentIds: value.documentIds.filter(id => documentIds.has(id)), updatedAt: now })
  manifest.researchTasks = manifest.researchTasks.map(item => item.id === task.id ? task : item)
  if (task.projectId) {
    manifest.projects = manifest.projects.map(project => project.id === task.projectId
      ? { ...project, name: task.title, question: task.question, updatedAt: project.name === task.title && project.question === task.question ? project.updatedAt : now }
      : project)
  }
  await putSnapshot(manifest, etag)
}
export async function remoteDeleteResearchTask(id: string): Promise<void> {
  const { manifest, etag } = await snapshot()
  const task = manifest.researchTasks.find(item => item.id === id)
  manifest.researchTasks = manifest.researchTasks.filter(item => item.id !== id)
  if (task?.projectId) {
    manifest.projects = manifest.projects.map(project => project.id === task.projectId
      ? { ...project, question: '', updatedAt: new Date().toISOString() }
      : project)
  }
  await putSnapshot(manifest, etag)
}
export async function remoteListProjects(): Promise<Project[]> {
  return (await snapshot()).manifest.projects
}
function signatureNumber(code: string | undefined): number {
  return Number(code?.match(/(\d+)$/)?.[1] || 0)
}
function signatureNumbers(manifest: Manifest): number[] {
  return [
    ...manifest.documents.map(doc => signatureNumber(doc.code)),
    ...manifest.projects.flatMap(project => [signatureNumber(project.code), ...project.candidates.map(candidate => signatureNumber(candidate.code))]),
  ].filter(number => number > 0)
}
function nextSignatureNumber(manifest: Manifest): number {
  return Math.max(manifest.idFormat?.nextNumber || 1, (manifest.sequence || 0) + 1, ...signatureNumbers(manifest).map(number => number + 1), 1)
}
function usedSignatureNumbers(manifest: Manifest, exceptProjectId?: string): Set<number> {
  const used = new Set<number>()
  for (const doc of manifest.documents) { const number = signatureNumber(doc.code); if (number) used.add(number) }
  for (const project of manifest.projects) {
    if (project.id === exceptProjectId) continue
    const projectNumber = signatureNumber(project.code); if (projectNumber) used.add(projectNumber)
    for (const candidate of project.candidates) { const candidateNumber = signatureNumber(candidate.code); if (candidateNumber) used.add(candidateNumber) }
  }
  return used
}
function assignUniqueProjectSignatures(manifest: Manifest): void {
  const format = manifest.idFormat || DEFAULT_FORMAT
  const used = new Set<number>()
  for (const doc of manifest.documents) { const number = signatureNumber(doc.code); if (number) used.add(number) }
  let next = Math.max(format.nextNumber || 1, (manifest.sequence || 0) + 1, ...signatureNumbers(manifest).map(number => number + 1), 1)
  const claim = (entity: { number: number; code: string }) => {
    const number = signatureNumber(entity.code)
    if (number > 0 && !used.has(number) && formatCode(number, format) === entity.code) { used.add(number); next = Math.max(next, number + 1); entity.number = number; return }
    entity.number = next
    entity.code = formatCode(next, format)
    used.add(next)
    next++
  }
  for (const project of manifest.projects) {
    claim(project)
    for (const candidate of project.candidates) claim(candidate)
  }
  manifest.idFormat = { ...format, nextNumber: Math.max(next, ...Array.from(used).map(number => number + 1)) }
  manifest.sequence = Math.max(manifest.sequence || 0, ...Array.from(used))
}
function syncProjectTask(manifest: Manifest, project: Project, now: string): void {
  const question = project.question.trim()
  const task = manifest.researchTasks.find(item => item.projectId === project.id)
  if (!task) {
    if (!question) return
    manifest.researchTasks.push({
      id: newId(), projectId: project.id, title: project.name, question, status: 'open', priority: 'normal',
      personIds: [], documentIds: [], nextStep: '', finding: '', sourceAssessments: [], hypothesis: '', method: '',
      conflicts: '', confidence: 'open', journal: [], createdAt: now, updatedAt: now,
    })
    return
  }
  if (task.title === project.name && task.question === question) return
  task.title = project.name
  task.question = question
  task.updatedAt = now
}
export async function remoteCreateProject(name: string, question = ''): Promise<Project> {
  if (!name.trim()) throw new Error('Bitte einen Projektnamen eingeben.')
  const { manifest, etag } = await snapshot()
  const format = manifest.idFormat || DEFAULT_FORMAT
  const number = nextSignatureNumber(manifest)
  const now = new Date().toISOString()
  const project: Project = { id: newId(), number, code: formatCode(number, format), name: name.trim(), question: question.trim(), notes: [], candidates: [], createdAt: now, updatedAt: now }
  manifest.projects.push(project)
  manifest.idFormat = { ...format, nextNumber: number + 1 }
  manifest.sequence = Math.max(manifest.sequence || 0, number)
  syncProjectTask(manifest, project, now)
  await putSnapshot(manifest, etag)
  return project
}
export async function remoteSaveProject(value: Project): Promise<Project> {
  const { manifest, etag } = await snapshot()
  if (!value.name.trim()) throw new Error('Das Projekt braucht einen Namen.')
  if (!manifest.projects.some(project => project.id === value.id)) throw new Error('Projekt im Archiv nicht gefunden.')
  const format = manifest.idFormat || DEFAULT_FORMAT
  const documentIds = new Set(manifest.documents.map(doc => doc.id))
  const used = usedSignatureNumbers(manifest, value.id)
  const projectNumber = signatureNumber(value.code)
  if (projectNumber) used.add(projectNumber)
  let next = nextSignatureNumber(manifest)
  const candidates = (value.candidates || []).filter(candidate => candidate.title.trim() || candidate.documentId).map((candidate): SourceCandidate => {
    const documentId = documentIds.has(candidate.documentId) ? candidate.documentId : ''
    const number = signatureNumber(candidate.code)
    const keep = number > 0 && !used.has(number) && formatCode(number, format) === candidate.code
    const assigned = keep ? number : next++
    used.add(assigned)
    next = Math.max(next, assigned + 1)
    return normalizeCandidate({ ...candidate, number: assigned, code: formatCode(assigned, format), documentId, status: documentId ? (candidate.status === 'excluded' ? 'excluded' : 'linked') : candidate.status === 'linked' ? 'found' : candidate.status })
  })
  const now = new Date().toISOString()
  const project = normalizeProject({ ...value, number: projectNumber || next++, name: value.name.trim(), candidates, updatedAt: now })
  manifest.projects = manifest.projects.map(item => item.id === project.id ? project : item)
  assignUniqueProjectSignatures(manifest)
  const saved = manifest.projects.find(item => item.id === project.id) || project
  syncProjectTask(manifest, saved, now)
  await putSnapshot(manifest, etag)
  return saved
}
export async function remoteDeleteProject(id: string): Promise<void> {
  const { manifest, etag } = await snapshot()
  manifest.projects = manifest.projects.filter(project => project.id !== id)
  manifest.documents = manifest.documents.map(doc => doc.projectId === id ? { ...doc, projectId: '' } : doc)
  manifest.researchTasks = manifest.researchTasks.map(task => task.projectId === id ? { ...task, projectId: '', updatedAt: new Date().toISOString() } : task)
  await putSnapshot(manifest, etag)
}
export type ArchiveStatus = {
  connected: boolean
  mode: 'local'
  database?: { engine: 'sqlite'; schemaVersion: number; documents: number; people: number; relations: number; researchTasks: number; projects: number; files: number; fileBytes: number; backups: number; updatedAt: string | null }
  import?: { webdavConfigured: boolean }
}
export type WebDavImportResult = { imported: true; source: string; replaced: boolean; documents: number; assets: number; pdfCopies: number; people: number; relations: number; researchTasks: number; bytes: number; missing: string[] }
export async function archiveStatus(): Promise<ArchiveStatus> { return (await api('/api/archive/status')).json() }
export async function importWebDav(input: { url: string; folder: string; username: string; password: string; replace?: boolean }): Promise<WebDavImportResult> {
  return (await api('/api/archive/import/webdav', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })).json()
}
export async function resetArchive() { await api('/api/archive/reset', { method: 'POST' }) }
export async function saveBackup(blob: Blob): Promise<{ path: string; size: number }> {
  return (await api('/api/archive/backup', { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: blob })).json()
}
