import { proxyToLocalApp } from '../../lib/local-origin'
import { originRejection } from '../../lib/origin'

type Env = { AKTENWERK_API_ORIGIN?: string; AKTENWERK_CF_ACCESS_CLIENT_ID?: string; AKTENWERK_CF_ACCESS_CLIENT_SECRET?: string }

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
})

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const blocked = originRejection(request)
  if (blocked) return json({ error: blocked }, 403)
  const local = await proxyToLocalApp(request, env)
  if (local) return local
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Nicht gefunden.' }, 404)
  return json({ authenticated: true })
}
