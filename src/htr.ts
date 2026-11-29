export type HtrStatus = { connected: boolean; username?: string }
export type HtrJob = { processId: number; status: string; text?: string; message?: string }
async function api(path: string, options?: RequestInit) {
  const headers = new Headers(options?.headers)
  headers.set('X-Aktenwerk', '1')
  const response = await fetch(`/api/htr/${path}`, { ...options, cache: 'no-store', headers })
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Handschriften-API fehlt auf dieser Website. Cloudflare Pages benötigt die HTR-Function.')
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `HTR-Anfrage fehlgeschlagen (HTTP ${response.status}).`)
  return data
}
export const htrStatus = (): Promise<HtrStatus> => api('status')
export const htrConnect = (username: string, password: string): Promise<HtrStatus> => api('connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })
export const htrDisconnect = (): Promise<HtrStatus> => api('disconnect', { method: 'POST' })
export const htrStart = (blob: Blob, modelId: number): Promise<HtrJob> => api(`jobs?model=${modelId}`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob })
export const htrJob = (id: number): Promise<HtrJob> => api(`jobs/${id}`)
