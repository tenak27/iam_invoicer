import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { acceptedEncoding, sendStatic, staticIdle, staticReset } from '../tools/socle/server/static'

// Envoi des fichiers de l'interface (base commune) : compression, cache et « 304 ».

const dir = mkdtempSync(join(tmpdir(), 'iam-static-'))
const js = join(dir, 'index-abc123.js')
const html = join(dir, 'index.html')
const small = join(dir, 'petit.js')
const png = join(dir, 'image.png')
const SOURCE = Array.from({ length: 4000 }, (_, i) => `export const valeur${i} = "facture ${i} — Ouagadougou";`).join('\n')

let server: Server
let port = 0
/** Rejet de sendStatic vu par le serveur d'essai (il ne doit jamais y en avoir). */
let rejected: unknown = null

interface Reply {
  status: number
  headers: IncomingHttpHeaders
  body: Buffer
}

function get(path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<Reply> {
  return new Promise((ok, ko) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.on('error', ko)
    req.end()
  })
}

beforeAll(async () => {
  writeFileSync(js, SOURCE)
  writeFileSync(html, `<!doctype html><title>IAM</title><div id="root"></div>${'<!-- remplissage -->'.repeat(120)}`)
  writeFileSync(small, 'export const a = 1')
  writeFileSync(png, Buffer.alloc(6000, 7))
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    const file = join(dir, url.pathname.slice(1))
    if (url.searchParams.has('vary')) res.setHeader('Vary', 'Origin')
    const isHtml = file.endsWith('.html')
    // « ?invalide » : un en-tête que Node refuse d'écrire (saut de ligne)
    const extra: Record<string, string> = url.searchParams.has('invalide') ? { 'X-Etiquette': `ligne${String.fromCharCode(10)}coupée` } : {}
    sendStatic(req, res, file, { 'Content-Type': isHtml ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8', 'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=31536000, immutable', ...extra }, url.searchParams.has('introuvable') ? 404 : 200).catch((e) => {
      rejected = e
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  port = (server.address() as { port: number }).port
})

afterAll(async () => {
  await staticIdle()
  server.closeAllConnections()
  await new Promise((r) => server.close(r))
})

beforeEach(async () => {
  await staticIdle()
  staticReset()
  rejected = null
})

describe('Choix de l’encodage', () => {
  it('brotli d’abord, gzip sinon, rien si le navigateur n’en veut pas', () => {
    expect(acceptedEncoding('gzip, deflate, br, zstd')).toBe('br')
    expect(acceptedEncoding('gzip, deflate')).toBe('gzip')
    expect(acceptedEncoding('GZIP;q=0.8, BR;q=1')).toBe('br')
    expect(acceptedEncoding('br;q=0, gzip')).toBe('gzip')
    expect(acceptedEncoding('br;q=0, gzip;q=0')).toBeNull()
    expect(acceptedEncoding('identity')).toBeNull()
    expect(acceptedEncoding(undefined)).toBeNull()
    expect(acceptedEncoding(['gzip', 'br'])).toBe('br')
  })
})

describe('Fichiers de l’interface : compressés quand le navigateur l’accepte', () => {
  it('brotli : contenu intact, taille annoncée exacte, bien plus léger', async () => {
    const r = await get('/index-abc123.js', { 'Accept-Encoding': 'gzip, deflate, br' })
    expect(r.status).toBe(200)
    expect(r.headers['content-encoding']).toBe('br')
    expect(r.headers.vary).toBe('Accept-Encoding')
    expect(r.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(Number(r.headers['content-length'])).toBe(r.body.length)
    expect(brotliDecompressSync(r.body).toString()).toBe(SOURCE)
    expect(r.body.length).toBeLessThan(Buffer.byteLength(SOURCE) / 4)
  })

  it('gzip pour qui ne connaît pas brotli, tel quel pour qui ne veut rien', async () => {
    const gz = await get('/index-abc123.js', { 'Accept-Encoding': 'gzip' })
    expect(gz.headers['content-encoding']).toBe('gzip')
    expect(gunzipSync(gz.body).toString()).toBe(SOURCE)
    const raw = await get('/index-abc123.js')
    expect(raw.headers['content-encoding']).toBeUndefined()
    expect(raw.headers.vary).toBe('Accept-Encoding')
    expect(raw.body.toString()).toBe(SOURCE)
    const refused = await get('/index-abc123.js', { 'Accept-Encoding': 'br;q=0, gzip;q=0' })
    expect(refused.headers['content-encoding']).toBeUndefined()
    expect(refused.body.toString()).toBe(SOURCE)
  })

  it('petit fichier ou image : envoyés tels quels', async () => {
    const s = await get('/petit.js', { 'Accept-Encoding': 'br' })
    expect(s.headers['content-encoding']).toBeUndefined()
    expect(s.body.toString()).toBe('export const a = 1')
    const p = await get('/image.png', { 'Accept-Encoding': 'br, gzip' })
    expect(p.headers['content-encoding']).toBeUndefined()
    expect(p.headers.vary).toBeUndefined()
    expect(p.body.length).toBe(6000)
  })

  it('HEAD : les en-têtes de la version compressée, sans corps', async () => {
    const r = await get('/index-abc123.js', { 'Accept-Encoding': 'br' }, 'HEAD')
    expect(r.status).toBe(200)
    expect(r.headers['content-encoding']).toBe('br')
    expect(Number(r.headers['content-length'])).toBeGreaterThan(100)
    expect(r.body.length).toBe(0)
  })

  it('demande partielle (Range) : pas de compression', async () => {
    const r = await get('/index-abc123.js', { 'Accept-Encoding': 'br', Range: 'bytes=0-99' })
    expect(r.headers['content-encoding']).toBeUndefined()
    expect(r.body.toString()).toBe(SOURCE)
  })

  it('un en-tête Vary déjà posé est complété, pas remplacé', async () => {
    const r = await get('/index-abc123.js?vary=1', { 'Accept-Encoding': 'br' })
    expect(r.headers.vary).toBe('Origin, Accept-Encoding')
  })

  it('page d’erreur (statut 404) : envoyée telle quelle, sans validation de cache', async () => {
    const r = await get('/index.html?introuvable=1', { 'Accept-Encoding': 'br' })
    expect(r.status).toBe(404)
    expect(r.headers.etag).toBeUndefined()
    expect(r.headers['content-encoding']).toBeUndefined()
    expect(r.body.toString()).toContain('id="root"')
  })
})

describe('Cache et nouvelle version', () => {
  it('la seconde demande rend les mêmes octets, puis la compression serrée prend le relais sans rien casser', async () => {
    const first = await get('/index-abc123.js', { 'Accept-Encoding': 'br' })
    const second = await get('/index-abc123.js', { 'Accept-Encoding': 'br' })
    expect(second.body.equals(first.body)).toBe(true)
    await staticIdle()
    const best = await get('/index-abc123.js', { 'Accept-Encoding': 'br' })
    expect(best.body.length).toBeLessThanOrEqual(first.body.length)
    expect(Number(best.headers['content-length'])).toBe(best.body.length)
    expect(brotliDecompressSync(best.body).toString()).toBe(SOURCE)
  })

  it('demandes simultanées : une seule compression, toutes servies', async () => {
    const all = await Promise.all(Array.from({ length: 8 }, () => get('/index-abc123.js', { 'Accept-Encoding': 'br' })))
    for (const r of all) expect(brotliDecompressSync(r.body).toString()).toBe(SOURCE)
  })

  it('page déjà à jour chez le visiteur : « 304 » sans corps ; fichier remplacé : nouvelle version', async () => {
    const first = await get('/index.html', { 'Accept-Encoding': 'br' })
    expect(first.status).toBe(200)
    expect(first.headers['cache-control']).toBe('no-cache')
    const etag = String(first.headers.etag)
    expect(etag).toMatch(/^W\/"/)
    const again = await get('/index.html', { 'Accept-Encoding': 'br', 'If-None-Match': etag })
    expect(again.status).toBe(304)
    expect(again.body.length).toBe(0)
    expect(again.headers.etag).toBe(etag)
    expect(again.headers['cache-control']).toBe('no-cache')
    // Autre encodage : autre représentation, donc pas de 304
    expect((await get('/index.html', { 'Accept-Encoding': 'gzip', 'If-None-Match': etag })).status).toBe(200)

    writeFileSync(html, '<!doctype html><title>IAM version 2</title><div id="root"></div>' + '<!-- nouvelle version -->'.repeat(150))
    utimesSync(html, new Date(), new Date(Date.now() + 5000))
    const next = await get('/index.html', { 'Accept-Encoding': 'br', 'If-None-Match': etag })
    expect(next.status).toBe(200)
    expect(brotliDecompressSync(next.body).toString()).toContain('IAM version 2')
    expect(next.headers.etag).not.toBe(etag)
  })
})

describe('Ne lève jamais', () => {
  it('en-tête refusé par Node : la réponse est coupée, la promesse tient et le serveur continue', async () => {
    // Envoi direct (image), puis envoi compressé (JavaScript) : les deux chemins écrivent des en-têtes
    await expect(get('/image.png?invalide=1')).rejects.toThrow()
    await expect(get('/index-abc123.js?invalide=1', { 'Accept-Encoding': 'br' })).rejects.toThrow()
    expect(rejected).toBeNull()
    const after = await get('/petit.js')
    expect(after.status).toBe(200)
    expect(after.body.toString()).toBe('export const a = 1')
  })
})
