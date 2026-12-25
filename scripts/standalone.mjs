import http from 'node:http'
import { createReadStream, realpathSync, statSync } from 'node:fs'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = resolve('www')
const HOST = process.env.HOST || '127.0.0.1'
const PORT = Number.parseInt(process.env.PORT || '4333', 10)

const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8'
}

const inside = (root, candidate) => {
  const distance = relative(root, candidate)
  return !isAbsolute(distance) && distance !== '..' && !distance.startsWith(`..${sep}`)
}

/** Resolve only existing regular files inside the actual static root. URL
 * decoding failures and symlink escape attempts are ordinary missing assets. */
export const standaloneAsset = (root, urlPath) => {
  try {
    const actualRoot = realpathSync(root)
    const decoded = decodeURIComponent(urlPath.split(/[?#]/, 1)[0])
    if (!decoded.startsWith('/') || decoded.includes('\\') || /[\x00-\x1f\x7f]/.test(decoded) || decoded.split('/').includes('..')) return null
    let filePath = realpathSync(resolve(actualRoot, `.${decoded}`))
    if (!inside(actualRoot, filePath)) return null
    if (statSync(filePath).isDirectory()) filePath = realpathSync(resolve(filePath, 'index.html'))
    if (!inside(actualRoot, filePath)) return null
    const stat = statSync(filePath)
    return stat.isFile() ? { filePath, size: stat.size } : null
  } catch { return null }
}

const replyNotFound = (res) => {
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
  res.end('Not Found')
}

export const createStandaloneServer = (root = ROOT) => http.createServer((req, res) => {
  if (!req.url || (req.method !== 'GET' && req.method !== 'HEAD')) {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Method Not Allowed')
    return
  }
  const asset = standaloneAsset(root, req.url)
  if (!asset) { replyNotFound(res); return }
  const { filePath, size } = asset

  const contentType = MIME[extname(filePath)] || 'application/octet-stream'
  res.writeHead(200, {
    'cache-control': 'no-cache',
    'content-length': String(size),
    'content-type': contentType
  })

  if (req.method === 'HEAD') {
    res.end()
    return
  }

  const stream = createReadStream(filePath)
  stream.on('error', () => res.destroy())
  res.on('close', () => stream.destroy())
  stream.pipe(res)
})

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const server = createStandaloneServer()
  server.listen(PORT, HOST, () => {
    console.log('[cadle] standalone server running')
    console.log(`[cadle] local: http://${HOST}:${PORT}`)
    console.log('[cadle] stop with Ctrl+C')
  })
}
