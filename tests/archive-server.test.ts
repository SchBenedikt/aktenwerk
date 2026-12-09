import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer as httpServer } from 'node:http'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createServer as viteServer } from 'vite'
import JSZip from 'jszip'
import { archivePlugin } from '../server/api'
import { closeDatabase } from '../server/db'

const now = '2026-10-01T00:00:00.000Z'
const document = {
  id: 'doc-1', number: 1, code: 'AF-00001', title: 'Testbrief', kind: 'Brief', dateLabel: '', year: '', dateStatus: 'unknown',
  place: '', people: [], personIds: [], tags: [], source: '', reference: '', summary: '', notes: 'Quellenhinweis', transcript: '', ocrText: '', stage: 'captured',
  createdAt: now, updatedAt: now,
  assets: [{ id: 'asset-1', name: 'seite.png', type: 'image/png', size: 10, transcript: 'Geprüfte Abschrift', ocrText: 'HTR-Entwurf', notes: 'Unsichere Lesung' }],
  pdfCopy: { name: 'AF-00001.pdf', size: 4, createdAt: now },
}
const person = {
  id: 'person-1', number: 1, code: 'P-00001', name: 'Anna Müller', portraitAssetId: '', aliases: [],
  birth: { value: '1880', precision: 'approx' }, death: { value: '', precision: 'unknown' },
  birthPlace: '', deathPlace: '', occupation: '', residence: '', biography: '', notes: '', tags: [], fields: [], createdAt: now, updatedAt: now,
}
const relation = { id: 'relation-1', fromId: 'person-1', toId: 'person-1', type: 'parent', note: '', documentIds: ['doc-1'], createdAt: now }
const task = { id: 'task-1', title: 'Wer war Anna?', question: '', status: 'open', priority: 'normal', personIds: ['person-1'], documentIds: ['doc-1'], nextStep: '', finding: '', sourceAssessments: [], createdAt: now, updatedAt: now }
const project = {
  id: 'project-1', number: 1, code: 'SCH-00001', name: 'Herkunft der Familie', question: 'Woher stammt Anna?', note: '', createdAt: now, updatedAt: now,
  candidates: [{ id: 'candidate-1', number: 2, code: 'SCH-00002', title: 'Taufregister 1881', kind: 'Kirchenbuch', repository: 'Pfarrarchiv', reference: 'KB 12', url: '', note: 'Noch nicht erfasst', status: 'idea', documentId: '', createdAt: now, updatedAt: now }],
}

function splitArchive() {
  const records = {
    documents: { [document.id]: document },
    people: { [person.id]: person },
    relations: { [relation.id]: relation },
    researchTasks: { [task.id]: task },
  }
  const files = new Map<string, Buffer>()
  const refs: Record<string, Record<string, string>> = { documents: {}, people: {}, relations: {}, researchTasks: {} }
  for (const [kind, items] of Object.entries(records)) {
    for (const [id, item] of Object.entries(items)) {
      const bytes = Buffer.from(JSON.stringify(item))
      const hash = createHash('sha256').update(bytes).digest('hex')
      refs[kind][id] = hash
      files.set(`/dav/Aktenwerk/records/${kind}/${id}/${hash}.json`, bytes)
    }
  }
  files.set('/dav/Aktenwerk/archive.json', Buffer.from(JSON.stringify({
    format: 'aktenwerk-webdav', version: 3, storage: 'split-v1',
    idFormat: { prefix: 'AF', separator: '-', padding: 5, nextNumber: 2 },
    documentTypes: ['Brief', 'Notiz'], sequence: 1, personSequence: 1, records: refs,
  })))
  files.set('/dav/Aktenwerk/files/doc-1/asset-1--seite.png', Buffer.from('test-image'))
  files.set('/dav/Aktenwerk/derived/doc-1/document.pdf', Buffer.from('%PDF'))
  return files
}

test('lokale Datenbank speichert Archiv, Dateien, Backups und importiert WebDAV einmalig', async () => {
  const dataDirectory = await mkdtemp(path.join(tmpdir(), 'aktenwerk-db-test-'))
  const previousDataDirectory = process.env.AKTENWERK_DATA_DIR
  process.env.AKTENWERK_DATA_DIR = dataDirectory
  const davFiles = splitArchive()
  const dav = httpServer((req, res) => {
    if (req.headers.authorization !== `Basic ${Buffer.from('tester:secret').toString('base64')}`) { res.writeHead(401); res.end(); return }
    const pathname = new URL(req.url || '/', 'http://localhost').pathname
    const data = req.method === 'GET' ? davFiles.get(pathname) : undefined
    if (!data) { res.writeHead(404); res.end(); return }
    res.writeHead(200, { 'Content-Type': pathname.endsWith('.json') ? 'application/json' : 'application/octet-stream' })
    res.end(data)
  })
  dav.listen(0, '127.0.0.1'); await once(dav, 'listening')
  const davPort = (dav.address() as { port: number }).port
  const vite = await viteServer({ configFile: false, plugins: [archivePlugin()], optimizeDeps: { noDiscovery: true }, server: { host: '127.0.0.1', port: 0 } })
  await vite.listen()
  const appPort = vite.httpServer!.address() as { port: number }
  const base = `http://127.0.0.1:${appPort.port}`
  try {
    const status = await (await fetch(`${base}/api/archive/status`)).json() as { mode: string; connected: boolean; database: { schemaVersion: number } }
    assert.equal(status.connected, true)
    assert.equal(status.mode, 'local')
    assert.equal(status.database.schemaVersion, 3)

    const snapshot = await (await fetch(`${base}/api/archive/snapshot`)).json() as { manifest: { format: string; documents: unknown[] }; etag: string }
    assert.equal(snapshot.manifest.format, 'aktenwerk-webdav')
    const assetPath = `${base}/api/archive/file?doc=doc-1&asset=asset-1&name=seite.png`
    assert.equal((await fetch(assetPath, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: 'test-image' })).status, 200)
    assert.equal(await (await fetch(assetPath)).text(), 'test-image')
    assert.equal((await fetch(`${base}/api/archive/pdf?doc=doc-1`, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: '%PDF-test' })).status, 200)

    const changed = { ...snapshot.manifest, sequence: 1, documents: [document], projectSequence: 1, projects: [project] }
    assert.equal((await fetch(`${base}/api/archive/snapshot`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': snapshot.etag }, body: JSON.stringify(changed) })).status, 200)
    const stale = await fetch(`${base}/api/archive/snapshot`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': snapshot.etag }, body: JSON.stringify(changed) })
    assert.equal(stale.status, 400)
    assert.match((await stale.json() as { error: string }).error, /anderen Tab/)
    const afterSave = await (await fetch(`${base}/api/archive/status`)).json() as { database: { projects: number } }
    assert.equal(afterSave.database.projects, 1)
    const storedProject = await (await fetch(`${base}/api/archive/snapshot`)).json() as { manifest: { projects: Array<{ candidates: Array<{ title: string }> }> } }
    assert.equal(storedProject.manifest.projects[0].candidates[0].title, 'Taufregister 1881')
    const createdShare = await (await fetch(`${base}/api/archive/shares`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: 'project-1', label: 'Seminar', password: 'geheim', settings: { showSources: true } }) })).json() as { share: { id: string; passwordProtected: boolean } }
    assert.equal(createdShare.share.passwordProtected, true)
    const shares = await (await fetch(`${base}/api/archive/shares?project=project-1`)).json() as { shares: Array<{ id: string; label: string }> }
    assert.equal(shares.shares[0].label, 'Seminar')
    assert.equal((await fetch(`${base}/api/archive/shares?id=${createdShare.share.id}`, { method: 'DELETE' })).status, 200)
    const remainingShares = await (await fetch(`${base}/api/archive/shares?project=project-1`)).json() as { shares: unknown[] }
    assert.equal(remainingShares.shares.length, 0)

    const zip = new JSZip()
    zip.file('manifest.json', JSON.stringify({ format: 'aktenwerk', version: 3 }))
    const backup = await zip.generateAsync({ type: 'nodebuffer' })
    const savedBackup = await (await fetch(`${base}/api/archive/backup`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: backup })).json() as { path: string }
    assert.match(savedBackup.path, /^backups\/aktenwerk-vollbackup-.*\.zip$/)

    const refused = await fetch(`${base}/api/archive/import/webdav`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: `http://127.0.0.1:${davPort}/dav/`, folder: 'Aktenwerk', username: 'tester', password: 'secret' }) })
    assert.equal(refused.status, 400)
    assert.match((await refused.json() as { error: string }).error, /bereits/)

    const imported = await fetch(`${base}/api/archive/import/webdav`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: `http://127.0.0.1:${davPort}/dav/`, folder: 'Aktenwerk', username: 'tester', password: 'secret', replace: true }) })
    const importedBody = await imported.text()
    assert.equal(imported.status, 200, importedBody)
    const result = JSON.parse(importedBody) as { documents: number; assets: number; people: number; replaced: boolean; pdfCopies: number }
    assert.equal(result.documents, 1)
    assert.equal(result.assets, 1)
    assert.equal(result.people, 1)
    assert.equal(result.pdfCopies, 1)
    assert.equal(result.replaced, true)

    const local = await (await fetch(`${base}/api/archive/snapshot`)).json() as { manifest: { documents: Array<{ id: string; assets: Array<{ transcript: string }> }>; people: Array<{ id: string }> } }
    assert.equal(local.manifest.documents[0].id, 'doc-1')
    assert.equal(local.manifest.documents[0].assets[0].transcript, 'Geprüfte Abschrift')
    assert.equal(local.manifest.people[0].id, 'person-1')
    assert.equal(await (await fetch(assetPath)).text(), 'test-image')
    assert.equal(await (await fetch(`${base}/api/archive/pdf?doc=doc-1`)).text(), '%PDF')

    const database = new DatabaseSync(path.join(dataDirectory, 'archive.sqlite'))
    assert.equal((database.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get() as { count: number }).count, 3)
    assert.equal((database.prepare('SELECT COUNT(*) AS count FROM import_runs').get() as { count: number }).count, 1)
    database.close()
    const backupsOnDisk = (await readdir(dataDirectory)).filter(name => name.startsWith('archive.sqlite.pre-webdav-import-'))
    assert.equal(backupsOnDisk.length, 1)
  } finally {
    await vite.close(); dav.close(); await once(dav, 'close')
    await closeDatabase()
    await rm(dataDirectory, { recursive: true, force: true })
    if (previousDataDirectory === undefined) delete process.env.AKTENWERK_DATA_DIR
    else process.env.AKTENWERK_DATA_DIR = previousDataDirectory
  }
})
