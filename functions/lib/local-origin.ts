type LocalOriginEnv = {
  AKTENWERK_API_ORIGIN?: string
  AKTENWERK_CF_ACCESS_CLIENT_ID?: string
  AKTENWERK_CF_ACCESS_CLIENT_SECRET?: string
}

export async function proxyToLocalApp(request: Request, env: LocalOriginEnv): Promise<Response | null> {
  if (!env.AKTENWERK_API_ORIGIN) return null
  try {
    const origin = new URL(env.AKTENWERK_API_ORIGIN)
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
      return Response.json({ error: 'AKTENWERK_API_ORIGIN muss eine HTTPS-Adresse ohne Pfad oder Zugangsdaten sein.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
    }
    if (Boolean(env.AKTENWERK_CF_ACCESS_CLIENT_ID) !== Boolean(env.AKTENWERK_CF_ACCESS_CLIENT_SECRET)) {
      return Response.json({ error: 'Beide Cloudflare-Access-Service-Token-Secrets müssen gemeinsam gesetzt sein.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
    }
    const incoming = new URL(request.url)
    const target = new URL(`${incoming.pathname}${incoming.search}`, origin)
    const headers = new Headers(request.headers)
    headers.delete('host')
    headers.delete('origin')
    if (env.AKTENWERK_CF_ACCESS_CLIENT_ID && env.AKTENWERK_CF_ACCESS_CLIENT_SECRET) {
      headers.set('CF-Access-Client-Id', env.AKTENWERK_CF_ACCESS_CLIENT_ID)
      headers.set('CF-Access-Client-Secret', env.AKTENWERK_CF_ACCESS_CLIENT_SECRET)
    }
    return await fetch(new Request(target, { method: request.method, headers, body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body, redirect: 'manual' }))
  } catch {
    return Response.json({ error: 'Der lokale Aktenwerk-Server ist über den Cloudflare-Tunnel nicht erreichbar.' }, { status: 502, headers: { 'Cache-Control': 'no-store' } })
  }
}
