import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer as httpServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ensureEnvironmentImport } from '../server/import'
import { closeDatabase, readSnapshot } from '../server/db'

test('AKTENWERK_IMPORT_WEBDAV_* übernimmt einen Bestand automatisch in die leere Datenbank', async () => {
  const dataDirectory = await mkdtemp(path.join(tmpdir(), 'aktenwerk-auto-import-'))
  const previous = {
    data: process.env.AKTENWERK_DATA_DIR,
    url: process.env.AKTENWERK_IMPORT_WEBDAV_URL,
    username: process.env.AKTENWERK_IMPORT_WEBDAV_USERNAME,
    password: process.env.AKTENWERK_IMPORT_WEBDAV_PASSWORD,
    folder: process.env.AKTENWERK_IMPORT_WEBDAV_FOLDER,
  }
  process.env.AKTENWERK_DATA_DIR = dataDirectory
  const manifest = {
    format: 'aktenwerk-webdav', version: 2,
    idFormat: { prefix: 'AF', separator: '-', padding: 5, nextNumber: 2 },
    documentTypes: ['Brief'], sequence: 1, personSequence: 0,
    documents: [{
      id: 'doc-auto', number: 1, code: 'AF-00001', title: 'Automatisch', kind: 'Brief', dateLabel: '', year: '', dateStatus: 'unknown',
      place: '', people: [], personIds: [], tags: [], source: '', reference: '', summary: '', notes: '', transcript: '', ocrText: '', stage: 'captured',
      createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
      assets: [{ id: 'asset-auto', name: 'seite.png', type: 'image/png', size: 4, transcript: '', ocrText: '', notes: '' }],
    }],
    people: [], relations: [], researchTasks: [],
  }
  const dav = httpServer((req, res) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname
    if (pathname === '/dav/alt/archive.json') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(manifest)); return }
    if (pathname === '/dav/alt/files/doc-auto/asset-auto--seite.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(Buffer.from('scan')); return }
    res.writeHead(404); res.end()
  })
  dav.listen(0, '127.0.0.1'); await once(dav, 'listening')
  const port = (dav.address() as { port: number }).port
  process.env.AKTENWERK_IMPORT_WEBDAV_URL = `http://127.0.0.1:${port}/dav/`
  process.env.AKTENWERK_IMPORT_WEBDAV_FOLDER = 'alt'
  process.env.AKTENWERK_IMPORT_WEBDAV_USERNAME = 'archiv'
  process.env.AKTENWERK_IMPORT_WEBDAV_PASSWORD = 'geheim'
  try {
    const result = await ensureEnvironmentImport()
    assert.ok(result)
    assert.equal(result.documents, 1)
    assert.equal(result.assets, 1)
    const snapshot = await readSnapshot()
    assert.equal(snapshot.manifest.documents[0].id, 'doc-auto')
    assert.equal((await ensureEnvironmentImport())?.documents, 1)
  } finally {
    await closeDatabase(); dav.close(); await once(dav, 'close')
    await rm(dataDirectory, { recursive: true, force: true })
    for (const [key, value] of [['AKTENWERK_DATA_DIR', previous.data], ['AKTENWERK_IMPORT_WEBDAV_URL', previous.url], ['AKTENWERK_IMPORT_WEBDAV_USERNAME', previous.username], ['AKTENWERK_IMPORT_WEBDAV_PASSWORD', previous.password], ['AKTENWERK_IMPORT_WEBDAV_FOLDER', previous.folder]] as const) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
