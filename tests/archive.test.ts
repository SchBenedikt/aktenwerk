import { test } from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { buildBackup, documentText, inspectBackup } from '../src/backup'
import { DEFAULT_FORMAT, documentDate, documentDateSort, formatExactDate, normalizeAnnotations, type ArchiveDocument } from '../src/storage'
import { shortCitation, sourceCitation } from '../src/sources'
import { connectedGroups, validateRelation, yearOf, type Person, type Relation } from '../src/people'
import type { ResearchTask } from '../src/research'

const now = new Date().toISOString()
const person = (id: string, number: number, name: string, year = ''): Person => ({
  id, number, code: `P-${String(number).padStart(5, '0')}`, name, portraitAssetId: '', aliases: [],
  birth: { value: year, precision: year ? 'approx' : 'unknown' }, death: { value: '', precision: 'unknown' },
  birthPlace: '', deathPlace: '', occupation: '', residence: '', biography: '', notes: '', tags: [], fields: [], createdAt: now, updatedAt: now,
})
const anna1 = person('anna-1', 1, 'Anna Müller', '1880')
const anna2 = person('anna-2', 2, 'Anna Müller', '1902')
const karl = person('karl', 3, 'Karl Müller')
const relation: Relation = { id: 'relation-1', fromId: anna1.id, toId: karl.id, type: 'parent', note: 'belegt', documentIds: ['document-1'], createdAt: now }
const question: ResearchTask = { id: 'research-1', title: 'Anna Müller identifizieren', question: 'Sind beide Namen dieselbe Person?', status: 'working', priority: 'high', personIds: [anna1.id, anna2.id], documentIds: ['document-1'], nextStep: 'Brief vergleichen', finding: 'Noch nicht belegt', createdAt: now, updatedAt: now }
const document: ArchiveDocument = {
  id: 'document-1', number: 1, code: 'AF-00001', title: 'Familienbrief', kind: 'Brief', dateLabel: '', year: '', dateStatus: 'unknown', place: '',
  people: ['Anna Müller'], personIds: [anna1.id], tags: [], source: '', reference: '', summary: '', notes: 'Quellenhinweis', transcript: '', ocrText: '', stage: 'transcribed',
  assets: [{ id: 'asset-1', name: 'seite.png', type: 'image/png', size: 8, blob: new Blob(['scan one'], { type: 'image/png' }), transcript: 'Geprüfte Abschrift', ocrText: 'HTR-Entwurf', notes: 'Unsichere Lesung' }],
  createdAt: now, updatedAt: now,
}

test('backup contains profiles, relationships, transcripts, original and settings', async () => {
  const blob = await buildBackup([document], DEFAULT_FORMAT, undefined, ['Brief', 'Siegel'], [anna1, anna2, karl], [relation], [question])
  const zip = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()))
  assert.ok(zip.file('files/document-1/asset-1'))
  assert.match(await zip.file('transcripts/AF-00001.txt')!.async('string'), /Geprüfte Abschrift/)
  assert.match(await zip.file('profiles/P-00001.txt')!.async('string'), /Anna Müller/)
  assert.match(await zip.file('people.csv')!.async('string'), /Anna Müller/)
  assert.match(await zip.file('relations.csv')!.async('string'), /relation-1/)
  assert.match(await zip.file('research.csv')!.async('string'), /Anna Müller identifizieren/)
  const restored = await inspectBackup(new File([blob], 'backup.zip'))
  assert.equal(restored.documents[0].dateStatus, 'unknown')
  assert.equal(restored.documents[0].assets[0].ocrText, 'HTR-Entwurf')
  assert.equal(restored.documents[0].personIds[0], anna1.id)
  assert.deepEqual(restored.people.map(item => item.id), [anna1.id, anna2.id, karl.id])
  assert.equal(restored.relations[0].fromId, anna1.id)
  assert.deepEqual(restored.researchTasks[0].personIds, [anna1.id, anna2.id])
  assert.deepEqual(restored.documentTypes, ['Brief', 'Siegel'])
})

test('exaktes Datum wird angezeigt, zitiert und sortiert', () => {
  const dated: ArchiveDocument = { ...document, dateISO: '1881-03-12', dateLabel: '', year: '1881', dateStatus: 'known' }
  assert.equal(formatExactDate('1881-03-12'), '12.03.1881')
  assert.equal(formatExactDate('1881-03'), '')
  assert.equal(documentDate(dated), '12.03.1881')
  assert.equal(documentDate({ ...dated, dateISO: '' }), '1881')
  assert.equal(documentDateSort(dated), '1881-03-12')
  assert.match(documentText(dated), /Datum: 12\.03\.1881/)
})

test('Bildbereiche werden normalisiert, exportiert und mit Signatur zitiert', () => {
  assert.deepEqual(normalizeAnnotations(undefined), [])
  const marks = normalizeAnnotations([
    { id: 'a1', x: -.2, y: .25, width: .5, height: 1.4, note: 'Name am Rand', createdAt: '2026-01-01' },
    { id: 'a2', x: .1, y: .1, width: 0, height: .2, note: '' },
  ])
  assert.equal(marks.length, 1)
  assert.deepEqual(marks[0], { id: 'a1', x: 0, y: .25, width: .5, height: 1, note: 'Name am Rand', createdAt: '2026-01-01' })
  const annotated: ArchiveDocument = { ...document, code: 'SCH-00007', dateISO: '1881-03-12', year: '1881', dateStatus: 'known', assets: [{ ...document.assets[0], annotations: marks }] }
  assert.match(documentText(annotated), /Bereichsnotizen:\nBereich 1: Name am Rand/)
  assert.equal(shortCitation(annotated), 'SCH-00007')
  assert.match(sourceCitation(annotated), /12\.03\.1881/)
  assert.match(sourceCitation(annotated), /SCH-00007/)
})

test('backup rejects a changed original', async () => {
  const blob = await buildBackup([document], DEFAULT_FORMAT)
  const zip = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()))
  zip.file('files/document-1/asset-1', 'changed')
  const corrupted = await zip.generateAsync({ type: 'uint8array' })
  await assert.rejects(() => inspectBackup(new File([corrupted as BlobPart], 'corrupt.zip')), /Prüfsumme/)
})

test('same-name people stay distinct and unlinked people remain on timeline', () => {
  const groups = connectedGroups([anna1, anna2, karl], [relation])
  assert.deepEqual(groups.connected[0].map(item => item.id), [anna1.id, karl.id])
  assert.deepEqual(groups.unconnected.map(item => item.id), [anna2.id])
  assert.equal(yearOf(anna2.birth), 1902)
  assert.equal(yearOf(karl.birth), null)
  assert.throws(() => validateRelation([anna1, anna2, karl], [relation], { ...relation, id: 'relation-2', fromId: karl.id, toId: anna1.id }), /Kreis/)
})
