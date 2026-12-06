// Envoi des fichiers de l'interface (base commune des applications IAM : la source est
// iam-erp/tools/socle, recopiée dans chaque application par sync.mjs ; ne pas modifier ici).
//
// Le premier chargement d'une application se joue ici : son JavaScript pèse autour d'un mégaoctet
// et partait tel quel sur le réseau. sendStatic() l'envoie compressé quand le navigateur l'accepte
// (brotli, sinon gzip), garde le résultat en mémoire pour les visites suivantes, et répond « 304 »
// à qui a déjà la bonne version (pages non mises en cache longue : index.html, pages des sites).
//
// - seuls les formats texte sont compressés (les images, polices et installateurs le sont déjà) ;
// - la première demande reçoit une compression rapide ; la plus serrée est calculée ensuite, en
//   arrière-plan et un fichier à la fois, pour ne jamais retarder une réponse ;
// - le cache suit la date et la taille du fichier : un déploiement est pris en compte tout seul ;
// - une demande partielle (Range), un fichier trop gros ou une erreur : envoi direct, comme avant.
//
// Les fichiers statiques ne contiennent ni secret ni donnée reprise de la demande : les compresser
// n'expose rien (les réponses de l'API, elles, ne passent pas par ici).

import { createReadStream, promises as fs, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname } from 'node:path'
import { brotliCompress, constants, gzip } from 'node:zlib'

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.map', '.txt', '.xml', '.webmanifest'])
/** En dessous, la compression ne fait rien gagner (un paquet suffit déjà). */
const MIN_BYTES = 1024
/** Au-delà, on ne charge pas le fichier en mémoire. */
const MAX_BYTES = 8 * 1024 * 1024
/** Mémoire totale gardée par le cache ; au-delà, les entrées les plus anciennes sortent. */
const BUDGET_BYTES = 48 * 1024 * 1024

type Encoding = 'br' | 'gzip'

interface Entry {
  mtimeMs: number
  size: number
  body: Buffer
  /** Compression la plus serrée déjà faite (sinon elle est en file d'attente). */
  best: boolean
}

const cache = new Map<string, Entry>()
const pending = new Map<string, Promise<Buffer>>()
let held = 0

/** Encodage accepté par le navigateur, brotli d'abord ; « q=0 » est un refus. */
export function acceptedEncoding(header: string | string[] | undefined): Encoding | null {
  const value = Array.isArray(header) ? header.join(',') : header
  if (!value) return null
  let br = false
  let gz = false
  for (const part of value.toLowerCase().split(',')) {
    const [name, ...params] = part.split(';').map((s) => s.trim())
    const q = params.find((p) => p.startsWith('q='))
    const wanted = !q || Number(q.slice(2)) > 0
    if (name === 'br') br = wanted
    else if (name === 'gzip' || name === 'x-gzip') gz = wanted
  }
  return br ? 'br' : gz ? 'gzip' : null
}

function compress(raw: Buffer, encoding: Encoding, best: boolean): Promise<Buffer> {
  return new Promise((ok, ko) => {
    const done = (err: Error | null, out: Buffer) => (err ? ko(err) : ok(out))
    if (encoding === 'gzip') return gzip(raw, { level: best ? 9 : 6 }, done)
    brotliCompress(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: best ? 11 : 5, [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }, done)
  })
}

function store(key: string, entry: Entry) {
  const old = cache.get(key)
  if (old) held -= old.body.length
  cache.delete(key)
  cache.set(key, entry)
  held += entry.body.length
  for (const [k, e] of cache) {
    if (held <= BUDGET_BYTES || k === key) break
    cache.delete(k)
    held -= e.body.length
  }
}

// Compression la plus serrée : un fichier à la fois, après les réponses
let upgrades: Promise<void> = Promise.resolve()
function upgradeLater(key: string, file: string, encoding: Encoding, mtimeMs: number, size: number) {
  upgrades = upgrades.then(async () => {
    try {
      const now = cache.get(key)
      if (!now || now.best || now.mtimeMs !== mtimeMs || now.size !== size) return
      const body = await compress(await fs.readFile(file), encoding, true)
      const still = cache.get(key)
      if (!still || still.best || still.mtimeMs !== mtimeMs || still.size !== size) return
      if (body.length < still.body.length) store(key, { mtimeMs, size, body, best: true })
      else still.best = true
    } catch {
      /* fichier remplacé pendant un déploiement : la version rapide suffit */
    }
  })
}

/** Attend la fin des compressions d'arrière-plan (tests). */
export function staticIdle(): Promise<void> {
  return upgrades
}

/** Vide le cache (tests). */
export function staticReset() {
  cache.clear()
  pending.clear()
  held = 0
}

async function compressed(file: string, encoding: Encoding, mtimeMs: number, size: number): Promise<Buffer> {
  const key = `${encoding}:${file}`
  const hit = cache.get(key)
  if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return hit.body
  const tag = `${key}:${mtimeMs}:${size}`
  let job = pending.get(tag)
  if (!job) {
    job = (async () => {
      const body = await compress(await fs.readFile(file), encoding, false)
      store(key, { mtimeMs, size, body, best: false })
      upgradeLater(key, file, encoding, mtimeMs, size)
      return body
    })().finally(() => pending.delete(tag))
    pending.set(tag, job)
  }
  return job
}

function vary(res: ServerResponse): string {
  const current = res.getHeader('Vary')
  const list = (Array.isArray(current) ? current.join(',') : String(current ?? '')).split(',').map((s) => s.trim()).filter(Boolean)
  if (!list.some((v) => v.toLowerCase() === 'accept-encoding')) list.push('Accept-Encoding')
  return list.join(', ')
}

/** Envoi direct ; une erreur de lecture (fichier remplacé pendant un déploiement) coupe la réponse au lieu de faire tomber le serveur. */
function plain(req: IncomingMessage, res: ServerResponse, file: string, status: number, headers: Record<string, string>) {
  res.writeHead(status, headers)
  if (req.method === 'HEAD') return void res.end()
  createReadStream(file).on('error', () => res.destroy()).pipe(res)
}

/**
 * Envoie `file` (qui existe) avec les en-têtes donnés. Ne lève jamais et sa promesse tient
 * toujours : en cas de souci, la réponse part sans compression ou est coupée. Les serveurs
 * l'appellent sans l'attendre ; un rejet ici ferait tomber le processus.
 */
export async function sendStatic(req: IncomingMessage, res: ServerResponse, file: string, headers: Record<string, string>, status = 200): Promise<void> {
  try {
    await deliver(req, res, file, headers, status)
  } catch {
    // En-tête refusé par Node, connexion déjà fermée… : on coupe, le visiteur rechargera
    if (!res.destroyed) res.destroy()
  }
}

async function deliver(req: IncomingMessage, res: ServerResponse, file: string, headers: Record<string, string>, status: number): Promise<void> {
  let mtimeMs = 0
  let size = 0
  try {
    const st = statSync(file)
    mtimeMs = st.mtimeMs
    size = st.size
  } catch {
    return plain(req, res, file, status, headers)
  }
  const textual = COMPRESSIBLE.has(extname(file).toLowerCase())
  const out: Record<string, string> = { ...headers }
  if (textual) out.Vary = vary(res)
  if (status === 200 && !req.headers.range) {
    const encoding = textual ? acceptedEncoding(req.headers['accept-encoding']) : null
    const squeeze = !!encoding && size >= MIN_BYTES && size <= MAX_BYTES
    // Même version que celle déjà gardée par le visiteur : rien à renvoyer
    const etag = `W/"${size.toString(36)}-${Math.round(mtimeMs).toString(36)}${squeeze ? '-' + encoding : ''}"`
    out.ETag = etag
    const seen = req.headers['if-none-match']
    if (seen && seen.split(',').some((t) => t.trim() === etag)) {
      delete out['Content-Length']
      res.writeHead(304, out)
      return void res.end()
    }
    if (squeeze) {
      try {
        const body = await compressed(file, encoding!, mtimeMs, size)
        if (res.headersSent || res.destroyed) return
        res.writeHead(status, { ...out, 'Content-Encoding': encoding!, 'Content-Length': String(body.length) })
        return void res.end(req.method === 'HEAD' ? undefined : body)
      } catch {
        if (res.headersSent || res.destroyed) return
      }
    }
  }
  plain(req, res, file, status, out)
}
