import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { closeDatabase, initialManifest, putSnapshot, readSnapshot } from '../server/db'

const dataDirectory = await mkdtemp(path.join(tmpdir(), 'aktenwerk-unique-'))
process.env.AKTENWERK_DATA_DIR = dataDirectory
const now = '2026-12-08T10:00:00.000Z'

test('the server repairs duplicate signatures across documents, projects and candidates', async () => {
  try {
    await putSnapshot({
      ...initialManifest(),
      documents: [
        { id: 'doc-1', code: 'SCH-00001', assets: [] },
        { id: 'doc-2', code: 'SCH-00001', assets: [] },
      ],
      projects: [
        {
          id: 'project-1', code: 'SCH-00001', name: 'Erstes Projekt', question: '', notes: [], createdAt: now, updatedAt: now,
          candidates: [{ id: 'candidate-1', code: 'SCH-00002', title: 'Quelle A', createdAt: now, updatedAt: now }],
        },
        {
          id: 'project-2', code: 'SCH-00002', name: 'Zweites Projekt', question: '', notes: [], createdAt: now, updatedAt: now,
          candidates: [{ id: 'candidate-2', code: 'SCH-00002', title: 'Quelle B', createdAt: now, updatedAt: now }],
        },
      ],
    })

    const { manifest } = await readSnapshot()
    const codes = [
      ...manifest.documents.map(doc => String(doc.code)),
      ...manifest.projects.flatMap(project => [String(project.code), ...((project.candidates as Array<Record<string, unknown>>) || []).map(candidate => String(candidate.code))]),
    ]
    assert.equal(codes.length, 6)
    assert.equal(new Set(codes).size, codes.length)
    const numbers = [...manifest.documents.map(doc => Number(doc.number)), ...manifest.projects.flatMap(project => [Number(project.number), ...((project.candidates as Array<Record<string, unknown>>) || []).map(candidate => Number(candidate.number))])]
    assert.equal(new Set(numbers).size, numbers.length)
    assert.ok(manifest.idFormat.nextNumber > Math.max(...numbers))
  } finally {
    await closeDatabase()
    await rm(dataDirectory, { recursive: true, force: true })
    delete process.env.AKTENWERK_DATA_DIR
  }
})
