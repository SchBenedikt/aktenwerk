import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage } from 'node:http'
import { originDecision, rejectOrigin } from '../server/origin'

function request(headers: Record<string, string>, method = 'PUT', url = '/api/archive/file') {
  return { headers, method, url } as unknown as IncomingMessage
}

test('Herkunftsprüfung lässt eigene Anfragen durch und blockiert fremde Ursprünge', () => {
  assert.equal(originDecision(request({ host: 'archiv.example' })).allowed, true, 'GET ohne Origin')

  const proxied = request({ host: '127.0.0.1:5173', origin: 'https://archiv.example', 'sec-fetch-site': 'same-origin' })
  assert.equal(originDecision(proxied).allowed, true, 'Proxy: Browser meldet same-origin')

  const custom = request({ host: '127.0.0.1:5173', origin: 'https://archiv.example', 'x-aktenwerk': '1' })
  assert.equal(originDecision(custom).allowed, true, 'eigener Anfrage-Header')

  const forwarded = request({ host: '127.0.0.1:5173', origin: 'https://archiv.example', 'x-forwarded-host': 'archiv.example' })
  assert.equal(originDecision(forwarded).allowed, true, 'X-Forwarded-Host')

  const port = request({ host: 'localhost:4184', origin: 'https://localhost:5173' })
  assert.equal(originDecision(port).allowed, true, 'gleicher Hostname, anderer Port')

  const evil = request({ host: 'archiv.example', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', 'x-aktenwerk': '1' })
  assert.equal(originDecision(evil).allowed, false, 'cross-site bleibt draußen')

  const foreign = request({ host: 'archiv.example', origin: 'https://evil.example' })
  assert.equal(originDecision(foreign).allowed, false, 'Origin ohne Beleg')
  assert.equal(typeof rejectOrigin(foreign), 'string', 'Ablehnung meldet einen Grund')

  assert.equal(originDecision(request({ host: 'archiv.example', origin: 'null' })).allowed, false, 'ungültiger Origin')
})

test('Herkunftsprüfung protokolliert Ablehnungen im Datenordner', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aktenwerk-origin-'))
  const previous = process.env.AKTENWERK_DATA_DIR
  process.env.AKTENWERK_DATA_DIR = directory
  try {
    const blocked = rejectOrigin(request({ host: 'archiv.example', origin: 'https://evil.example' }))
    assert.match(String(blocked), /Fremde Herkunft nicht erlaubt/)
    assert.equal(rejectOrigin(request({ host: 'archiv.example', 'sec-fetch-site': 'same-origin', origin: 'https://archiv.example' })), null)
  } finally {
    if (previous === undefined) delete process.env.AKTENWERK_DATA_DIR
    else process.env.AKTENWERK_DATA_DIR = previous
  }
})
