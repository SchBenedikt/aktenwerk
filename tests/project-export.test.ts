import { test } from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import type { ArchiveDocument } from '../src/storage'
import type { Project } from '../src/projects'
import { buildProjectDocx, projectLatex, projectMarkdown } from '../src/projectExport'

const now = '2026-12-08T10:00:00.000Z'
const document: ArchiveDocument = {
  id: 'doc-1', number: 1, code: 'AF-00001', title: 'Taufregister 1881', kind: 'Urkunde', year: '1881', dateLabel: '', dateStatus: 'known', place: 'Musterstadt',
  people: [], personIds: [], tags: [], source: 'Pfarrarchiv', reference: 'KB 12', summary: 'Taufe der Anna', notes: '', transcript: '', ocrText: '', stage: 'captured',
  description: { repository: 'Pfarrarchiv', collection: 'Kirchenbücher', creator: 'Pfarrei', folio: 'Bl. 8r', sourceUrl: '', accessedAt: '', citation: 'Pfarrarchiv, KB 12, Bl. 8r.', critique: '', transcriptionPolicy: '' },
  assets: [], createdAt: now, updatedAt: now,
}
const project: Project = {
  id: 'project-1', number: 1, code: 'SCH-00001', name: 'Müller & Söhne', question: 'Woher stammt Anna Müller?',
  notes: [{ id: 'n1', text: 'Tauf- und Heiratsregister prüfen', shared: true, createdAt: now, updatedAt: now }],
  createdAt: now, updatedAt: now,
  candidates: [
    { id: 'c1', number: 2, code: 'SCH-00002', title: 'Taufregister 1881', kind: 'Kirchenbuch', repository: 'Pfarrarchiv', reference: 'KB 12', url: '', note: 'Noch nicht digitalisiert', status: 'linked', documentId: 'doc-1', createdAt: now, updatedAt: now },
    { id: 'c2', number: 3, code: 'SCH-00003', title: 'Heiratsregister 1902', kind: 'Standesamt', repository: '', reference: '', url: 'https://example.org/x', note: '', status: 'idea', documentId: '', createdAt: now, updatedAt: now },
  ],
}

test('markdown export names the project ID, every candidate ID and the linked citation', () => {
  const markdown = projectMarkdown(project, [document])
  assert.match(markdown, /Projekt-ID: SCH-00001/)
  assert.match(markdown, /### SCH-00002 · Taufregister 1881/)
  assert.match(markdown, /### SCH-00003 · Heiratsregister 1902/)
  assert.match(markdown, /AF-00001 · Taufregister 1881/)
  assert.match(markdown, /Pfarrarchiv, KB 12, Bl\. 8r\./)
  assert.match(markdown, /Noch nicht digitalisiert/)
  assert.match(markdown, /Tauf- und Heiratsregister prüfen/)
  assert.match(markdown, /Notizzettel 1 · geteilt/)
})

test('latex export escapes seminar metadata and keeps stable identifiers', () => {
  const latex = projectLatex(project, [document])
  assert.match(latex, /\\documentclass/)
  assert.ok(latex.includes('Müller \\& Söhne'))
  assert.ok(!latex.includes('Müller & Söhne'))
  assert.match(latex, /SCH-00002/)
  assert.match(latex, /AF-00001/)
  assert.ok(latex.includes('https://example.org/x'))
})

test('word export produces a readable docx with project and candidate IDs', async () => {
  const blob = await buildProjectDocx(project, [document])
  assert.match(blob.type, /wordprocessingml/)
  const zip = await JSZip.loadAsync(await blob.arrayBuffer())
  assert.ok(zip.file('[Content_Types].xml'))
  const xml = await zip.file('word/document.xml')!.async('string')
  assert.match(xml, /SCH-00002/)
  assert.match(xml, /Taufregister 1881/)
  assert.match(xml, /Müller &amp; Söhne/)
  assert.match(xml, /Woher stammt Anna Müller\?/)
})
