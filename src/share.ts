import type { CandidateStatus } from './projects'

export type ShareSettings = {
  showNotes: boolean
  showCandidateNotes: boolean
  showProvenance: boolean
  showSources: boolean
  allowDownloads: boolean
}

export type ShareSummary = {
  id: string
  projectId: string
  label: string
  settings: ShareSettings
  createdAt: string
  expiresAt: string | null
  revokedAt: string | null
  passwordProtected: boolean
}

export type SharedCandidate = {
  code: string
  title: string
  kind: string
  status: CandidateStatus
  dateLabel?: string
  place?: string
  repository?: string
  reference?: string
  url?: string
  note?: string
  documentId: string
}

export type SharedNote = {
  id: string
  text: string
  shared: boolean
  createdAt: string
  updatedAt: string
}

export type SharedSource = {
  id: string
  code: string
  title: string
  kind: string
  year: string
  dateISO?: string
  dateLabel: string
  dateStatus: string
  reference: string
  source: string
  summary: string
  repository: string
  collection: string
  folio: string
  sourceUrl: string
  accessedAt: string
  citation: string
  assets?: Array<{ id: string; name: string; type: string; size: number }>
}

export type ShareView = {
  share: { label: string; createdAt: string; expiresAt: string | null }
  settings: ShareSettings
  project: { code: string; name: string; question: string; notes: SharedNote[]; createdAt: string; updatedAt: string; candidates: SharedCandidate[] }
  sources: SharedSource[]
  downloadKey?: string
  previewKey?: string
}

export type CreateShareInput = {
  projectId: string
  label: string
  password: string
  expiresAt: string | null
  settings: ShareSettings
}

export const SHARE_SETTING_LABELS: Array<{ key: keyof ShareSettings; label: string; hint: string }> = [
  { key: 'showNotes', label: 'Projektnotizen zeigen', hint: 'Notizen zum Vorgehen im Projekt' },
  { key: 'showCandidateNotes', label: 'Notizen der Kandidaten zeigen', hint: 'Warum eine Quelle in Frage kommt' },
  { key: 'showProvenance', label: 'Archiv und Signatur zeigen', hint: 'Aufbewahrungsort, Bestand und Fundstelle' },
  { key: 'showSources', label: 'Verknüpfte Quellen zeigen', hint: 'Metadaten der bereits erfassten Dokumente' },
  { key: 'allowDownloads', label: 'Originaldateien herunterladen', hint: 'Erlaubt den Download der verknüpften Dateien' },
]

async function api(url: string, options?: RequestInit): Promise<Response> {
  const headers = new Headers(options?.headers)
  headers.set('X-Aktenwerk', '1')
  const response = await fetch(url, { ...options, cache: 'no-store', headers })
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Der Aktenwerk-Server antwortet nicht mit der Freigabe-API.')
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { error?: string; passwordRequired?: boolean }
    throw Object.assign(new Error(data.error || `Freigabe-Anfrage fehlgeschlagen (HTTP ${response.status}).`), { status: response.status, passwordRequired: data.passwordRequired })
  }
  return response
}

export async function listProjectShares(projectId: string): Promise<ShareSummary[]> {
  const result = await (await api(`/api/archive/shares?${new URLSearchParams({ project: projectId })}`)).json() as { shares: ShareSummary[] }
  return result.shares
}

export async function createProjectShare(input: CreateShareInput): Promise<ShareSummary> {
  const result = await (await api('/api/archive/shares', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })).json() as { share: ShareSummary }
  return result.share
}

export async function deleteProjectShare(id: string): Promise<void> {
  await api(`/api/archive/shares?${new URLSearchParams({ id })}`, { method: 'DELETE' })
}

export async function openSharedProject(id: string, password = ''): Promise<ShareView> {
  return (await api(`/api/share/${encodeURIComponent(id)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) })).json()
}

export function shareUrl(id: string): string {
  return `${window.location.origin}/share/${id}`
}

export function sharedFileUrl(view: ShareView, token: string, source: SharedSource, assetId: string, name: string): string {
  return `/api/share/${encodeURIComponent(token)}/file?${new URLSearchParams({ doc: source.id, asset: assetId, name, key: view.downloadKey || '' })}`
}

export function sharedPreviewUrl(view: ShareView, token: string, source: SharedSource, assetId: string, name: string): string {
  return `/api/share/${encodeURIComponent(token)}/asset?${new URLSearchParams({ doc: source.id, asset: assetId, name, key: view.previewKey || '' })}`
}

export function expiryDate(days: string): string | null {
  if (!days || days === 'never') return null
  const date = new Date(Date.now() + Number(days) * 86400000)
  return date.toISOString()
}
