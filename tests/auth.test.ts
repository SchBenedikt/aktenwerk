import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { ACCESS_COOKIE, authMiddleware, codeMatches, loginPage, sessionCookie, sessionValue, sessionValid } from '../server/auth'

type Result = { status: number; headers: Record<string, string>; body: string }

function request(headers: Record<string, string> = {}, method = 'GET', url = '/', body?: string) {
  if (body === undefined) return { headers, method, url } as unknown as IncomingMessage
  const stream = Readable.from([Buffer.from(body)]) as unknown as IncomingMessage
  Object.assign(stream, { headers, method, url })
  return stream
}

function response() {
  const result: Result = { status: 0, headers: {}, body: '' }
  let finish: () => void = () => {}
  const done = new Promise<void>(resolve => { finish = resolve })
  const res = {
    writeHead(status: number, headers: Record<string, string>) { result.status = status; result.headers = headers; return res },
    end(body?: string) { result.body = body || ''; finish() },
  }
  return { res: res as unknown as ServerResponse, result, done }
}
test('Zugangscode wird zeitkonstant geprüft', () => {
  assert.equal(codeMatches('SchaechnerServer'), true)
  assert.equal(codeMatches('schaechnerserver'), false)
  assert.equal(codeMatches(''), false)
  const previous = process.env.AKTENWERK_ACCESS_PASSWORD
  process.env.AKTENWERK_ACCESS_PASSWORD = 'AndererCode'
  try {
    assert.equal(codeMatches('AndererCode'), true)
    assert.equal(codeMatches('SchaechnerServer'), false)
  } finally {
    if (previous === undefined) delete process.env.AKTENWERK_ACCESS_PASSWORD
    else process.env.AKTENWERK_ACCESS_PASSWORD = previous
  }
})

test('Sitzungs-Token ist gültig, abgelaufen und nicht fälschbar', () => {
  const now = Date.now()
  const token = sessionValue(now)
  assert.equal(sessionValid(token, now), true)
  assert.equal(sessionValid(token, now + (15 * 24 * 60 * 60 * 1000)), false, 'abgelaufen')
  assert.equal(sessionValid(sessionValue(now - (15 * 24 * 60 * 60 * 1000)), now), false, 'in der Vergangenheit ausgestellt')
  assert.equal(sessionValid(token.slice(0, -2) + 'ff', now), false, 'Signatur manipuliert')
  assert.equal(sessionValid(token.replace(/:\d+:/, ':9999999999:'), now), false, 'Laufzeit manipuliert')
  assert.equal(sessionValid('v1:abc:tooshort', now), false)
  assert.equal(sessionValid('', now), false)
  assert.equal(sessionValid(undefined, now), false)
})

test('Sitzungs-Cookie wird aus dem Anfrage-Header gelesen', () => {
  const token = sessionValue()
  assert.equal(sessionCookie(request({ cookie: `andere=1; ${ACCESS_COOKIE}=${token}` })), token)
  assert.equal(sessionCookie(request({ cookie: 'andere=1' })), undefined)
  assert.equal(sessionCookie(request({})), undefined)
})

test('Ohne Anmeldung erscheint die Anmeldeseite statt der App', async () => {
  const { res, result, done } = response()
  authMiddleware(request({ accept: 'text/html,application/xhtml+xml' }, 'GET', '/'), res, () => assert.fail('weitergereicht'))
  await done
  assert.equal(result.status, 200)
  assert.match(result.headers['Content-Type'], /text\/html/)
  assert.equal(result.headers['Cache-Control'], 'no-store')
  assert.match(result.body, /Zugangscode/)
  assert.match(result.body, /action="\/api\/auth\/login"/)
  assert.equal(loginPage(true).includes('role="alert"'), true)
  assert.equal(loginPage(false).includes('role="alert"'), false)
})

test('API-Anfragen ohne Anmeldung erhalten 401', async () => {
  const { res, result, done } = response()
  authMiddleware(request({ accept: '*/*' }, 'GET', '/api/archive/snapshot'), res, () => assert.fail('weitergereicht'))
  await done
  assert.equal(result.status, 401)
  assert.match(result.headers['Content-Type'], /application\/json/)
  assert.equal(JSON.parse(result.body).error, 'Anmeldung erforderlich.')
})

test('Der Anmeldestatus meldet den Sitzungsstand', async () => {
  const open = response()
  authMiddleware(request({ accept: '*/*' }, 'GET', '/api/auth/status'), open.res, () => assert.fail('weitergereicht'))
  await open.done
  assert.deepEqual(JSON.parse(open.result.body), { authenticated: false })

  const locked = response()
  authMiddleware(request({ cookie: `${ACCESS_COOKIE}=${sessionValue()}`, accept: '*/*' }, 'GET', '/api/auth/status'), locked.res, () => assert.fail('weitergereicht'))
  await locked.done
  assert.deepEqual(JSON.parse(locked.result.body), { authenticated: true })
})

test('Anmeldung setzt ein Sitzungs-Cookie und lehnt falsche Codes ab', async () => {
  const wrong = response()
  authMiddleware(request({ 'content-type': 'application/json', accept: '*/*' }, 'POST', '/api/auth/login', JSON.stringify({ password: 'falsch' })), wrong.res, () => assert.fail('weitergereicht'))
  await wrong.done
  assert.equal(wrong.result.status, 401)
  assert.equal(wrong.result.headers['Set-Cookie'], undefined)
  assert.match(JSON.parse(wrong.result.body).error, /Zugangscode/)

  const right = response()
  authMiddleware(request({ 'content-type': 'application/json', accept: '*/*' }, 'POST', '/api/auth/login', JSON.stringify({ password: 'SchaechnerServer' })), right.res, () => assert.fail('weitergereicht'))
  await right.done
  assert.equal(right.result.status, 200)
  const cookie = String(right.result.headers['Set-Cookie'])
  assert.match(cookie, /^aktenwerk-zugang=/)
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /SameSite=Lax/)
  const token = cookie.slice(cookie.indexOf('=') + 1, cookie.indexOf(';'))
  assert.equal(sessionValid(token), true)
})

test('Anmeldeseite meldet sich per Formular mit Umleitung an', async () => {
  const { res, result, done } = response()
  const request_ = request({ 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html,application/xhtml+xml' }, 'POST', '/api/auth/login', 'password=SchaechnerServer')
  authMiddleware(request_, res, () => assert.fail('weitergereicht'))
  await done
  assert.equal(result.status, 303)
  assert.equal(result.headers.Location, '/')
  assert.match(String(result.headers['Set-Cookie']), /^aktenwerk-zugang=/)
})

test('Symbole bleiben ohne Anmeldung erreichbar', () => {
  for (const url of ['/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/favicon.ico']) {
    const { res } = response()
    let passed = false
    authMiddleware(request({ accept: 'image/*' }, 'GET', url), res, () => { passed = true })
    assert.equal(passed, true, url)
  }
})

test('Freigabe-Links laden die App-Hülle ohne Anmeldung', () => {
  for (const url of ['/share/abc123', '/assets/index-BKgfI4Lp.js', '/assets/index-2jmf6qZ0.css', '/assets/index-aus-altem-build.css', '/registerSW.js', '/sw.js', '/workbox-9c191d2f.js', '/manifest.webmanifest', '/icon-192.png']) {
    const { res } = response()
    let passed = false
    authMiddleware(request({ accept: '*/*' }, 'GET', url), res, () => { passed = true })
    assert.equal(passed, true, url)
  }
})

test('Die App-Hülle öffnet keine Archiv-API und keine Pfad-Ausbrüche', async () => {
  for (const url of ['/api/archive/snapshot', '/assets/../index.html', '/assets/../../server/auth.ts']) {
    const { res, result, done } = response()
    authMiddleware(request({ accept: '*/*' }, 'GET', url), res, () => assert.fail(`weitergereicht: ${url}`))
    await done
    assert.equal(result.status, 401, url)
  }
})

test('Mit gültigem Cookie läuft die Anwendung normal weiter', () => {
  const { res } = response()
  let passed = false
  authMiddleware(request({ cookie: `${ACCESS_COOKIE}=${sessionValue()}`, accept: 'text/html' }, 'GET', '/'), res, () => { passed = true })
  assert.equal(passed, true)
})
