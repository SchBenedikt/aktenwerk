import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prepareFile, prepareFiles } from '../src/files'

function tinyJpeg(): Uint8Array {
  const out: number[] = [0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0x00]
  for (let i = 0; i < 64; i++) out.push(i + 1)
  out.push(0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x00, 0x01, 0x40, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00)
  out.push(0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00)
  for (let i = 0; i < 48; i++) out.push(0x20 + i)
  out.push(0xff, 0xd9)
  return new Uint8Array(out)
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01])
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52])
const PDF = new TextEncoder().encode('%PDF-1.7\n')
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x01, 0x02, 0x03, 0x57, 0x45, 0x42, 0x50])
const HEIC = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0x00, 0x00, 0x00, 0x00])

function upload(bytes: Uint8Array, name: string, type = ''): File {
  return new File([bytes as unknown as BlobPart], name, { type, lastModified: 1700000000000 })
}

test('bekannte Formate bleiben unveraendert', async () => {
  const jpeg = upload(JPEG, 'scan.jpg', 'image/jpeg')
  const png = upload(PNG, 'seite.png', 'image/png')
  const webp = upload(WEBP, 'notiz.webp', 'image/webp')
  const doc = upload(PDF, 'urkunde.pdf', 'application/pdf')

  assert.equal((await prepareFile(jpeg)).ok, true)
  assert.equal((await prepareFile(png)).ok, true)
  assert.equal((await prepareFile(webp)).ok, true)
  assert.equal((await prepareFile(doc)).ok, true)

  const prepared = await prepareFile(jpeg)
  assert.equal(prepared.ok && prepared.file, jpeg, 'Datei wird nicht ersetzt, wenn sie in Ordnung ist')
})

test('Dateien ohne MIME-Typ werden ueber die Dateikennung erkannt und bekommen ihren Typ', async () => {
  const cases: Array<[Uint8Array, string, string]> = [[JPEG, 'scan.jpg', 'image/jpeg'], [PNG, 'seite.png', 'image/png'], [WEBP, 'notiz.webp', 'image/webp'], [PDF, 'urkunde.pdf', 'application/pdf']]
  for (const [bytes, name, type] of cases) {
    const prepared = await prepareFile(upload(bytes, name))
    assert.equal(prepared.ok, true, `${name} ohne MIME-Typ muss erkannt werden`)
    assert.equal(prepared.ok && prepared.file.type, type, `${name} bekommt den erkannten Typ`)
  }
})

test('HEIC ohne Browser wird mit klarer Meldung abgelehnt statt still verworfen', async () => {
  const prepared = await prepareFile(upload(HEIC, 'IMG_1234.HEIC'))
  assert.equal(prepared.ok, false)
  assert.equal(prepared.ok === false && prepared.reason, 'HEIC konnte nicht gelesen werden')
  assert.equal(prepared.ok === false && prepared.name, 'IMG_1234.HEIC')
})

test('fremde Dateitypen werden abgelehnt und im Grund benannt', async () => {
  const archive = upload(new TextEncoder().encode('PK archive'), 'daten.zip', 'application/zip')
  const prepared = await prepareFile(archive)
  assert.equal(prepared.ok, false)
  assert.match(prepared.ok === false ? prepared.reason : '', /nicht unterstuetzt|nicht unterstützt/)
})

test('prepareFiles mischt erlaubte Dateien und verstaendliche Meldungen', async () => {
  const good = upload(JPEG, 'foto.jpg', 'image/jpeg')
  const bad = upload(new TextEncoder().encode('not a picture'), 'video.mp4', 'video/mp4')
  const unknown = upload(PDF, 'ohne-typ.pdf')

  const { files, problems } = await prepareFiles([good, bad, unknown])
  assert.deepEqual(files.map(file => file.name), ['foto.jpg', 'ohne-typ.pdf'])
  assert.equal(problems.length, 1)
  assert.match(problems[0], /video\.mp4/)
})

test('RAW/DNG wird mit Hinweis aufgenommen, ohne Vorschau abgelehnt', async () => {
  const image = tinyJpeg()
  const container = new Uint8Array(600)
  container.set([0x46, 0x55, 0x4a, 0x49], 0)
  container.set(image, 400)
  const prepared = await prepareFile(new File([container as unknown as BlobPart], 'IMG_0001.dng', { type: '' }))
  assert.equal(prepared.ok, true, 'DNG mit eingebetteter Vorschau muss aufgenommen werden')
  assert.match(prepared.ok ? prepared.note || '' : '', /RAW\/DNG bleibt unverändert · Vorschaubild 320 × 256/)
  assert.equal(prepared.ok && prepared.file.type, 'image/x-dng', 'RAW-Datei bekommt ihren Typ')

  const rejected = await prepareFile(new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])], 'IMG_0002.nef', { type: '' }))
  assert.equal(rejected.ok, false)
  assert.match(rejected.ok === false ? rejected.reason : '', /Keine eingebettete Vorschau/)
})
