import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blobSha256, newId } from '../src/identity'

test('IDs and SHA-256 work when randomUUID and subtle are unavailable on HTTP', async () => {
  const original = globalThis.crypto
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { getRandomValues: original.getRandomValues.bind(original) } })
  try {
    const first = newId(), second = newId()
    assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.notEqual(first, second)
    assert.equal(await blobSha256(new Blob(['abc'])), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  } finally { Object.defineProperty(globalThis, 'crypto', { configurable: true, value: original }) }
})
