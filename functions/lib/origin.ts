type Decision = { allowed: boolean; reason: string }

function header(request: Request, name: string): string {
  return (request.headers.get(name) || '').split(',')[0].trim()
}

function hostname(host: string): string { return host.toLowerCase().replace(/:\d+$/, '') }

export function originDecision(request: Request): Decision {
  const origin = header(request, 'origin')
  if (!origin) return { allowed: true, reason: 'kein Origin-Header' }
  const site = header(request, 'sec-fetch-site').toLowerCase()
  if (site === 'cross-site') return { allowed: false, reason: `Sec-Fetch-Site cross-site, Origin ${origin}` }
  if (header(request, 'x-aktenwerk') === '1') return { allowed: true, reason: 'eigener Anfrage-Header x-aktenwerk' }
  if (site === 'same-origin' || site === 'none') return { allowed: true, reason: `Sec-Fetch-Site ${site}` }
  const host = (header(request, 'x-forwarded-host') || new URL(request.url).host).toLowerCase()
  let originHost = ''
  try { originHost = new URL(origin).host.toLowerCase() }
  catch { return { allowed: false, reason: `ungültiger Origin: ${origin}` } }
  if (originHost === host) return { allowed: true, reason: 'Origin und Host stimmen überein' }
  if (hostname(originHost) === hostname(host)) return { allowed: true, reason: `gleicher Hostname, Port ${originHost} statt ${host}` }
  return { allowed: false, reason: `Origin ${originHost} statt Host ${host}` }
}

export function originRejection(request: Request): string | null {
  const decision = originDecision(request)
  if (decision.allowed) return null
  console.warn(`[origin] abgelehnt: ${decision.reason}`)
  return `Fremde Herkunft nicht erlaubt (${decision.reason}).`
}
