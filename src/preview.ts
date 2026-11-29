import type { Asset } from './storage'
import { embeddedJpeg, isRawFile } from './raw'
import { remoteAssetUrl, remoteLoadAsset } from './remote'

export type Preview = { url: string; revoke: () => void }

const extracted = new Map<string, string>()

async function sourceBlob(asset: Asset, docId?: string): Promise<Blob> {
  if (asset.blob && asset.blob.size) return asset.blob
  if (docId) {
    const loaded = await remoteLoadAsset(docId, asset)
    if (loaded.missing || !loaded.blob?.size) throw new Error('Originaldatei fehlt auf dem Server.')
    return loaded.blob
  }
  if (asset.remoteUrl) {
    const response = await fetch(asset.remoteUrl, { cache: 'no-store' })
    if (!response.ok) throw new Error('Originaldatei fehlt auf dem Server.')
    return await response.blob()
  }
  throw new Error('Originaldatei fehlt auf dem Server.')
}

export async function assetPreview(asset: Asset, docId?: string): Promise<Preview> {
  if (asset.missing) throw new Error('Originaldatei fehlt auf dem Server.')
  if (isRawFile(asset)) {
    const key = `${asset.id}:${asset.size}`
    const cached = extracted.get(key)
    if (cached) return { url: cached, revoke: () => {} }
    const preview = await embeddedJpeg(await sourceBlob(asset, docId))
    if (!preview) throw new Error('Keine eingebettete Vorschau in dieser RAW-Datei.')
    const url = URL.createObjectURL(new Blob([preview.bytes as BlobPart], { type: 'image/jpeg' }))
    extracted.set(key, url)
    return { url, revoke: () => {} }
  }
  if (asset.remote && !(asset.blob && asset.blob.size)) {
    if (docId) return { url: remoteAssetUrl(docId, asset), revoke: () => {} }
    if (asset.remoteUrl) return { url: asset.remoteUrl, revoke: () => {} }
    throw new Error('Originaldatei fehlt auf dem Server.')
  }
  const url = URL.createObjectURL(asset.blob)
  return { url, revoke: () => URL.revokeObjectURL(url) }
}

export function assetDownload(asset: Asset, docId?: string): Preview {
  if (asset.remote && !(asset.blob && asset.blob.size)) {
    if (docId) return { url: remoteAssetUrl(docId, asset), revoke: () => {} }
    if (asset.remoteUrl) return { url: asset.remoteUrl, revoke: () => {} }
    return { url: '', revoke: () => {} }
  }
  const url = URL.createObjectURL(asset.blob)
  return { url, revoke: () => URL.revokeObjectURL(url) }
}
