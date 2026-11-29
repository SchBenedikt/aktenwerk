import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const caPath = path.join(projectRoot, '.aktenwerk-data', 'https', 'public', 'aktenwerk-local-ca.crt')
const caCertificate = await readFile(caPath)

const server = createServer((request, response) => {
  if (!['GET', 'HEAD'].includes(request.method || '') || new URL(request.url || '/', 'http://localhost').pathname !== '/aktenwerk-local-ca.crt') {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    response.end('Nicht gefunden.')
    return
  }
  response.writeHead(200, {
    'Content-Type': 'application/x-x509-ca-cert',
    'Content-Length': caCertificate.length,
    'Content-Disposition': 'attachment; filename="aktenwerk-local-ca.crt"',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(request.method === 'HEAD' ? undefined : caCertificate)
})

server.listen(4185, '0.0.0.0', () => {
  console.log('Lokales Stammzertifikat: http://192.168.178.162:4185/aktenwerk-local-ca.crt')
})
