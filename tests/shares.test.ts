import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { closeDatabase, initialManifest, putSnapshot, schemaVersion, type ArchiveManifest } from '../server/db'
import { createShare, listShares, readSharedProject, resetShareThrottle, revokeShare } from '../server/shares'

const now = '2026-12-08T10:00:00.000Z'
const dataDirectory = await mkdtemp(path.join(tmpdir(), 'aktenwerk-share-'))
process.env.AKTENWERK_DATA_DIR = dataDirectory

const project = {
  id: 'project-1', number: 1, code: 'SCH-00001', name: 'Herkunft der Familie Müller', question: 'Woher stammt Anna?',
  notes: [
    { id: 'note-1', text: 'Tauf- und Heiratsregister prüfen', shared: true, createdAt: now, updatedAt: now },
    { id: 'note-2', text: 'Interner Hinweis', shared: false, createdAt: now, updatedAt: now },
  ],
  createdAt: now, updatedAt: now,
  candidates: [
    { id: 'candidate-1', number: 2, code: 'SCH-00002', title: 'Taufregister 1881', kind: 'Kirchenbuch', dateLabel: '1881', place: 'Musterstadt', repository: 'Pfarrarchiv', reference: 'KB 12', url: 'https://example.org/kb12', note: 'Noch nicht digitalisiert', status: 'linked', documentId: 'doc-1', createdAt: now, updatedAt: now },
  ],
}
const document = {
  id: 'doc-1', code: 'AF-00001', title: 'Taufregister 1881', kind: 'Urkunde', year: '1881', dateLabel: '', dateStatus: 'known', reference: 'KB 12', source: 'Pfarrarchiv', summary: 'Taufe der Anna',
  description: { repository: 'Pfarrarchiv', collection: 'Kirchenbücher', creator: 'Pfarrei', folio: 'Bl. 8r', sourceUrl: '', accessedAt: '', citation: 'Pfarrarchiv, KB 12, Bl. 8r.', critique: '', transcriptionPolicy: '' },
  assets: [{ id: 'asset-1', name: 'scan.pdf', type: 'application/pdf', size: 10, transcript: '', ocrText: '', notes: '' }],
}

test('share links apply password, settings, expiry and revocation to project data', async () => {
  try {
    await putSnapshot({ ...initialManifest(), documents: [document], projectSequence: 1, projects: [project] } as unknown as ArchiveManifest)
    assert.equal(await schemaVersion(), 3)

    const share = await createShare({
      projectId: 'project-1', label: 'Seminararbeit', password: 'geheim', expiresAt: null,
      settings: { showNotes: false, showCandidateNotes: false, showProvenance: false, showSources: true, allowDownloads: false },
    })
    assert.equal(share.passwordProtected, true)
    assert.equal(share.label, 'Seminararbeit')
    await assert.rejects(readSharedProject(share.id, 'falsch'), /passwort/i)

    const view = await readSharedProject(share.id, 'geheim')
    assert.equal(view.project.code, 'SCH-00001')
    assert.equal(view.project.question, 'Woher stammt Anna?')
    assert.equal(view.project.notes.length, 0)
    assert.equal(view.project.candidates[0].code, 'SCH-00002')
    assert.equal(view.project.candidates[0].repository, undefined)
    assert.equal(view.project.candidates[0].dateLabel, undefined)
    assert.equal(view.project.candidates[0].note, undefined)
    assert.equal(view.sources.length, 1)
    assert.equal(view.sources[0].citation, 'Pfarrarchiv, KB 12, Bl. 8r.')
    assert.equal(view.downloadKey, undefined)

    const open = await createShare({ projectId: 'project-1', settings: { allowDownloads: true } })
    const withFiles = await readSharedProject(open.id, '')
    assert.ok(withFiles.downloadKey)
    assert.deepEqual(withFiles.project.notes.map(note => note.text), ['Tauf- und Heiratsregister prüfen'])
    assert.equal(withFiles.project.candidates[0].dateLabel, '1881')
    assert.equal(withFiles.project.candidates[0].place, 'Musterstadt')
    assert.equal(withFiles.sources[0].assets?.[0].name, 'scan.pdf')

    const expired = await createShare({ projectId: 'project-1', expiresAt: '2020-01-01T00:00:00.000Z' })
    await assert.rejects(readSharedProject(expired.id, ''), /abgelaufen/)

    assert.equal((await listShares('project-1')).length, 3)
    await revokeShare(share.id)
    await assert.rejects(readSharedProject(share.id, 'geheim'), /nicht mehr gültig/)
    assert.equal((await listShares('project-1')).find(item => item.id === share.id)?.revokedAt !== null, true)

    resetShareThrottle()
    const limited = await createShare({ projectId: 'project-1', password: 'geheim' })
    for (let attempt = 0; attempt < 6; attempt++) await assert.rejects(readSharedProject(limited.id, 'falsch'), /passwort/i)
    await assert.rejects(readSharedProject(limited.id, 'geheim'), /zu viele/i)
    resetShareThrottle()
    assert.equal((await readSharedProject(limited.id, 'geheim')).project.code, 'SCH-00001')
  } finally {
    await closeDatabase()
    await rm(dataDirectory, { recursive: true, force: true })
    delete process.env.AKTENWERK_DATA_DIR
  }
})
