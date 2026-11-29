import { embeddedJpeg, isRawFile } from './raw'

async function webpAsJpeg(file: Blob): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width; canvas.height = bitmap.height
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
  bitmap.close()
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('WebP konnte nicht für PDF umgewandelt werden.')), 'image/jpeg', .94))
  return new Uint8Array(await blob.arrayBuffer())
}

const MAX_PDF_SOURCE_BYTES = 150 * 1024 * 1024

export async function createAccessPdf(files: File[], title: string): Promise<Blob | null> {
  if (!files.length) return null
  if (files.length === 1 && files[0].type === 'application/pdf') return files[0]
  const total = files.reduce((sum, file) => sum + file.size, 0)
  if (total > MAX_PDF_SOURCE_BYTES) throw new Error('Die Dateien sind zusammen mehr als 150 MB groß. Die PDF-Nutzungskopie wird übersprungen, die Originale werden vollständig gespeichert.')
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  pdf.setTitle(title || 'Archivdokument')
  pdf.setCreator('Aktenwerk')
  pdf.setProducer('Aktenwerk')
  for (const file of files) {
    if (file.type === 'application/pdf') {
      const source = await PDFDocument.load(new Uint8Array(await file.arrayBuffer()))
      const pages = await pdf.copyPages(source, source.getPageIndices())
      pages.forEach(page => pdf.addPage(page))
      continue
    }
    let image
    if (file.type === 'image/png') image = await pdf.embedPng(new Uint8Array(await file.arrayBuffer()))
    else if (file.type === 'image/webp') image = await pdf.embedJpg(await webpAsJpeg(file))
    else if (isRawFile(file)) {
      const preview = await embeddedJpeg(file)
      if (!preview) throw new Error(`Keine eingebettete Vorschau in ${file.name} – PDF-Nutzungskopie nicht möglich.`)
      image = await pdf.embedJpg(preview.bytes)
    } else image = await pdf.embedJpg(new Uint8Array(await file.arrayBuffer()))
    const maxSide = 1190
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height))
    const width = Math.max(1, image.width * scale), height = Math.max(1, image.height * scale)
    const page = pdf.addPage([width, height])
    page.drawImage(image, { x: 0, y: 0, width, height })
  }
  const bytes = await pdf.save({ useObjectStreams: true })
  return new Blob([bytes as BlobPart], { type: 'application/pdf' })
}
