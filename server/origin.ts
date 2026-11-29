import type { IncomingMessage } from 'node:http'
import { appendFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const CUSTOM_HEADER = 'x-aktenwerk'

function header(req: IncomingMessage, name: string): string {
  const raw = req.headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  return String(value || '').split(',')[0].trim()
}

function hostname(host: string): string { return host.toLowerCase().replace(/:\d+$/, '') }

export function originDecision(req: IncomingMessage): { allowed: boolean; reason: string } {
  const origin = header(req, 'origin')
  if (!origin) return { allowed: true, reason: 'kein Origin-Header' }
  const site = header(req, 'sec-fetch-site').toLowerCase()
  if (site === 'cross-site') return { allowed: false, reason: `Sec-Fetch-Site cross-site, Origin ${origin}` }
  if (header(req, CUSTOM_HEADER) === '1') return { allowed: true, reason: `eigener Anfrage-Header ${CUSTOM_HEADER}` }
  if (site === 'same-origin' || site === 'none') return { allowed: true, reason: `Sec-Fetch-Site ${site}` }
  const host = (header(req, 'x-forwarded-host') || header(req, 'host') || '127.0.0.1').toLowerCase()
  let originHost = ''
  try { originHost = new URL(origin).host.toLowerCase() }
  catch { return { allowed: false, reason: `ungültiger Origin: ${origin}` } }
  if (originHost === host) return { allowed: true, reason: 'Origin und Host stimmen überein' }
  if (hostname(originHost) === hostname(host)) return { allowed: true, reason: `gleicher Hostname, Port ${originHost} statt ${host}` }
  return { allowed: false, reason: `Origin ${originHost} statt Host ${host}` }
}

function dataDirectory(): string {
  const base = process.env.AKTENWERK_DATA_DIR || path.join(process.cwd(), '.aktenwerk-data')
  return base === path.parse(base).root ? path.join(process.cwd(), '.aktenwerk-data') : base
}

function logOrigin(req: IncomingMessage, reason: string) {
  const line = `${new Date().toISOString()} ${req.method || 'GET'} ${req.url || '/'} ${reason} x-forwarded-host=${header(req, 'x-forwarded-host') || '-'}\n`
  try {
    const directory = dataDirectory()
    mkdirSync(directory, { recursive: true })
    const file = path.join(directory, 'origin.log')
    if (existsSync(file) && statSync(file).size > 200_000) writeFileSync(file, '')
    appendFileSync(file, line)
  } catch { /* Protokoll ist optional */ }
  console.warn(`[origin] abgelehnt: ${reason} (${req.method} ${req.url})`)
}

export function rejectOrigin(req: IncomingMessage): string | null {
  const decision = originDecision(req)
  if (decision.allowed) return null
  logOrigin(req, decision.reason)
  return `Fremde Herkunft nicht erlaubt (${decision.reason}).`
}
