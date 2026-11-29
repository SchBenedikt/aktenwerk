export type EmbeddedJpeg = { bytes: Uint8Array; width: number; height: number }
type Slice = { start: number; length: number }
type Found = { start: number; end: number; width: number; height: number }

export const RAW_TYPES: Record<string, string> = {
  dng: 'image/x-dng', tif: 'image/tiff', tiff: 'image/tiff',
  cr2: 'image/x-canon-cr2', cr3: 'image/x-canon-cr3', crw: 'image/x-canon-crw',
  nef: 'image/x-nikon-nef', nrw: 'image/x-nikon-nrw',
  arw: 'image/x-sony-arw', srf: 'image/x-sony-srf', sr2: 'image/x-sony-sr2',
  pef: 'image/x-pentax-pef', orf: 'image/x-olympus-orf', rwl: 'image/x-leica-rwl',
  erf: 'image/x-epson-erf', kdc: 'image/x-kodak-kdc', dcr: 'image/x-kodak-dcr',
  mos: 'image/x-leaf-mos', raf: 'image/x-fuji-raf', rw2: 'image/x-panasonic-rw2',
  raw: 'image/x-raw', mrw: 'image/x-minolta-mrw', '3fr': 'image/x-hasselblad-3fr',
  fff: 'image/x-hasselblad-fff', iiq: 'image/x-phaseone-iiq', x3f: 'image/x-sigma-x3f',
}
export const RAW_EXTENSIONS = Object.keys(RAW_TYPES)
const RAW_TYPE_VALUES = new Set([...Object.values(RAW_TYPES), 'image/dng'])

export function rawType(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return ''
  return RAW_TYPES[name.slice(dot + 1).toLowerCase()] || ''
}

export function isRawFile(file: { name: string; type?: string }): boolean {
  return Boolean(rawType(file.name)) || Boolean(file.type && RAW_TYPE_VALUES.has(file.type))
}

function jpegInfo(bytes: Uint8Array, start: number, length: number): { width: number; height: number; end: number } | null {
  if (start < 0 || length < 4 || start + 4 > bytes.length) return null
  if (bytes[start] !== 0xff || bytes[start + 1] !== 0xd8) return null
  const limit = Math.min(bytes.length, start + length)
  let pos = start + 2
  let width = 0
  let height = 0
  while (pos + 1 < limit) {
    if (bytes[pos] !== 0xff) { pos++; continue }
    let marker = bytes[pos + 1]
    while (marker === 0xff) { pos++; if (pos + 1 >= limit) return null; marker = bytes[pos + 1] }
    if (marker === 0xd8) { pos += 2; continue }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { pos += 2; continue }
    if (marker === 0xd9) return null
    if (pos + 4 > limit) return null
    const segment = (bytes[pos + 2] << 8) | bytes[pos + 3]
    if (segment < 2 || pos + 2 + segment > limit) return null
    if (marker === 0xda) {
      if (!width || !height) return null
      const scanStart = pos + 2 + segment
      for (let i = scanStart; i + 1 < limit; i++) if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) return { width, height, end: i + 2 }
      return null
    }
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segment < 7) return null
      height = (bytes[pos + 5] << 8) | bytes[pos + 6]
      width = (bytes[pos + 7] << 8) | bytes[pos + 8]
      if (!width || !height) return null
    }
    pos += 2 + segment
  }
  return null
}

const TYPE_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 }

function tiffCandidates(bytes: Uint8Array): Slice[] {
  if (bytes.length < 8) return []
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const le = bytes[0] === 0x49 && bytes[1] === 0x49
  if (!le && !(bytes[0] === 0x4d && bytes[1] === 0x4d)) return []
  if (view.getUint16(2, le) !== 42) return []
  const found: Slice[] = []
  const queue: number[] = [view.getUint32(4, le)]
  const seen = new Set<number>()
  let steps = 0
  while (queue.length && steps++ < 128) {
    const ifd = queue.shift()!
    if (!ifd || seen.has(ifd) || ifd + 2 > bytes.length) continue
    seen.add(ifd)
    const count = view.getUint16(ifd, le)
    if (!count || count > 512) continue
    let jpegOffset = -1
    let jpegLength = 0
    let compression = 0
    const offsets: number[] = []
    const counts: number[] = []
    for (let i = 0; i < count; i++) {
      const entry = ifd + 2 + i * 12
      if (entry + 12 > bytes.length) break
      const tag = view.getUint16(entry, le)
      const type = view.getUint16(entry + 2, le)
      const valueCount = Math.min(view.getUint32(entry + 4, le), 4096)
      const size = TYPE_SIZES[type] || 0
      if (!size || !valueCount) continue
      const valuesAt = size * valueCount <= 4 ? entry + 8 : view.getUint32(entry + 8, le)
      const read = (index: number) => {
        const at = valuesAt + index * size
        if (at < 0 || at + size > bytes.length) return -1
        if (size === 1) return bytes[at]
        if (size === 2) return view.getUint16(at, le)
        if (size === 4) return view.getUint32(at, le)
        return -1
      }
      if (tag === 259) compression = Math.max(0, read(0))
      if (tag === 273 || tag === 324) for (let k = 0; k < valueCount; k++) { const value = read(k); if (value >= 0) offsets.push(value) }
      if (tag === 279 || tag === 325) for (let k = 0; k < valueCount; k++) { const value = read(k); if (value >= 0) counts.push(value) }
      if (tag === 513) jpegOffset = read(0)
      if (tag === 514) jpegLength = read(0)
      if (tag === 330) for (let k = 0; k < valueCount; k++) { const value = read(k); if (value > 0) queue.push(value) }
    }
    if (jpegOffset >= 0 && jpegLength > 0 && jpegOffset + jpegLength <= bytes.length) found.push({ start: jpegOffset, length: jpegLength })
    if ((compression === 6 || compression === 7) && offsets.length) {
      let low = offsets[0]
      let high = offsets[0]
      let highIndex = 0
      for (let k = 1; k < offsets.length; k++) if (offsets[k] > high) { high = offsets[k]; highIndex = k }
      low = Math.min(low, high)
      const end = high + (counts[highIndex] || 0)
      if (low >= 0 && end > low && end <= bytes.length) found.push({ start: low, length: end - low })
    }
    const next = ifd + 2 + count * 12
    if (next + 4 <= bytes.length) { const follow = view.getUint32(next, le); if (follow) queue.push(follow) }
  }
  return found
}

function scanCandidates(bytes: Uint8Array, limit: number): Found | null {
  const end = Math.min(bytes.length, limit)
  let best: Found | null = null
  for (let i = 0; i + 4 < end; i++) {
    if (bytes[i] !== 0xff || bytes[i + 1] !== 0xd8 || bytes[i + 2] !== 0xff) continue
    const info = jpegInfo(bytes, i, bytes.length - i)
    if (!info) continue
    if (!best || info.width * info.height > best.width * best.height) best = { start: i, end: info.end, width: info.width, height: info.height }
    i = info.end - 1
  }
  return best
}

function largest(bytes: Uint8Array, candidates: Slice[]): Found | null {
  let best: Found | null = null
  for (const slice of candidates) {
    const info = jpegInfo(bytes, slice.start, slice.length)
    if (!info) continue
    if (!best || info.width * info.height > best.width * best.height) best = { start: slice.start, end: info.end, width: info.width, height: info.height }
  }
  return best
}

export async function embeddedJpeg(file: Blob): Promise<EmbeddedJpeg | null> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const match = largest(bytes, tiffCandidates(bytes)) || scanCandidates(bytes, bytes.length)
  if (!match) return null
  return { bytes: bytes.slice(match.start, match.end), width: match.width, height: match.height }
}
