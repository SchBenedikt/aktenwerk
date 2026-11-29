import { test } from 'node:test'
import assert from 'node:assert/strict'
import { onRequest } from '../functions/api/webdav/[[path]]'
import { onRequest as htrRequest } from '../functions/api/htr/[[path]]'

test('Cloudflare Pages archive works with configured WebDAV and keeps revisions', async () => {
  const realFetch = globalThis.fetch
  const files = new Map<string, { bytes: Uint8Array; type: string; etag: string }>()
  const directories = new Set<string>()
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://example.test')
    assert.match(init?.headers ? String((init.headers as Record<string, string>).Authorization) : '', /^Basic /)
    const path = url.pathname
    const method = init?.method || 'GET'
    if (method === 'MKCOL') {
      if (directories.has(path)) return new Response(null, { status: 405 })
      directories.add(path); return new Response(null, { status: 201 })
    }
    if (method === 'GET') {
      const value = files.get(path)
      return value ? new Response(value.bytes.slice(), { headers: { 'Content-Type': value.type, ETag: value.etag } }) : new Response(null, { status: 404 })
    }
    if (method === 'PUT') {
      const old = files.get(path)
      const headers = init?.headers as Record<string, string>
      if (headers['If-None-Match'] === '*' && old) return new Response(null, { status: 412 })
      if (headers['If-Match'] && headers['If-Match'] !== old?.etag) return new Response(null, { status: 412 })
      const bytes = new Uint8Array(await new Response(init?.body).arrayBuffer())
      const etag = `"v${Date.now()}-${bytes.byteLength}-${old ? 2 : 1}"`
      files.set(path, { bytes, type: headers['Content-Type'], etag })
      return new Response(null, { status: 201 })
    }
    if (method === 'DELETE') { files.delete(path); return new Response(null, { status: 204 }) }
    throw new Error(`Unexpected ${method}`)
  }) as typeof fetch
  const env = { AKTENWERK_WEBDAV_URL: 'https://example.test/dav/Aktenwerk/', AKTENWERK_WEBDAV_USERNAME: 'archiv', AKTENWERK_WEBDAV_PASSWORD: 'secret' }
  const call = (path: string, init?: RequestInit) => onRequest({ request: new Request(`https://aktenwerk.test${path}`, init), env } as never)
  try {
    const status = await call('/api/webdav/status')
    assert.deepEqual(await status.json(), { connected: true, mode: 'cloud', provider: 'WebDAV' })
    const first = await (await call('/api/webdav/snapshot')).json() as { manifest: Record<string, unknown>; etag: string | null }
    assert.equal(first.etag, null)
    const manifest = { ...first.manifest, documents: [{ id: 'doc-1', assets: [{ id: 'asset-1', name: 'Bild 1.png', type: 'image/png' }] }] }
    const saved = await call('/api/webdav/snapshot', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(manifest) })
    assert.equal(saved.status, 200)
    const second = await (await call('/api/webdav/snapshot')).json() as { etag: string }
    assert.ok(second.etag)
    const asset = '/api/webdav/file?doc=doc-1&asset=asset-1&name=Bild%201.png'
    assert.equal((await call(asset, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array([1, 2, 3]) })).status, 200)
    const found = await call(asset)
    assert.equal(found.headers.get('content-type'), 'image/png')
    assert.deepEqual([...new Uint8Array(await found.arrayBuffer())], [1, 2, 3])
    const stale = await call('/api/webdav/snapshot', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': '"old"' }, body: JSON.stringify(manifest) })
    assert.equal(stale.status, 412)
  } finally { globalThis.fetch = realFetch }
})

test('Cloudflare HTR keeps a private session and rejects missing setup', async () => {
  const request = new Request('https://aktenwerk.test/api/htr/status')
  const missing = await htrRequest({ request, env: {} } as never)
  assert.equal(missing.status, 503)
  assert.match((await missing.json() as { error: string }).error, /AKTENWERK_SESSION_SECRET/)
  const env = { AKTENWERK_SESSION_SECRET: 'this-is-a-long-random-test-secret-123456789' }
  const status = await htrRequest({ request, env } as never)
  assert.deepEqual(await status.json(), { connected: false })
  const rejected = await htrRequest({ request: new Request(request.url, { headers: { Origin: 'https://foreign.test' } }), env } as never)
  assert.equal(rejected.status, 403)
  const disconnect = await htrRequest({ request: new Request('https://aktenwerk.test/api/htr/disconnect', { method: 'POST' }), env } as never)
  assert.match(disconnect.headers.get('set-cookie') || '', /HttpOnly; Secure; SameSite=Strict/)
})

test('Cloudflare API lässt eigene Anfragen hinter Proxy durch und blockiert fremde Seiten', async () => {
  const env = { AKTENWERK_SESSION_SECRET: 'this-is-a-long-random-test-secret-123456789' }
  const call = (headers: Record<string, string>) => htrRequest({ request: new Request('https://aktenwerk.test/api/htr/status', { headers }), env } as never)
  assert.equal((await call({ Origin: 'https://foreign.test' })).status, 403)
  assert.equal((await call({ Origin: 'https://foreign.test', 'Sec-Fetch-Site': 'cross-site', 'X-Aktenwerk': '1' })).status, 403)
  assert.equal((await call({ Origin: 'https://foreign.test', 'Sec-Fetch-Site': 'same-origin' })).status, 200)
  assert.equal((await call({ Origin: 'https://foreign.test', 'X-Aktenwerk': '1' })).status, 200)
  assert.equal((await call({ Origin: 'https://aktenwerk.test' })).status, 200)
})
