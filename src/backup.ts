import JSZip from 'jszip'
import type { ArchiveDocument, Asset, IdFormat } from './storage'
import { documentDate, normalizeAnnotations, restoreDocuments } from './storage'
import type { Person, Relation } from './people'
import type { ResearchTask } from './research'
import type { Project } from './projects'
import { blobSha256 } from './identity'
import { createAccessPdf } from './pdf'
import { researchReport, sourceCitation, sourceDescription } from './sources'

type ManifestAsset = Omit<Asset, 'blob' | 'remote' | 'remoteUrl' | 'missing' | 'forceUpload'> & { sha256?: string }
type ManifestDocument = Omit<ArchiveDocument, 'assets' | 'pdfCopy'> & { assets: ManifestAsset[]; pdfCopy?: { name: string; size: number; createdAt: string } }
type Manifest = { format: 'aktenwerk'; version: 1 | 2 | 3 | 4 | 5 | 6 | 7; exportedAt: string; idFormat?: IdFormat; documentTypes?: string[]; documents: ManifestDocument[]; people?: Person[]; relations?: Relation[]; researchTasks?: ResearchTask[]; projects?: Project[] }
export type BackupPreview = { documents: ArchiveDocument[]; people: Person[]; relations: Relation[]; researchTasks: ResearchTask[]; projects: Project[]; idFormat?: IdFormat; documentTypes?: string[]; exportedAt: string; size: number }

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name; a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
export { download as downloadFile }
async function sha256(blob: Blob): Promise<string> {
  return blobSha256(blob)
}
function csvValue(value: string | number): string {
  return `"${String(value).replaceAll('"', '""')}"`
}
export function catalogCsv(docs: ArchiveDocument[]): string {
  const cols = ['ID', 'Titel', 'Typ', 'Jahr', 'Genaues Datum', 'Datierung', 'Datum/Zeitraum', 'Ort', 'Erwähnte Namen', 'Verknüpfte Personen-IDs', 'Schlagwörter', 'Herkunft', 'Original-Signatur', 'Status', 'Dateien', 'Kurzbeschreibung', 'Notizen', 'Erstellt', 'Bearbeitet', 'Aufbewahrungsort', 'Bestand', 'Urheber', 'Blatt/Seite', 'Online-Fundstelle', 'Abrufdatum', 'Quellenzitat', 'Quellenkritik', 'Transkriptionsregeln', 'Geprüfte Abschriften']
  const rows = docs.map(d => { const meta = sourceDescription(d); return [d.code, d.title, d.kind, d.year, d.dateISO || '', d.dateStatus, d.dateLabel, d.place, d.people.join('; '), (d.personIds || []).join('; '), d.tags.join('; '), d.source, d.reference, d.stage, d.assets.length, d.summary, d.notes, d.createdAt, d.updatedAt, meta.repository, meta.collection, meta.creator, meta.folio, meta.sourceUrl, meta.accessedAt, sourceCitation(d), meta.critique, meta.transcriptionPolicy, d.assets.filter(asset => asset.reviewedAt && asset.transcript.trim()).length] })
  return '\uFEFF' + [cols, ...rows].map(row => row.map(csvValue).join(';')).join('\r\n')
}
export function documentText(doc: ArchiveDocument): string {
  const header = `${doc.code} — ${doc.title}\nTyp: ${doc.kind}\nDatum: ${doc.dateStatus === 'unknown' ? 'unbekannt' : documentDate(doc) || 'unbekannt'}\nOrt: ${doc.place || 'unbekannt'}\nPersonen: ${doc.people.join(', ') || '—'}\nQuellenzitat: ${sourceCitation(doc)}\nTranskriptionsregeln: ${sourceDescription(doc).transcriptionPolicy || 'Nicht dokumentiert'}\n\n`
  const pages = doc.assets.map((asset, i) => {
    const marks = (asset.annotations || []).map((annotation, index) => `Bereich ${index + 1}: ${annotation.note.trim() || 'ohne Notiz'}`).join('\n')
    return `SEITE ${i + 1} — ${asset.name}\nPrüfung: ${asset.reviewedAt ? `Am Original geprüft (${asset.reviewedAt.slice(0, 10)})` : 'Noch nicht als geprüft markiert'}\n\n${asset.transcript || '—'}${asset.notes ? `\n\nAnmerkungen: ${asset.notes}` : ''}${marks ? `\n\nBereichsnotizen:\n${marks}` : ''}`
  }).join('\n\n---\n\n')
  const legacy = !doc.assets.length && doc.transcript ? doc.transcript : ''
  return header + (pages || legacy || 'Kein Transkript vorhanden.') + `\n\nDOKUMENTNOTIZEN\n${doc.notes || '—'}\n`
}
function peopleCsv(people: Person[]): string {
  const columns = ['ID', 'Interne ID', 'Name', 'Weitere Namen', 'Geburt', 'Geburt Genauigkeit', 'Geburtsort', 'Tod', 'Tod Genauigkeit', 'Sterbeort', 'Beruf', 'Wohnort', 'Schlagwörter', 'Biografie', 'Notizen']
  const rows = people.map(person => [person.code, person.id, person.name, person.aliases.join('; '), person.birth.value, person.birth.precision, person.birthPlace, person.death.value, person.death.precision, person.deathPlace, person.occupation, person.residence, person.tags.join('; '), person.biography, person.notes])
  return '\uFEFF' + [columns, ...rows].map(row => row.map(csvValue).join(';')).join('\r\n')
}
function relationsCsv(relations: Relation[]): string {
  const columns = ['ID', 'Von Personen-ID', 'Zu Personen-ID', 'Beziehung', 'Hinweis', 'Belege']
  const rows = relations.map(relation => [relation.id, relation.fromId, relation.toId, relation.type, relation.note, relation.documentIds.join('; ')])
  return '\uFEFF' + [columns, ...rows].map(row => row.map(csvValue).join(';')).join('\r\n')
}
function researchCsv(tasks: ResearchTask[]): string {
  const columns = ['ID', 'Titel', 'Frage', 'Status', 'Priorität', 'Personen-IDs', 'Dokument-IDs', 'Quellenkritik (JSON)', 'Nächster Schritt', 'Befund', 'Erstellt', 'Bearbeitet', 'Arbeitshypothese', 'Rechercheplan', 'Widersprüche', 'Ergebniseinordnung', 'Forschungsprotokoll (JSON)']
  const rows = tasks.map(task => [task.id, task.title, task.question, task.status, task.priority, task.personIds.join('; '), task.documentIds.join('; '), JSON.stringify(task.sourceAssessments || []), task.nextStep, task.finding, task.createdAt, task.updatedAt, task.hypothesis || '', task.method || '', task.conflicts || '', task.confidence || 'open', JSON.stringify(task.journal || [])])
  return '\uFEFF' + [columns, ...rows].map(row => row.map(csvValue).join(';')).join('\r\n')
}
export function exportText(doc: ArchiveDocument) {
  download(new Blob([documentText(doc)], { type: 'text/plain;charset=utf-8' }), `${doc.code.replaceAll('/', '-')}-transkript.txt`)
}
export function exportCatalog(docs: ArchiveDocument[]) {
  download(new Blob([catalogCsv(docs)], { type: 'text/csv;charset=utf-8' }), `aktenwerk-katalog-${new Date().toISOString().slice(0, 10)}.csv`)
}
export function exportResearchReport(task: ResearchTask, docs: ArchiveDocument[]) {
  download(new Blob([researchReport(task, docs)], { type: 'text/markdown;charset=utf-8' }), `forschungsakte-${safeFilePart(task.title).slice(0, 100)}.md`)
}
export async function buildBackup(docs: ArchiveDocument[], idFormat: IdFormat, progress?: (value: number) => void, documentTypes?: string[], people: Person[] = [], relations: Relation[] = [], researchTasks: ResearchTask[] = [], projects: Project[] = []): Promise<Blob> {
  const zip = new JSZip()
  const manifest: ManifestDocument[] = []
  const count = docs.reduce((n, d) => n + d.assets.length, 0)
  let processed = 0
  for (const doc of docs) {
    const assets: ManifestAsset[] = []
    for (const asset of doc.assets) {
      const { blob, remote: _remote, remoteUrl: _remoteUrl, missing: _missing, forceUpload: _forceUpload, ...meta } = asset
      assets.push({ ...meta, sha256: await sha256(blob) })
      zip.file(`files/${doc.id}/${asset.id}`, blob)
      processed++
      progress?.(count ? Math.round(processed / count * 85) : 85)
    }
    const { assets: _assets, pdfCopy, ...rest } = doc
    if (pdfCopy?.blob) zip.file(`pdf/${doc.id}/${pdfCopy.name}`, pdfCopy.blob)
    manifest.push({ ...rest, assets, pdfCopy: pdfCopy ? { name: pdfCopy.name, size: pdfCopy.size, createdAt: pdfCopy.createdAt } : undefined })
    zip.file(`transcripts/${doc.code.replaceAll('/', '-')}.txt`, documentText(doc))
  }
  const data: Manifest = { format: 'aktenwerk', version: 7, exportedAt: new Date().toISOString(), idFormat, documentTypes, documents: manifest, people, relations, researchTasks, projects }
  zip.file('manifest.json', JSON.stringify(data, null, 2))
  zip.file('catalog.csv', catalogCsv(docs))
  zip.file('people.csv', peopleCsv(people))
  zip.file('relations.csv', relationsCsv(relations))
  zip.file('research.csv', researchCsv(researchTasks))
  for (const task of researchTasks) zip.file(`research/${safeFilePart(task.id)}.md`, researchReport(task, docs))
  for (const person of people) {
    const fields = person.fields.map(field => `${field.label}: ${field.value}`).join('\n')
    zip.file(`profiles/${person.code.replace(/[^\w-]/g, '_')}.txt`, `${person.code} — ${person.name}\nWeitere Namen: ${person.aliases.join(', ') || '—'}\nGeburt: ${person.birth.precision === 'unknown' ? 'unbekannt' : person.birth.value}\nGeburtsort: ${person.birthPlace || '—'}\nTod: ${person.death.precision === 'unknown' ? 'unbekannt' : person.death.value}\nSterbeort: ${person.deathPlace || '—'}\nBeruf: ${person.occupation || '—'}\nWohnort: ${person.residence || '—'}\n\nLEBEN\n${person.biography || '—'}\n\nWEITERE ANGABEN\n${fields || '—'}\n\nNOTIZEN\n${person.notes || '—'}\n`)
  }
  zip.file('README.txt', 'Aktenwerk-Backup\n\nmanifest.json enthält alle Dokumente, Personen, Beziehungen, Forschungsfragen, Projekte mit Quellenkandidaten und Einstellungen.\nfiles/ enthält unveränderte Originaldateien.\ntranscripts/ enthält lesbare Abschriften.\nprofiles/ enthält lesbare Steckbriefe.\ncatalog.csv, people.csv, relations.csv und research.csv enthalten Tabellenübersichten.\n\nDieses ZIP kann in Aktenwerk wieder importiert werden.\n')
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }, info => progress?.(85 + Math.round(info.percent * .15)))
  progress?.(100)
  return new Blob([bytes as BlobPart], { type: 'application/zip' })
}
export async function exportBackup(docs: ArchiveDocument[], idFormat: IdFormat, progress?: (value: number) => void, documentTypes?: string[], people: Person[] = [], relations: Relation[] = [], researchTasks: ResearchTask[] = [], projects: Project[] = []) {
  const blob = await buildBackup(docs, idFormat, progress, documentTypes, people, relations, researchTasks, projects)
  download(blob, `aktenwerk-vollbackup-${new Date().toISOString().slice(0, 10)}.zip`)
}
function safeFilePart(value: string) { return value.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || 'unbenannt' }
export async function buildOriginalsZip(docs: ArchiveDocument[], progress?: (value: number) => void): Promise<Blob> {
  const zip = new JSZip()
  const total = docs.reduce((sum, doc) => sum + doc.assets.length, 0)
  let done = 0
  const skipped: string[] = []
  const skippedPdfs: string[] = []
  for (const doc of docs) {
    const folder = `${safeFilePart(doc.code)}_${safeFilePart(doc.title)}`
    if (!doc.assets.length) { skipped.push(`${doc.code}: keine Originaldatei erfasst`); continue }
    const names = new Set<string>()
    for (const asset of doc.assets) {
      if (!asset.blob || asset.missing || asset.blob.size === 0) throw new Error(`Originaldatei ${doc.code} · ${asset.name} fehlt oder ist leer.`)
      const originalName = safeFilePart(asset.name)
      const dot = originalName.lastIndexOf('.')
      const stem = dot > 0 ? originalName.slice(0, dot) : originalName
      const extension = dot > 0 ? originalName.slice(dot) : ''
      let uniqueName = originalName
      let suffix = 2
      while (names.has(uniqueName)) uniqueName = `${stem}_${suffix++}${extension}`
      names.add(uniqueName)
      zip.file(`Originale/${folder}/${uniqueName}`, asset.blob)
      done++
      progress?.(total ? Math.round(done / total * 65) : 65)
    }
    let pdf = doc.pdfCopy?.blob || (doc.assets.length === 1 && doc.assets[0].type === 'application/pdf'
      ? doc.assets[0].blob
      : null)
    if (!pdf) try { pdf = await createAccessPdf(doc.assets.map(asset => new File([asset.blob], asset.name, { type: asset.type })), doc.title) }
    catch (error) { skippedPdfs.push(`${doc.code}: ${error instanceof Error ? error.message : 'PDF-Erstellung fehlgeschlagen'}`) }
    if (pdf) zip.file(`PDF-Nutzungskopien/${folder}.pdf`, pdf)
    else if (!skippedPdfs.some(item => item.startsWith(`${doc.code}:`))) skippedPdfs.push(`${doc.code}: keine PDF-Nutzungskopie erzeugbar`)
  }
  zip.file('README.txt', `Aktenwerk – Originaldateien und PDF-Nutzungskopien\n\nOriginale/ enthält die unveränderten archivierten Dateien, gruppiert nach Signatur und Titel. PDF-Nutzungskopien/ enthält die vorhandenen und erzeugbaren PDFs. PDF-Dateien sind Nutzungskopien und ersetzen nicht die Originaldateien.\n\nNicht enthaltene Originale:\n${skipped.length ? skipped.join('\n') : 'Keine.'}\n\nNicht erzeugbare PDF-Nutzungskopien (Originale sind enthalten):\n${skippedPdfs.length ? skippedPdfs.join('\n') : 'Keine.'}\n`)
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }, info => progress?.(65 + Math.round(info.percent * .35)))
  progress?.(100)
  return new Blob([bytes as BlobPart], { type: 'application/zip' })
}
export async function exportOriginalsZip(docs: ArchiveDocument[], progress?: (value: number) => void) {
  const blob = await buildOriginalsZip(docs, progress)
  download(blob, `aktenwerk-originale-und-pdfs-${new Date().toISOString().slice(0, 10)}.zip`)
}
export async function inspectBackup(file: File, progress?: (value: number) => void): Promise<BackupPreview> {
  const zip = await JSZip.loadAsync(new Uint8Array(await file.arrayBuffer()))
  const entry = zip.file('manifest.json')
  if (!entry) throw new Error('manifest.json fehlt.')
  const data: Manifest = JSON.parse(await entry.async('string'))
  if (data.format !== 'aktenwerk' || ![1, 2, 3, 4, 5, 6, 7].includes(data.version) || !Array.isArray(data.documents)) throw new Error('Ungültiges Aktenwerk-Backup.')
  if (new Set(data.documents.map(doc => doc.id)).size !== data.documents.length) throw new Error('Doppelte Dokument-ID im Backup.')
  const documents: ArchiveDocument[] = []
  const count = data.documents.reduce((n, d) => n + (Array.isArray(d.assets) ? d.assets.length : 0), 0)
  let processed = 0
  for (const item of data.documents) {
    if (!item.id || !item.code || !Array.isArray(item.assets)) throw new Error('Ein Dokument im Backup ist unvollständig.')
    const assets: Asset[] = []
    for (const [index, asset] of item.assets.entries()) {
      if (!asset.id || !asset.name) throw new Error('Eine Datei im Backup ist unvollständig.')
      const zipped = zip.file(`files/${item.id}/${asset.id}`)
      if (!zipped) throw new Error(`Datei ${asset.name} fehlt im Backup.`)
      const blob = new Blob([await zipped.async('blob')], { type: asset.type })
      if (asset.sha256 && await sha256(blob) !== asset.sha256) throw new Error(`Prüfsumme für ${asset.name} stimmt nicht.`)
      assets.push({ ...asset, blob, transcript: asset.transcript ?? (index === 0 ? item.transcript || '' : ''), ocrText: asset.ocrText ?? (index === 0 ? item.ocrText || '' : ''), notes: asset.notes || '', annotations: normalizeAnnotations(asset.annotations) })
      processed++
      progress?.(count ? Math.round(processed / count * 100) : 100)
    }
    documents.push({ ...item, personIds: item.personIds || [], dateStatus: item.dateStatus || (item.year || item.dateLabel ? 'known' : 'unknown'), assets })
  }
  progress?.(100)
  return { documents, people: data.people || [], relations: data.relations || [], researchTasks: data.researchTasks || [], projects: Array.isArray(data.projects) ? data.projects : [], idFormat: data.idFormat, documentTypes: data.documentTypes, exportedAt: data.exportedAt, size: file.size }
}
export async function applyBackup(preview: BackupPreview) {
  return restoreDocuments(preview.documents, preview.idFormat, preview.documentTypes, preview.people, preview.relations, preview.researchTasks, preview.projects)
}
