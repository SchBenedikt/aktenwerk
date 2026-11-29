import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createAccessPdf } from '../src/pdf'

const preview = new Uint8Array(readFileSync('tests/fixtures/preview.jpg'))

function rawFile(name: string, withPreview: boolean): File {
  const header = new Uint8Array(withPreview ? 400 + preview.length : 400)
  header.set([0x49, 0x49, 0x2a, 0x00], 0)
  if (withPreview) header.set(preview, 400)
  return new File([header as unknown as BlobPart], name, { type: '' })
}

test('PDF-Nutzungskopie entsteht aus der eingebetteten RAW-Vorschau', async () => {
  const pdf = await createAccessPdf([rawFile('seite.dng', true)], 'Testdokument')
  assert.ok(pdf)
  assert.equal(pdf.type, 'application/pdf')
  const bytes = new Uint8Array(await pdf.arrayBuffer())
  assert.equal(String.fromCharCode(...bytes.slice(0, 5)), '%PDF-')
  assert.ok(bytes.length > 5000, `PDF unerwartet klein: ${bytes.length}`)
})

test('PDF-Nutzungskopie funktioniert weiterhin mit normalen JPEGs', async () => {
  const pdf = await createAccessPdf([new File([preview as unknown as BlobPart], 'seite.jpg', { type: 'image/jpeg' })], 'Testdokument')
  assert.ok(pdf)
  assert.equal(new Uint8Array(await pdf.arrayBuffer()).length > 5000, true)
})

test('RAW ohne eingebettete Vorschau lässt die Nutzungskopie absichtlich fehlschlagen', async () => {
  await assert.rejects(() => createAccessPdf([rawFile('leer.dng', false)], 'Testdokument'), /Keine eingebettete Vorschau/)
})
