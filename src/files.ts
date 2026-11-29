import { RAW_EXTENSIONS, embeddedJpeg, isRawFile, rawType } from './raw'

export const ACCEPT = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf', 'image/tiff', 'image/dng', '.heic', '.heif', ...RAW_EXTENSIONS.map(extension => `.${extension}`)].join(',')

export type PreparedFile = { ok: true; file: File; note?: string } | { ok: false; name: string; reason: string }

function extensionType(name: string): string {
  const extension = name.split('.').pop()?.toLowerCase() || ''
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg'
  if (extension === 'png') return 'image/png'
  if (extension === 'webp') return 'image/webp'
  if (extension === 'heic' || extension === 'heif') return 'image/heic'
  if (extension === 'pdf') return 'application/pdf'
  return ''
}

async function probeType(file: File): Promise<string> {
  const fromName = rawType(file.name)
  if (fromName) return fromName
  const declared = (file.type || '').toLowerCase()
  if (declared) return declared
  let header = new Uint8Array(0)
  try { header = new Uint8Array(await file.slice(0, 16).arrayBuffer()) } catch { return extensionType(file.name) }
  const ascii = String.fromCharCode(...header)
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return 'image/jpeg'
  if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) return 'image/png'
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return 'image/webp'
  if (ascii.startsWith('%PDF')) return 'application/pdf'
  if (ascii.slice(4, 8) === 'ftyp' && /^(heic|heix|hevc|hevx|mif1|msf1|heif|miaf)/.test(ascii.slice(8, 12))) return 'image/heic'
  return extensionType(file.name)
}

async function imageToJpeg(file: File): Promise<File> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.decoding = 'async'
    image.src = url
    await image.decode()
    const width = image.naturalWidth
    const height = image.naturalHeight
    if (!width || !height) throw new Error('Bildmaße unbekannt')
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Kein Zeichenkontext verfügbar')
    context.drawImage(image, 0, 0, width, height)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.97))
    canvas.width = 0
    canvas.height = 0
    if (!blob) throw new Error('JPEG konnte nicht erzeugt werden')
    const base = file.name.replace(/\.(heic|heif)$/i, '') || file.name
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg', lastModified: file.lastModified })
  } finally { URL.revokeObjectURL(url) }
}

export async function prepareFile(file: File): Promise<PreparedFile> {
  const probe = await probeType(file)
  const typed = file.type && file.type !== 'application/octet-stream' && file.type === probe ? file : new File([file], file.name, { type: probe, lastModified: file.lastModified })
  if (isRawFile(typed)) {
    const preview = await embeddedJpeg(typed)
    if (!preview) return { ok: false, name: file.name, reason: 'Keine eingebettete Vorschau in dieser RAW-Datei. Bitte als JPEG oder PDF speichern.' }
    return { ok: true, file: typed, note: `RAW/DNG bleibt unverändert · Vorschaubild ${preview.width} × ${preview.height} aus der eingebetteten Vorschau` }
  }
  const type = probe
  if (type === 'application/pdf' || type === 'image/jpeg' || type === 'image/png' || type === 'image/webp') return { ok: true, file: typed }
  if (type === 'image/heic' || type === 'image/heif') {
    try { return { ok: true, file: await imageToJpeg(typed) } }
    catch { return { ok: false, name: file.name, reason: 'HEIC konnte nicht gelesen werden' } }
  }
  if (type.startsWith('image/')) return { ok: false, name: file.name, reason: 'Bildformat wird nicht unterstützt (JPEG, PNG, WebP oder HEIC)' }
  return { ok: false, name: file.name, reason: 'Dateityp wird nicht unterstützt (JPEG, PNG, WebP, HEIC oder PDF)' }
}

export async function prepareFiles(list: FileList | File[]): Promise<{ files: File[]; problems: string[]; notes: string[] }> {
  const files: File[] = []
  const problems: string[] = []
  const notes: string[] = []
  for (const file of Array.from(list)) {
    const prepared = await prepareFile(file)
    if (prepared.ok) {
      files.push(prepared.file)
      if (prepared.note && !notes.includes(prepared.note)) notes.push(prepared.note)
    } else problems.push(`${prepared.name}: ${prepared.reason}`)
  }
  return { files, problems, notes }
}
