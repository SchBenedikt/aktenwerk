import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { closeDatabase, database, initialManifest, putSnapshot, readSnapshot } from '../server/db'

const dataDirectory = await mkdtemp(path.join(tmpdir(), 'aktenwerk-signature-'))
process.env.AKTENWERK_DATA_DIR = dataDirectory
const now = '2026-12-08T10:00:00.000Z'

test('legacy project and candidate codes move to the shared signature format on startup', async () => {
  try {
    await putSnapshot({
      ...initialManifest(),
      idFormat: { prefix: 'SCH', separator: '-', padding: 5, nextNumber: 2 },
      sequence: 1,
      documents: [{ id: 'doc-1', code: 'SCH-00001', assets: [] }],
      projects: [{
        id: 'project-1', code: 'PJ-0001', name: 'Altprojekt', question: 'Woher?', note: '', createdAt: now, updatedAt: now,
        candidates: [{ id: 'candidate-1', code: 'Q1', title: 'Taufregister', createdAt: now, updatedAt: now }],
      }],
    })
    await closeDatabase()
    await database()

    const { manifest } = await readSnapshot()
    assert.equal(manifest.projects[0].code, 'SCH-00002')
    assert.equal(manifest.projects[0].candidates[0].code, 'SCH-00003')
    assert.equal(manifest.idFormat.nextNumber, 4)
    assert.equal(manifest.sequence, 3)
    assert.equal(manifest.researchTasks.length, 1)
    assert.equal(manifest.researchTasks[0].projectId, 'project-1')
    assert.equal(manifest.researchTasks[0].question, 'Woher?')
    assert.equal(manifest.researchTasks[0].title, 'Altprojekt')

    await closeDatabase()
    await database()
    const again = await readSnapshot()
    assert.equal(again.manifest.projects[0].code, 'SCH-00002')
    assert.equal(again.manifest.idFormat.nextNumber, 4)
  } finally {
    await closeDatabase()
    await rm(dataDirectory, { recursive: true, force: true })
    delete process.env.AKTENWERK_DATA_DIR
  }
})
