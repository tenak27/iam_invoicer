// Fichiers exportés (tableaux CSV pour Excel) vers les applications installées sur téléphone (base
// commune : source iam-erp/tools/socle, recopiée par sync.mjs). Dans l'application Android ou iPhone,
// un téléchargement direct n'aboutit pas : l'application confie le fichier au serveur, qui le garde
// 10 minutes derrière une adresse imprévisible, puis le navigateur du téléphone l'ouvre (enregistrer,
// partager, ouvrir dans Excel). Sur ordinateur et dans le navigateur, le fichier est enregistré
// directement, sans passer par ici.
//   POST /api/socle/export          { name, content } (compte connecté) → { url }
//   GET  /api/socle/export/<jeton>  le fichier, 10 minutes
import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

const TTL_MS = 10 * 60_000
/** Taille maximale d'un fichier exporté (texte). */
const MAX_BYTES = 8 * 1024 * 1024
/** Fichiers gardés en même temps au plus (les plus anciens partent d'abord). */
const MAX_FILES = 200
/** Mémoire occupée au plus par les fichiers gardés (un compte ne peut pas remplir celle du serveur). */
const MAX_TOTAL_BYTES = 64 * 1024 * 1024

interface Kept {
  name: string
  body: Buffer
  expires: number
  owner?: number
}

/** Fichiers gardés en même temps pour un même compte : un compte ne peut pas évincer ceux des autres. */
const MAX_PER_OWNER = 5

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** Fichiers texte acceptés : tableau pour Excel, données (fichier ENDOS de SANTÉ), document Word (CLOUD). */
const TYPES: Record<string, string> = { csv: 'text/csv; charset=utf-8', json: 'application/json; charset=utf-8', doc: 'application/msword' }

/** Nom de fichier sûr : lettres (accents compris), chiffres, espaces, tirets, points ; extension .csv, .json ou .doc (.csv sinon). */
export function exportName(raw: unknown): string {
  const s = String(raw ?? '')
  const ext = /\.(csv|json|doc)$/i.exec(s)?.[1].toLowerCase() ?? 'csv'
  const base = s
    .replace(/\.(csv|json|doc)$/i, '')
    .replace(/[^\p{L}\p{N} ._-]+/gu, '-')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 80)
  return `${base || 'export'}.${ext}`
}

export class ExportService {
  private files = new Map<string, Kept>()

  constructor(private resolveUser: (token: string) => Promise<{ id: number } | null | undefined>) {}

  /** Garde un fichier 10 minutes ; renvoie son adresse. */
  keep(name: string, content: string, owner?: number): string {
    const now = Date.now()
    for (const [k, f] of this.files) if (f.expires < now) this.files.delete(k)
    if (owner != null) {
      const mine = [...this.files].filter(([, f]) => f.owner === owner)
      for (const [k] of mine.slice(0, Math.max(0, mine.length - MAX_PER_OWNER + 1))) this.files.delete(k)
    }
    const body = Buffer.from(content, 'utf8')
    // Nombre et poids total bornés : les plus anciens partent d'abord
    let total = body.length
    for (const f of this.files.values()) total += f.body.length
    for (const [k, f] of this.files) {
      if (this.files.size < MAX_FILES && total <= MAX_TOTAL_BYTES) break
      total -= f.body.length
      this.files.delete(k)
    }
    const key = randomBytes(24).toString('base64url')
    this.files.set(key, { name: exportName(name), body, expires: now + TTL_MS, owner })
    return `/api/socle/export/${key}`
  }

  async handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
    if (path === '/api/socle/export' && req.method === 'POST') {
      const token = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1] ?? ''
      const user = token ? await this.resolveUser(token) : null
      if (!user) return json(res, 401, { ok: false, error: 'Session expirée, veuillez vous reconnecter.' }), true
      const chunks: Buffer[] = []
      let size = 0
      for await (const c of req) {
        size += (c as Buffer).length
        if (size > MAX_BYTES + 4096) return json(res, 413, { ok: false, error: 'Fichier trop volumineux : affinez la liste avant de l’exporter.' }), true
        chunks.push(c as Buffer)
      }
      let body: { name?: unknown; content?: unknown }
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      } catch {
        return json(res, 400, { ok: false, error: 'JSON invalide.' }), true
      }
      if (typeof body.content !== 'string' || !body.content) return json(res, 400, { ok: false, error: 'Rien à exporter.' }), true
      return json(res, 200, { ok: true, data: { url: this.keep(String(body.name ?? ''), body.content, user.id) } }), true
    }
    if (path.startsWith('/api/socle/export/') && (req.method === 'GET' || req.method === 'HEAD')) {
      const f = this.files.get(path.slice('/api/socle/export/'.length))
      if (!f || f.expires < Date.now()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end('Ce fichier n’est plus disponible : relancez l’export depuis l’application.')
        return true
      }
      const ext = f.name.slice(f.name.lastIndexOf('.') + 1)
      const ascii = f.name.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/"/g, '') || `export.${ext}`
      // Toujours en pièce jointe, type imposé (nosniff) : jamais affiché comme une page
      res.writeHead(200, {
        'Content-Type': TYPES[ext] ?? TYPES.csv,
        'Content-Length': f.body.length,
        'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      })
      res.end(req.method === 'HEAD' ? undefined : f.body)
      return true
    }
    return false
  }
}
