import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer as httpServer } from 'node:http'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createServer as viteServer } from 'vite'
import JSZip from 'jszip'
import { webdavPlugin } from '../server/webdav'

test('WebDAV creates archive, stores files, protects conflicting edits, and disconnects', async () => {
  const localDirectory = await mkdtemp(path.join(tmpdir(), 'aktenwerk-local-test-'))
  const previousDataDirectory = process.env.AKTENWERK_DATA_DIR
  process.env.AKTENWERK_DATA_DIR = localDirectory
  const files = new Map<string, Buffer>()
  const dirs = new Set(['/dav/'])
  const dav = httpServer(async (req, res) => {
    const path = new URL(req.url || '/', 'http://localhost').pathname
    const auth = req.headers.authorization
    if (auth !== `Basic ${Buffer.from('tester:secret').toString('base64')}`) { res.writeHead(401); res.end(); return }
    if (req.method === 'PROPFIND') { res.writeHead(dirs.has(path) || files.has(path) ? 207 : 404); res.end(); return }
    if (req.method === 'MKCOL') { dirs.add(path); res.writeHead(201); res.end(); return }
    if (req.method === 'PUT') {
      const previous = files.get(path)
      if (req.headers['if-none-match'] === '*' && previous) { res.writeHead(412); res.end(); return }
      if (req.headers['if-match'] && req.headers['if-match'] !== `"${createHash('sha1').update(previous || Buffer.alloc(0)).digest('hex')}"`) { res.writeHead(412); res.end(); return }
      const parts: Buffer[] = []
      for await (const part of req) parts.push(Buffer.from(part))
      files.set(path, Buffer.concat(parts)); res.writeHead(201); res.end(); return
    }
    if (req.method === 'GET') {
      const data = files.get(path)
      if (!data) { res.writeHead(404); res.end(); return }
      const etag = `"${createHash('sha1').update(data).digest('hex')}${path.endsWith('.json') ? '-gzip' : ''}"`
      res.writeHead(200, { ETag: etag, 'Content-Type': path.endsWith('.json') ? 'application/json' : 'image/png' }); res.end(data); return
    }
    if (req.method === 'DELETE') { files.delete(path); res.writeHead(204); res.end(); return }
    res.writeHead(405); res.end()
  })
  dav.listen(0, '127.0.0.1'); await once(dav, 'listening')
  const davPort = (dav.address() as { port: number }).port
  const vite = await viteServer({ configFile: false, plugins: [webdavPlugin()], optimizeDeps: { noDiscovery: true }, server: { host: '127.0.0.1', port: 0 } })
  await vite.listen()
  const appPort = vite.httpServer!.address() as { port: number }
  const base = `http://127.0.0.1:${appPort.port}`
  const originalFetch = globalThis.fetch
  try {
    const connect = await fetch(`${base}/api/webdav/connect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: `http://127.0.0.1:${davPort}/dav/`, folder: 'Aktenwerk', username: 'tester', password: 'secret' }) })
    assert.equal(connect.status, 200, await connect.text())
    const settingsDb = new DatabaseSync(path.join(localDirectory, 'archive.sqlite'))
    const savedConnection = settingsDb.prepare("SELECT value FROM metadata WHERE key = 'webdav_connection'").get() as { value: string }
    assert.deepEqual(JSON.parse(savedConnection.value), { url: `http://127.0.0.1:${davPort}/dav/`, folder: 'Aktenwerk', username: 'tester', password: 'secret' })
    const snapshot = await (await fetch(`${base}/api/webdav/snapshot`)).json()
    assert.equal(snapshot.manifest.format, 'aktenwerk-webdav')
    const assetPath = `${base}/api/webdav/file?doc=doc-1&asset=asset-1&name=seite.png`
    assert.equal((await fetch(assetPath, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: 'test-image' })).status, 200)
    assert.equal(await (await fetch(assetPath)).text(), 'test-image')
    const changed = { ...snapshot.manifest, sequence: 1, documents: [{
      id: 'doc-1', number: 1, code: 'AF-0001', title: 'Testbrief', kind: 'Brief', dateLabel: '', year: '', dateStatus: 'unknown',
      place: '', people: [], personIds: [], tags: [], source: '', reference: '', summary: '', notes: 'Quellenhinweis', transcript: '', ocrText: '', stage: 'captured',
      createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
      assets: [{ id: 'asset-1', name: 'seite.png', type: 'image/png', size: 10, transcript: 'Geprüfte Abschrift', ocrText: 'HTR-Entwurf', notes: 'Unsichere Lesung' }],
    }] }
    assert.equal((await fetch(`${base}/api/webdav/snapshot`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': snapshot.etag }, body: JSON.stringify(changed) })).status, 200)
    const reloaded = await (await fetch(`${base}/api/webdav/snapshot`)).json()
    assert.equal(reloaded.manifest.documents[0].assets[0].transcript, 'Geprüfte Abschrift')
    assert.equal(reloaded.manifest.documents[0].assets[0].ocrText, 'HTR-Entwurf')
    assert.equal(reloaded.manifest.documents[0].assets[0].notes, 'Unsichere Lesung')
    assert.equal((await fetch(`${base}/api/webdav/snapshot`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': snapshot.etag }, body: JSON.stringify(changed) })).status, 400)
    const zip = new JSZip()
    zip.file('manifest.json', JSON.stringify({ format: 'aktenwerk', version: 3 }))
    const backup = await zip.generateAsync({ type: 'nodebuffer' })
    const savedBackup = await (await fetch(`${base}/api/webdav/backup`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: backup })).json()
    assert.match(savedBackup.path, /^backups\/aktenwerk-vollbackup-.*\.zip$/)
    assert.deepEqual(files.get(`/dav/Aktenwerk/${savedBackup.path}`), backup)
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => originalFetch(typeof input === 'string' && input.startsWith('/') ? `${base}${input}` : input, init)) as typeof fetch
    const { remoteCreatePerson, remoteSavePerson, remoteAddRelation, remoteListPeople, remoteListDocuments, remoteSaveDocument, remoteDeleteDocument, remoteRestoreDocuments, remoteCreateResearchTask, remoteSaveResearchTask, remoteListResearchTasks } = await import('../src/remote')
    const first = await remoteCreatePerson('Anna Müller')
    const second = await remoteCreatePerson('Anna Müller')
    const child = await remoteCreatePerson('Karl Müller')
    assert.notEqual(first.id, second.id)
    await remoteSavePerson({ ...first, birth: { value: 'ca. 1880', precision: 'approx' }, biography: 'Lebenslauf', fields: [{ id: 'field-1', label: 'Beruf', value: 'Lehrerin' }] })
    const [document] = await remoteListDocuments()
    await remoteSaveDocument({ ...document, personIds: [first.id, child.id] })
    await remoteAddRelation({ fromId: first.id, toId: child.id, type: 'parent', note: 'vermutet', documentIds: [document.id] })
    const peopleArchive = await remoteListPeople()
    assert.equal(peopleArchive.people.length, 3)
    assert.equal(peopleArchive.people.find(person => person.id === first.id)?.biography, 'Lebenslauf')
    assert.equal(peopleArchive.relations[0].toId, child.id)
    assert.deepEqual((await remoteListDocuments())[0].personIds, [first.id, child.id])
    const question = await remoteCreateResearchTask('Wer war Anna Müller?')
    await remoteSaveResearchTask({ ...question, personIds: [first.id, second.id], documentIds: [document.id], question: 'Gleicher Name, verschiedene Personen?', status: 'working', priority: 'high' })
    assert.deepEqual((await remoteListResearchTasks())[0].personIds, [first.id, second.id])
    const rawIndex = JSON.parse(files.get('/dav/Aktenwerk/archive.json')!.toString())
    assert.equal(rawIndex.storage, 'split-v1')
    assert.equal(Object.keys(rawIndex.records.people).length, 3)
    const storedManifest = await (await fetch(`${base}/api/webdav/snapshot`)).json() as { manifest: { people: { name: string }[] } }
    assert.deepEqual(storedManifest.manifest.people.map(person => person.name), ['Anna Müller', 'Anna Müller', 'Karl Müller'])
    const imported = { ...second, id: 'imported-person', number: second.number, code: second.code, name: 'Anna Müller aus einem zweiten Bestand' }
    await remoteRestoreDocuments([], undefined, undefined, [imported], [], [{ ...question, id: 'imported-question', title: 'Zweite Identitätsfrage', personIds: [imported.id, first.id], documentIds: [document.id] }])
    const afterImport = await remoteListPeople()
    assert.equal(afterImport.people.find(person => person.id === imported.id)?.number, 4)
    assert.deepEqual((await remoteListResearchTasks()).find(task => task.id === 'imported-question')?.personIds, [imported.id, first.id])
    await remoteDeleteDocument(document.id)
    assert.equal((await remoteListPeople()).relations[0].documentIds.length, 0)
    assert.ok((await remoteListResearchTasks()).every(task => task.documentIds.length === 0))
    assert.equal(files.has('/dav/Aktenwerk/files/doc-1/asset-1-seite.png'), false)
    assert.equal((await fetch(`${base}/api/webdav/disconnect`, { method: 'POST' })).status, 200)
    assert.equal((await (await fetch(`${base}/api/webdav/status`)).json()).mode, 'local')
    const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
    const localDoc = await (await import('../src/remote')).remoteCreateDocument([new File([pixel], 'local.png', { type: 'image/png' })], { title: '' })
    assert.equal((await (await import('../src/remote')).remoteListDocuments())[0].title, localDoc.code)
    const localDb = new DatabaseSync(path.join(localDirectory, 'archive.sqlite'))
    const localArchive = localDb.prepare('SELECT data FROM archive WHERE id = 1').get() as { data: Uint8Array }
    assert.ok(Buffer.from(localArchive.data).toString('utf8').includes(localDoc.id))
    const localFile = localDb.prepare('SELECT data FROM files WHERE path = ?').get(`${localDoc.id}/${localDoc.assets[0].id}--local.png`) as { data: Uint8Array }
    assert.deepEqual(Buffer.from(localFile.data), pixel)
    assert.ok(localDb.prepare('SELECT data FROM files WHERE path = ?').get(`derived/${localDoc.id}/document.pdf`))
    const remote = await import('../src/remote')
    const localPerson = await remote.remoteCreatePerson('Maria Test')
    const localQuestion = await remote.remoteCreateResearchTask('Welches Datum?')
    const localDocuments = await remote.remoteHydrateDocuments(await remote.remoteListDocuments())
    const localPeople = await remote.remoteListPeople()
    const localTasks = await remote.remoteListResearchTasks()
    await remote.connectWebDav({ url: `http://127.0.0.1:${davPort}/dav/`, folder: 'Aktenwerk', username: 'tester', password: 'secret' })
    await remote.remoteRestoreDocuments(localDocuments, undefined, undefined, localPeople.people, localPeople.relations, localTasks)
    const restoredDocument = (await remote.remoteListDocuments()).find(doc => doc.id === localDoc.id)!
    assert.equal((await remote.remoteLoadAsset(restoredDocument.id, restoredDocument.assets[0])).blob.size, pixel.length)
    assert.ok((await remote.remoteListPeople()).people.some(person => person.id === localPerson.id))
    assert.ok((await remote.remoteListResearchTasks()).some(task => task.id === localQuestion.id))
    const { buildBackup } = await import('../src/backup')
    await remote.saveBackupToWebDav(await buildBackup(await remote.remoteListDocuments(), await remote.remoteGetIdFormat(), undefined, await remote.remoteGetDocumentTypes(), (await remote.remoteListPeople()).people, (await remote.remoteListPeople()).relations, await remote.remoteListResearchTasks()))
    await remote.resetLocalArchive()
    await remote.disconnectWebDav()
    assert.equal((await remote.remoteListDocuments()).length, 0)
  } finally { globalThis.fetch = originalFetch; await vite.close(); dav.close(); await once(dav, 'close'); await rm(localDirectory, { recursive: true, force: true }); if (previousDataDirectory === undefined) delete process.env.AKTENWERK_DATA_DIR; else process.env.AKTENWERK_DATA_DIR = previousDataDirectory }
})
