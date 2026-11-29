import { test } from 'node:test'
import assert from 'node:assert/strict'
import { embeddedJpeg, isRawFile, rawType } from '../src/raw'

function jpeg(width: number, height: number, sof = 0xc0): Uint8Array {
  const out: number[] = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]
  out.push(0xff, 0xdb, 0x00, 0x43, 0x00)
  for (let i = 0; i < 64; i++) out.push(i + 1)
  out.push(0xff, sof, 0x00, 0x11, 0x08, (height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff, width & 0xff, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00)
  out.push(0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00)
  for (let i = 0; i < 96; i++) out.push(0x10 + (i % 0x60))
  out.push(0xff, 0xd9)
  return new Uint8Array(out)
}

function bytes(...parts: number[][]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const part of parts) { out.set(part, at); at += part.length }
  return out
}

function u16(value: number, little: boolean): number[] { return little ? [value & 0xff, value >> 8] : [value >> 8, value & 0xff] }
function u32(value: number, little: boolean): number[] { return little ? [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff] : [(value >>> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff] }

function tiff(image: Uint8Array, little: boolean, mode: 'preview' | 'strips'): Uint8Array {
  const header = bytes(little ? [0x49, 0x49] : [0x4d, 0x4d], u16(42, little), u32(8, little))
  const imageOffset = mode === 'preview' ? 10 + 2 * 12 + 4 : 10 + 3 * 12 + 4
  const entry = (tag: number, type: number, count: number, value: number) => bytes(u16(tag, little), u16(type, little), u32(count, little), u32(value, little))
  const entries = mode === 'preview'
    ? [entry(513, 4, 1, imageOffset), entry(514, 4, 1, image.length)]
    : [entry(259, 3, 1, 7), entry(273, 4, 1, imageOffset), entry(279, 4, 1, image.length)]
  return bytes(header, u16(entries.length, little), ...entries, u32(0, little), image)
}

function blobOf(data: Uint8Array, name: string): File { return new File([data as unknown as BlobPart], name, { type: '' }) }

test('RAW-Dateien werden anhand des Namens und des Typs erkannt', () => {
  assert.equal(rawType('IMG_0042.DNG'), 'image/x-dng')
  assert.equal(rawType('scan.tif'), 'image/tiff')
  assert.equal(rawType('foto.jpg'), '')
  assert.equal(isRawFile({ name: 'IMG_0042.dng' }), true)
  assert.equal(isRawFile({ name: 'x.bin', type: 'image/tiff' }), true)
  assert.equal(isRawFile({ name: 'foto.jpg', type: 'image/jpeg' }), false)
})

test('DNG-Vorschau wird aus dem TIFF-Container gelesen (LE und BE)', async () => {
  const image = jpeg(4032, 3024)
  for (const little of [true, false]) {
    const file = blobOf(tiff(image, little, 'preview'), `bild-${little ? 'le' : 'be'}.dng`)
    const preview = await embeddedJpeg(file)
    assert.ok(preview, 'Vorschau muss gefunden werden')
    assert.equal(preview.width, 4032)
    assert.equal(preview.height, 3024)
    assert.deepEqual(Array.from(preview.bytes), Array.from(image))
  }
})

test('Vorschau wird über Strip-Offsets mit JPEG-Kompression gefunden', async () => {
  const image = jpeg(1600, 1200)
  const preview = await embeddedJpeg(blobOf(tiff(image, true, 'strips'), 'bild.nef'))
  assert.ok(preview)
  assert.equal(preview.width, 1600)
  assert.equal(preview.height, 1200)
})

test('Container ohne TIFF-Struktur wird per Kennung nach JPEG durchsucht', async () => {
  const image = jpeg(6000, 4000)
  const file = blobOf(bytes([0x46, 0x55, 0x4a, 0x49, 0x46, 0x49, 0x4c, 0x4d], new Array(500).fill(7), image, new Array(32).fill(3)), 'bild.raf')
  const preview = await embeddedJpeg(file)
  assert.ok(preview)
  assert.equal(preview.width, 6000)
})

test('Verlustfreies JPEG und dateien ohne Vorschau werden abgelehnt', async () => {
  assert.equal(await embeddedJpeg(blobOf(tiff(jpeg(800, 600, 0xc3), true, 'preview'), 'roh.dng')), null)
  assert.equal(await embeddedJpeg(blobOf(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), 'leer.raf')), null)
})
