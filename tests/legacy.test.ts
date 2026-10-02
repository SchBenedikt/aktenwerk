import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readLegacyArchive, removeLegacyArchive } from '../src/storage'

test('old browser archive is read without changing it and removed only on explicit cleanup', async () => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('aktenwerk-archiv', 2)
    open.onupgradeneeded = () => {
      open.result.createObjectStore('documents', { keyPath: 'id' })
      open.result.createObjectStore('files', { keyPath: 'id' })
      open.result.createObjectStore('settings')
    }
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  const tx = db.transaction(['documents', 'files', 'settings'], 'readwrite')
  tx.objectStore('documents').put({ id: 'legacy-1', number: 1, code: 'ALT-001', title: 'Alter Brief', year: '', dateLabel: '', people: ['Anna'], assets: [{ id: 'legacy-asset', name: 'scan.png', type: 'image/png', size: 4, transcript: 'Alte Abschrift', ocrText: 'Alte Lesung', notes: 'Unklar' }] })
  tx.objectStore('files').put({ id: 'legacy-asset', blob: new Blob(['scan'], { type: 'image/png' }) })
  tx.objectStore('settings').put({ prefix: 'ALT', separator: '-', padding: 3, nextNumber: 2 }, 'idFormat')
  await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error) })
  db.close()
  const legacy = await readLegacyArchive()
  assert.equal(legacy?.documents[0].assets[0].transcript, 'Alte Abschrift')
  assert.equal(await legacy?.documents[0].assets[0].blob.text(), 'scan')
  assert.equal(legacy?.documents[0].dateStatus, 'unknown')
  assert.deepEqual(legacy?.documents[0].personIds, [])
  assert.equal(legacy?.idFormat.prefix, 'ALT')
  assert.equal((await indexedDB.databases()).some(info => info.name === 'aktenwerk-archiv'), true)
  await removeLegacyArchive()
  assert.equal((await indexedDB.databases()).some(info => info.name === 'aktenwerk-archiv'), false)
})
