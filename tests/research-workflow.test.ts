import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { DEFAULT_FORMAT, type ArchiveDocument } from '../src/storage'
import { normalizeResearchTask, type ResearchTask } from '../src/research'
import { sourceCitation, sourceGaps, researchReadiness, researchReport } from '../src/sources'
import { buildBackup, buildOriginalsZip, inspectBackup } from '../src/backup'
import { remoteEnsurePdfCopy } from '../src/remote'

const now = '2026-10-03T12:00:00.000Z'
const source: ArchiveDocument = {
  id: 'doc-1', number: 1, code: 'AF-00001', title: 'Taufregister', kind: 'Urkunde', year: '1881', dateLabel: '', dateStatus: 'known', place: 'Musterstadt',
  people: [], personIds: [], tags: [], source: '', reference: 'KB 12', summary: '', notes: '', transcript: '', ocrText: '', stage: 'transcribed',
  description: { repository: 'Pfarrarchiv', collection: 'Kirchenbücher', creator: 'Pfarrei', folio: 'Bl. 8r, Nr. 24', sourceUrl: '', accessedAt: '', citation: '', critique: 'Zeitnaher Eintrag', transcriptionPolicy: 'Schreibweise beibehalten' },
  assets: [{ id: 'page-1', name: 'scan.pdf', type: 'application/pdf', size: 5, blob: new Blob(['%PDF-']), transcript: 'Anna', ocrText: '', notes: '', reviewedAt: now }], createdAt: now, updatedAt: now,
}
const task: ResearchTask = {
  id: 'task-1', title: 'Geburt von Anna klären', question: 'Ist der Taufeintrag dieser Anna zuzuordnen?', status: 'working', priority: 'high', personIds: [], documentIds: ['doc-1'],
  hypothesis: 'Der Eintrag betrifft Anna.', method: 'Taufregister und Heirat vergleichen', finding: 'Die Identität bleibt vorläufig [1].', nextStep: 'Heiratseintrag prüfen', conflicts: 'Abweichendes Alter', confidence: 'tentative',
  sourceAssessments: [{ documentId: 'doc-1', citation: 'Pfarrarchiv, KB 12, Bl. 8r, Nr. 24.', sourceForm: 'original', information: 'firsthand', evidence: 'indirect', limits: 'Namensgleichheit reicht nicht aus.' }],
  journal: [{ id: 'log-1', date: '2026-10-03', action: 'Register 1879–1880 durchsucht', result: 'Kein passender Eintrag' }], createdAt: now, updatedAt: now,
}

test('legacy research records gain optional workflow fields without changing their findings', () => {
  const old = { ...task, hypothesis: undefined, journal: undefined, sourceAssessments: undefined, confidence: undefined }
  const normalized = normalizeResearchTask(old)
  assert.equal(normalized.finding, task.finding)
  assert.equal(normalized.confidence, 'open')
  assert.deepEqual(normalized.journal, [])
  assert.equal(researchReadiness(normalized).find(item => item.label === 'Fundstellen dokumentiert')?.complete, false)
})

test('citations retain repository and exact folio while work queues respect individual page reviews', () => {
  assert.match(sourceCitation(source), /Pfarrarchiv, Kirchenbücher, Signatur KB 12, Bl\. 8r, Nr\. 24/)
  assert.deepEqual(sourceGaps(source), [])
  assert.ok(sourceGaps({ ...source, assets: source.assets.map(asset => ({ ...asset, reviewedAt: undefined })) }).includes('Abschrift prüfen'))
  assert.equal(sourceCitation({ ...source, description: { ...source.description!, citation: 'Eigene vollständige Fundstelle.' } }), 'Eigene vollständige Fundstelle.')
})

test('research report retains numbered citations, contradictory evidence and unsuccessful searches', () => {
  const report = researchReport(task, [source])
  assert.match(report, /\[1\].*Taufregister/)
  assert.match(report, /Abweichendes Alter/)
  assert.match(report, /Kein passender Eintrag/)
  assert.match(report, /Vorläufig/)
})

test('backup roundtrip retains source descriptions, page reviews, hypotheses and journal', async () => {
  const zipBlob = await buildBackup([source], DEFAULT_FORMAT, undefined, ['Urkunde'], [], [], [task])
  const restored = await inspectBackup(new File([zipBlob], 'research.zip'))
  assert.deepEqual(restored.documents[0].description, source.description)
  assert.equal(restored.documents[0].assets[0].reviewedAt, now)
  assert.deepEqual(restored.researchTasks[0].journal, task.journal)
  assert.deepEqual(restored.researchTasks[0].sourceAssessments, task.sourceAssessments)
  const zip = await JSZip.loadAsync(await zipBlob.arrayBuffer())
  assert.match(await zip.file('research/task-1.md')!.async('string'), /Kein passender Eintrag/)
})

test('original export keeps two identically named files and includes the PDF usage copy', async () => {
  const doc = { ...source, assets: [...source.assets, { ...source.assets[0], id: 'page-2', blob: new Blob(['second']) }], pdfCopy: { name: 'usage.pdf', size: 5, createdAt: now, blob: new Blob(['%PDF-']) } }
  const blob = await buildOriginalsZip([doc])
  const zip = await JSZip.loadAsync(await blob.arrayBuffer())
  const originals = Object.keys(zip.files).filter(name => name.startsWith('Originale/') && !zip.files[name].dir)
  assert.equal(originals.length, 2)
  assert.equal(await zip.file(originals[1])!.async('string'), 'second')
  assert.ok(Object.keys(zip.files).some(name => name.startsWith('PDF-Nutzungskopien/') && name.endsWith('.pdf')))
})

test('generated PDF is returned as a downloadable blob and preserves newer source metadata', async () => {
  const jpeg = await readFile(new URL('./fixtures/preview.jpg', import.meta.url))
  const doc = { ...source, assets: [{ ...source.assets[0], name: 'scan.jpg', type: 'image/jpeg', size: jpeg.length, blob: new Blob([jpeg], { type: 'image/jpeg' }) }] }
  const realFetch = globalThis.fetch
  let saved: any
  globalThis.fetch = (async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/archive/pdf?')) return new Response(JSON.stringify({ saved: true }), { headers: { 'Content-Type': 'application/json' } })
    assert.equal(url, '/api/archive/snapshot')
    if (options?.method === 'PUT') { saved = JSON.parse(String(options.body)); return new Response('{}', { headers: { 'Content-Type': 'application/json' } }) }
    return new Response(JSON.stringify({ manifest: { documents: [{ ...doc, title: 'Neu bearbeiteter Titel' }], people: [], relations: [], researchTasks: [] }, etag: 'latest' }), { headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    const prepared = await remoteEnsurePdfCopy(doc)
    assert.ok(prepared.pdfCopy?.blob && prepared.pdfCopy.blob.size > 0)
    assert.equal(saved.documents[0].title, 'Neu bearbeiteter Titel')
  } finally { globalThis.fetch = realFetch }
})

test('original export retains files when PDF conversion fails and reports the reason', async () => {
  const invalidImage = { ...source, pdfCopy: undefined, assets: [{ ...source.assets[0], name: 'scan.jpg', type: 'image/jpeg', blob: new Blob(['original image bytes']) }] }
  const blob = await buildOriginalsZip([invalidImage])
  const zip = await JSZip.loadAsync(await blob.arrayBuffer())
  const original = Object.keys(zip.files).find(name => name.startsWith('Originale/') && !zip.files[name].dir)!
  assert.equal(await zip.file(original)!.async('string'), 'original image bytes')
  assert.match(await zip.file('README.txt')!.async('string'), /Nicht erzeugbare PDF-Nutzungskopien.*\(Originale sind enthalten\)/)
})

test('original export resolves collisions with already suffixed names without overwriting bytes', async () => {
  const doc = { ...source, pdfCopy: { name: 'usage.pdf', size: 5, createdAt: now, blob: new Blob(['%PDF-']) }, assets: [source.assets[0], { ...source.assets[0], id: 'page-2', blob: new Blob(['second']) }, { ...source.assets[0], id: 'page-3', name: 'scan_2.pdf', blob: new Blob(['third']) }] }
  const zip = await JSZip.loadAsync(await (await buildOriginalsZip([doc])).arrayBuffer())
  const names = Object.keys(zip.files).filter(name => name.startsWith('Originale/') && !zip.files[name].dir)
  assert.equal(names.length, 3)
  assert.deepEqual(await Promise.all(names.map(name => zip.file(name)!.async('string'))), ['%PDF-', 'second', 'third'])
})
