// Serveur web IAM INVOICER : héberge l'API et l'application web sur un domaine
// (ex. https://facturation.iam.bf). Les postes Windows/macOS, les applications
// iOS/Android et les navigateurs s'y connectent et partagent les mêmes données.
//
// API (JSON) :
//   GET  /api/status                 version, configuration initiale requise, utilisateur courant
//   POST /api/login                  { username, password, device } → { token, user }
//   POST /api/setup                  première configuration → { token, user }
//   POST /api/logout
//   POST /api/call                   { name, args } → appel du routeur métier
//   GET  /api/document/:id?format=   HTML imprimable (export PDF des postes de bureau)
//   POST /api/print                  { id, format } → { url } lien d'impression à usage unique
//   GET  /print/:ticket              page imprimable (navigateur, mobile)
//   GET  /api/downloads              installateurs disponibles (site de présentation)
//   GET  /api/ios-manifest/:fichier  manifeste d'installation iPhone d'un .ipa signé
//   /api/socle/integrations, /api/v1/<appel>   clés d'API et webhooks de la société (integrations.ts)
//   POST /api/mcp                    serveur MCP pour les assistants, avec la même clé d'API (mcp.ts)
//   /api/socle/recovery…            « Mot de passe oublié ? » : code envoyé par la console d'IAM Technology (recovery.ts)
// Authentification : en-tête « Authorization: Bearer <jeton> ».

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createReadStream, existsSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import type { Db } from '../main/db'
import { printable, type PrintFormat } from '../main/printing'
import { call } from '../main/router'
import { login, needsSetup, setup } from '../main/services/auth'
import { AppError, type Ctx, type SessionUser } from '../main/services/context'
import { createToken, resolveToken, revokeToken } from '../main/services/tokens'
import { publicRequest, signRemote } from '../main/services/signatures'
import { documentHtml } from '../main/pdf'
import { DOC_TYPES, type DocType } from '@shared/domain'
import { formatMoney } from '@shared/format'
import { shopCatalogue, shopImage, shopOrder } from '../main/services/shop'
import { signPageHtml } from './signPage'
import { verifyPageHtml } from './verifyPage'
import { verifyDocument } from '../main/services/documents'
import { getSettings } from '../main/services/settings'
import { checkSeat } from '../main/services/licence'
import { iosManifest, listDownloads } from './downloads'
import { integrationsConfig } from './integrations'
import { IntegrationsService } from '../../tools/socle/server/integrations'
import { recoveryConfig } from './recovery'
import { RecoveryService } from '../../tools/socle/server/recovery'
import { clientIp as ipOf, contentSecurityPolicy, fileCsp, isPrivateAddress, Limiter, securityHeaders } from './security'

export interface ServerOptions {
  db: Db
  version: string
  /** Dossier de l'application web compilée (servie sous /app/, ou à la racine sans site). */
  webRoot?: string
  /** Site de présentation (racine du domaine). Absent : l'application est servie à la racine. */
  siteRoot?: string
  /** Fichiers d'installation proposés au téléchargement (/telechargements/). */
  downloadsDir?: string
  /** Origines autorisées pour CORS ; « * » par défaut (jetons, pas de cookies). */
  corsOrigin?: string
  /** Préfixe public de ce serveur (client hébergé : « /t/<client> ») pour les liens envoyés. */
  publicPath?: string
  /** Base d'une société cliente hébergée (pas celle de l'éditeur). */
  clientSpace?: boolean
  /** Code d'activation exigé à la première configuration (client hébergé). */
  setupCode?: () => Promise<string | null>
  /**
   * Sans code d'activation : code d'installation à usage unique (généré au démarrage, écrit dans le
   * journal du serveur), exigé quand la première configuration vient d'une adresse publique.
   */
  installCode?: string
  /** Serveur placé derrière un proxy (nginx, Caddy) : l'adresse du visiteur vient de X-Forwarded-For. */
  trustProxy?: boolean
  /** Requêtes d'API par minute et par adresse avant refus (3 000 par défaut). */
  ratePerMinute?: number
}

/** Code d'activation saisi : majuscules, sans espaces ni tirets superflus. */
const cleanCode = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
/** Comparaison des codes en temps constant. */
const sameCode = (given: unknown, expected: string) =>
  timingSafeEqual(createHash('sha256').update(cleanCode(given)).digest(), createHash('sha256').update(cleanCode(expected)).digest())

const MAX_BODY = 4 * 1024 * 1024
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  // Installateurs : le bon type permet à Android et macOS de proposer l'installation
  '.apk': 'application/vnd.android.package-archive',
  '.ipa': 'application/octet-stream',
  '.dmg': 'application/x-apple-diskimage',
  '.exe': 'application/vnd.microsoft.portable-executable',
  '.zip': 'application/zip'
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

/** Limite les essais de code (activation, installation, vérification) : 10 échecs par adresse IP et par quart d'heure. */
class LoginLimiter {
  private failures = new Limiter(10)
  check(ip: string) {
    if (this.failures.blocked(ip)) throw new HttpError(429, 'Trop de tentatives de connexion. Réessayez dans 15 minutes.')
  }
  fail(ip: string) {
    this.failures.hit(ip)
  }
  success(ip: string) {
    this.failures.reset(ip)
  }
}

export function createHandler(opts: ServerOptions) {
  const { db } = opts
  const setupLimiter = new LoginLimiter()
  const verifyLimiter = new LoginLimiter()
  // Boutique en ligne : 8 commandes par adresse et par quart d'heure
  const shopLimiter = new Limiter(8)
  // Connexion, échecs par quart d'heure : 10 par compte et par adresse (un collègue qui se trompe ne bloque
  // que lui-même) ; 100 par compte toutes adresses confondues (essais répartis : il faut des dizaines
  // d'adresses, pas une poignée, pour bloquer l'administrateur) ; 30 par adresse tous comptes confondus
  // (un même poste qui essaie un mot de passe sur de nombreux comptes)
  const pairLimiter = new Limiter(10)
  const accountLimiter = new Limiter(100)
  const ipLimiter = new Limiter(30)
  // Code d'installation à usage unique : effacé dès la société configurée
  let installCode = opts.installCode && cleanCode(opts.installCode) ? opts.installCode : null
  // Rafales : 3 000 requêtes d'API par minute et par adresse (un bureau entier derrière une même adresse passe)
  const flood = new Limiter(opts.ratePerMinute && opts.ratePerMinute > 0 ? opts.ratePerMinute : 3000, 60_000)
  // Liens d'impression à usage unique, valables 2 minutes.
  const tickets = new Map<string, { user: SessionUser; id: number; format: PrintFormat; duplicata?: boolean; origin: string; expires: number }>()
  // API et webhooks de la société (Paramètres → API et webhooks) : une clé appelle les mêmes fonctions que l'application
  const integrations = new IntegrationsService({
    db,
    app: 'IAM INVOICER',
    resolveUser: (t) => resolveToken(db, t),
    publicPath: opts.publicPath,
    version: opts.version,
    config: integrationsConfig(db, (user, name, args, req) => call({ db, user, origin: publicOrigin(req), token: null, client: opts.clientSpace === true }, name, args))
  })
  // « Mot de passe oublié ? » : code envoyé par la console d'IAM Technology (e-mail ou WhatsApp)
  const recovery = new RecoveryService({ db, app: 'IAM INVOICER', resolveUser: (t) => resolveToken(db, t), config: recoveryConfig(db) })

  async function readJson(req: IncomingMessage): Promise<any> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_BODY) throw new HttpError(413, 'Requête trop volumineuse.')
      chunks.push(chunk as Buffer)
    }
    if (size === 0) return {}
    let body: unknown
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      throw new HttpError(400, 'JSON invalide.')
    }
    // Toutes les routes lisent des champs nommés : « null », un texte ou une liste ne sont pas une demande
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'JSON invalide.')
    return body
  }

  function send(res: ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  const bearer = (req: IncomingMessage) => /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null
  const clientIp = (req: IncomingMessage) => ipOf(req, opts.trustProxy)

  /** Code exigé de ce visiteur pour la première configuration : activation (client hébergé, SETUP_CODE) ou installation. */
  async function expectedSetupCode(req: IncomingMessage): Promise<{ code: string; kind: 'activation' | 'installation' } | null> {
    const code = opts.setupCode ? await opts.setupCode() : null
    if (code) return { code, kind: 'activation' }
    // Depuis le poste lui-même ou le réseau local : pas de code ; depuis Internet : celui du journal du serveur
    if (installCode && !isPrivateAddress(clientIp(req))) return { code: installCode, kind: 'installation' }
    return null
  }

  /** Page HTML produite par le serveur : politique de contenu calculée sur ses propres scripts. */
  const sendHtml = (res: ServerResponse, html: string, frame: 'DENY' | 'SAMEORIGIN' = 'DENY') => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': frame, 'Content-Security-Policy': contentSecurityPolicy(html) })
    res.end(html)
  }

  async function session(req: IncomingMessage): Promise<SessionUser> {
    const user = await resolveToken(db, bearer(req))
    if (!user) throw new HttpError(401, 'Session expirée, veuillez vous reconnecter.')
    return user
  }

  async function api(req: IncomingMessage, res: ServerResponse, path: string, url: URL) {
    const method = req.method ?? 'GET'
    // Fichiers d'installation disponibles (site de présentation)
    if (method === 'GET' && path === '/api/downloads') {
      const files = await listDownloads(opts.downloadsDir)
      return send(res, 200, { ok: true, data: { version: opts.version, files } })
    }
    const manifest = /^\/api\/ios-manifest\/([^/]+)\.plist$/.exec(path)
    if (method === 'GET' && manifest) {
      let name: string
      try {
        name = decodeURIComponent(manifest[1])
      } catch {
        throw new HttpError(400, 'Adresse invalide.')
      }
      const file = (await listDownloads(opts.downloadsDir)).find((f) => f.name === name && f.kind === 'ipa' && f.signed)
      if (!file) throw new HttpError(404, 'Fichier introuvable.')
      const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
      if (!/^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) throw new HttpError(400, 'Hôte invalide.')
      const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim() === 'https' ? 'https' : 'http'
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-cache' })
      return res.end(iosManifest(`${proto}://${host}`, file, opts.version))
    }
    if (method === 'GET' && path === '/api/status') {
      const user = await resolveToken(db, bearer(req))
      const setupNeeded = await needsSetup(db)
      const setupCode = setupNeeded && !!(await expectedSetupCode(req))
      // Où ouvrir l'application web de cette base : sous /app/ quand le site occupe la racine
      const web = !opts.publicPath && opts.siteRoot && existsSync(join(opts.siteRoot, 'index.html')) ? '/app/' : '/'
      return send(res, 200, { ok: true, data: { app: 'IAM INVOICER', version: opts.version, needsSetup: setupNeeded, setupCode, user, web } })
    }
    // Identité affichée avant la connexion (écran d'accueil) : ce qui figure déjà sur les documents de la société
    if (method === 'GET' && path === '/api/brand') {
      const c = await getSettings(db)
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' })
      return res.end(JSON.stringify({ ok: true, data: { name: c.name, logo: c.logo, color: /^#[0-9a-fA-F]{6}$/.test(c.doc_color ?? '') ? c.doc_color : '', city: c.city } }))
    }
    if (method === 'POST' && path === '/api/login') {
      const ip = clientIp(req)
      if (ipLimiter.blocked(ip)) throw new HttpError(429, 'Trop de tentatives de connexion depuis cette adresse. Réessayez dans 15 minutes.')
      const body = await readJson(req)
      const account = 'u:' + String(body.username ?? '').trim().toLowerCase().slice(0, 80)
      const pair = `${account}|${ip}`
      if (pairLimiter.blocked(pair)) throw new HttpError(429, 'Trop de tentatives de connexion. Réessayez dans 15 minutes.')
      if (accountLimiter.blocked(account)) throw new HttpError(429, 'Trop de tentatives sur ce compte. Réessayez dans 15 minutes.')
      let user: SessionUser
      try {
        user = await login(db, body.username, body.password)
      } catch (e) {
        ipLimiter.hit(ip)
        pairLimiter.hit(pair)
        accountLimiter.hit(account)
        throw e
      }
      // Seuls les échecs de ce compte depuis cette adresse sont effacés : l'adresse garde ceux contre les
      // autres comptes (se connecter avec le sien ne rouvre pas les essais), le compte ceux venus d'ailleurs
      pairLimiter.reset(pair)
      // Licence au poste : un nouvel appareil n'entre que s'il reste une place
      const label = String(body.device ?? req.headers['user-agent'] ?? '')
      const deviceId = /^[A-Za-z0-9_-]{8,64}$/.test(String(body.device_id ?? '')) ? String(body.device_id) : null
      // Un administrateur entre toujours : c'est lui qui libère un poste quand ils sont tous pris
      if (user.role !== 'admin') await checkSeat(db, deviceId ?? (label.slice(0, 200) || 'inconnu'))
      const token = await createToken(db, user.id, label, deviceId)
      return send(res, 200, { ok: true, data: { token, user } })
    }
    if (method === 'POST' && path === '/api/setup') {
      const body = await readJson(req)
      // Client hébergé : seule la personne qui a reçu le code d'activation configure la société.
      // Serveur sans SETUP_CODE joint depuis Internet : seule celle qui lit le journal du serveur.
      const expected = (await needsSetup(db)) ? await expectedSetupCode(req) : null
      if (expected) {
        const ip = clientIp(req)
        setupLimiter.check(ip)
        if (!sameCode(body.setup_code, expected.code)) {
          setupLimiter.fail(ip)
          if (expected.kind === 'activation') throw new HttpError(403, body.setup_code ? "Code d'activation incorrect." : "Saisissez le code d'activation fourni avec votre accès.")
          throw new HttpError(403, body.setup_code ? "Code d'installation incorrect." : "Saisissez le code d'installation : il figure dans le journal du serveur (« Code d'installation : … »).")
        }
      }
      // Création du premier compte sous verrou (services/auth.ts) : deux demandes simultanées ne font jamais deux administrateurs
      const user = await setup({ db, user: null, client: opts.clientSpace === true }, body)
      installCode = null
      const token = await createToken(db, user.id, String(body.device ?? ''), /^[A-Za-z0-9_-]{8,64}$/.test(String(body.device_id ?? '')) ? String(body.device_id) : null)
      return send(res, 200, { ok: true, data: { token, user } })
    }
    if (method === 'POST' && path === '/api/logout') {
      const token = bearer(req)
      if (token) await revokeToken(db, token)
      return send(res, 200, { ok: true, data: true })
    }
    if (method === 'POST' && path === '/api/call') {
      const body = await readJson(req)
      const name = String(body.name ?? '')
      // Les appels publics (configuration initiale) passent sans jeton.
      const token = bearer(req)
      const user = await resolveToken(db, token)
      if (!user && name !== 'auth.needsSetup') throw new HttpError(401, 'Session expirée, veuillez vous reconnecter.')
      // Liens de signature : par défaut, l'adresse publique est celle par laquelle on joint ce serveur.
      if (name === 'signatures.request' && body.args && typeof body.args === 'object' && !Array.isArray(body.args) && !body.args.baseUrl) body.args.baseUrl = publicOrigin(req)
      // Hors ligne : une opération rejouée à la resynchronisation n'est exécutée qu'une fois.
      const opId = typeof body.opId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(body.opId) ? body.opId : null
      // L'opération est réservée AVANT d'être exécutée : deux envois simultanés ne l'exécutent pas deux fois
      if (opId && user) {
        const reserved = await db.query("INSERT INTO client_ops (op_id, user_id, name, result) VALUES ($1, $2, $3, '') ON CONFLICT (op_id) DO NOTHING RETURNING op_id", [opId, user.id, name])
        if (!reserved.length) {
          const done = await db.one<{ name: string; result: string; user_id: number }>('SELECT name, result, user_id FROM client_ops WHERE op_id = $1', [opId])
          if (!done || done.user_id !== user.id || done.name !== name) throw new HttpError(409, 'Identifiant d’opération déjà employé pour un autre appel.')
          if (!done.result) throw new HttpError(409, 'Cette opération est déjà en cours : réessayez dans un instant.')
          return send(res, 200, { ...JSON.parse(done.result), replayed: true })
        }
      }
      // Réservation levée si l'appel échoue : l'opération pourra être retentée
      const release = async () => {
        if (opId && user) await db.query("DELETE FROM client_ops WHERE op_id = $1 AND result = ''", [opId]).catch(() => [])
      }
      let result: Awaited<ReturnType<typeof call>>
      try {
        result = await call({ db, user, origin: publicOrigin(req), token, client: opts.clientSpace === true }, name, body.args)
      } catch (e) {
        await release()
        throw e
      }
      if (opId && user && result.ok) await db.query('UPDATE client_ops SET result = $2 WHERE op_id = $1', [opId, JSON.stringify(result)])
      else await release()
      // Webhooks : événement tiré de l'appel réussi (facture validée, paiement…)
      if (user && result.ok) integrations.after(user, name, body.args, result.data)
      return send(res, 200, result)
    }
    const docMatch = /^\/api\/document\/(\d+)$/.exec(path)
    if (method === 'GET' && docMatch) {
      const ctx: Ctx = { db, user: await session(req), origin: publicOrigin(req) }
      const format = url.searchParams.get('format') === 'ticket' ? 'ticket' : 'a4'
      return send(res, 200, { ok: true, data: await printable(ctx, Number(docMatch[1]), format, url.searchParams.get('pdf') === '1', { duplicata: url.searchParams.get('duplicata') === '1' }) })
    }
    if (method === 'POST' && path === '/api/print') {
      const user = await session(req)
      const body = await readJson(req)
      const id = Number(body.id)
      const format: PrintFormat = body.format === 'ticket' ? 'ticket' : 'a4'
      await printable({ db, user, origin: publicOrigin(req) }, id, format, false) // vérifie les droits avant d'émettre le lien
      const ticket = randomBytes(24).toString('base64url')
      const now = Date.now()
      for (const [k, t] of tickets) if (t.expires < now) tickets.delete(k)
      tickets.set(ticket, { user, id, format, duplicata: body.duplicata === true, origin: publicOrigin(req), expires: now + 120_000 })
      return send(res, 200, { ok: true, data: { url: `/print/${ticket}` } })
    }
    // Boutique en ligne (services/shop.ts) : catalogue des articles publiés, photos, commande sans compte
    if (method === 'GET' && path === '/api/public/shop') {
      // Lu avant d'écrire l'en-tête : une panne de lecture donne une erreur, pas une réponse vide
      const catalogue = JSON.stringify({ ok: true, data: await shopCatalogue(db) })
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' })
      return res.end(catalogue)
    }
    const shopImg = /^\/api\/public\/shop\/image\/(\d{1,9})$/.exec(path)
    if (method === 'GET' && shopImg) {
      const img = await shopImage(db, Number(shopImg[1]))
      if (!img) throw new HttpError(404, 'Image introuvable.')
      // Affichée sur le site de la société (autre domaine)
      res.writeHead(200, { 'Content-Type': img.type, 'Content-Length': String(img.body.length), 'Cache-Control': 'public, max-age=300', 'Cross-Origin-Resource-Policy': 'cross-origin' })
      return res.end(img.body)
    }
    if (method === 'POST' && path === '/api/public/shop/order') {
      const ip = clientIp(req)
      if (shopLimiter.blocked(ip)) throw new HttpError(429, 'Trop de commandes depuis cette connexion. Réessayez dans 15 minutes ou appelez-nous.')
      const body = await readJson(req)
      // Champ invisible rempli par les robots : on répond comme si la commande était passée
      if (body.website) return send(res, 200, { ok: true, data: { order: 'B-00000', total: 0, currency: '', payment: '', phone: '' } })
      shopLimiter.hit(ip)
      return send(res, 200, { ok: true, data: await shopOrder(db, body) })
    }
    const signMatch = /^\/api\/public\/sign\/([A-Za-z0-9_-]{20,})$/.exec(path)
    if (method === 'POST' && signMatch) {
      const body = await readJson(req)
      await signRemote(db, signMatch[1], { name: body.name, image: body.image, ip: clientIp(req), device: String(req.headers['user-agent'] ?? '') })
      return send(res, 200, { ok: true, data: true })
    }
    throw new HttpError(404, 'Ressource inconnue.')
  }

  function publicOrigin(req: IncomingMessage): string {
    const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https' ? 'https' : 'http'
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
    // Un en-tête d'hôte fantaisiste ne doit pas finir imprimé sur un document
    if (!/^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) return ''
    return `${proto}://${host}${opts.publicPath ?? ''}`
  }

  /** Vérification publique d'un document par son code d'authenticité (QR code). */
  async function verifyPage(req: IncomingMessage, res: ServerResponse, asked: string) {
    const ip = clientIp(req)
    verifyLimiter.check(ip)
    const doc = asked ? await verifyDocument(db, asked) : null
    // Codes inconnus comptés : on ne devine pas un code par essais successifs
    if (asked && !doc) verifyLimiter.fail(ip)
    sendHtml(res, verifyPageHtml({ company: await getSettings(db), doc, asked: asked.slice(0, 40), action: `${opts.publicPath ?? ''}/verify` }))
  }

  async function signPage(res: ServerResponse, token: string) {
    let page: string
    try {
      const { req, doc, company } = await publicRequest(db, token)
      const state = req.status === 'signe' ? 'signed' : req.status !== 'en_attente' || !req.active ? 'expired' : 'ok'
      const info = DOC_TYPES[doc.type as DocType]
      page = signPageHtml({
        company,
        doc: { ...doc, typeLabel: info.label, amount: formatMoney(doc.total_ttc, company.currency) },
        docHtml: documentHtml(doc, company, false),
        state,
        token
      })
    } catch (e) {
      if (!(e instanceof AppError)) throw e
      throw new HttpError(404, e.message)
    }
    sendHtml(res, page)
  }

  async function printPage(res: ServerResponse, ticket: string) {
    const t = tickets.get(ticket)
    tickets.delete(ticket)
    if (!t || t.expires < Date.now()) throw new HttpError(410, "Ce lien d'impression a expiré. Relancez l'impression depuis l'application.")
    const p = await printable({ db, user: t.user, origin: t.origin }, t.id, t.format, false, { duplicata: !!t.duplicata })
    // Téléphone : la feuille entière à l'écran (sans ce réglage, la page était mise en page sur 980 px
    // puis réduite), et un bouton pour relancer l'impression ou l'enregistrement en PDF
    const head = '<meta name="viewport" content="width=820"><style>@media screen{.print-bar{position:sticky;top:8px;z-index:9;display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin:0 0 18px;padding:10px 12px;border-radius:12px;background:#0f172a;color:#e2e8f0;font:13px/1.35 "Segoe UI",Arial,sans-serif;box-shadow:0 10px 24px -12px rgba(15,23,42,.6)}.print-bar button{flex:none;min-height:40px;padding:0 16px;border:0;border-radius:999px;background:#fff;color:#0f172a;font:600 14px "Segoe UI",Arial,sans-serif;cursor:pointer}}@media print{.print-bar{display:none!important}}</style>'
    const bar = '<div class="print-bar" role="toolbar" aria-label="Impression"><button type="button" id="print-now">Imprimer ou enregistrer en PDF</button><span>Sur téléphone, choisissez « Enregistrer au format PDF » comme imprimante.</span></div>'
    const auto = '<script>document.getElementById("print-now").addEventListener("click",function(){window.print()});window.addEventListener("load",function(){setTimeout(function(){window.print()},300)})</script>'
    const page = p.html.replace('</head>', `${head}</head>`).replace(/<body([^>]*)>/, `<body$1>${bar}`).replace('</body>', `${auto}</body>`)
    sendHtml(res, page, 'SAMEORIGIN')
  }

  function serveStatic(req: IncomingMessage, res: ServerResponse, path: string, base = opts.webRoot, spa = true, download = false) {
    if (!base) throw new HttpError(404, 'Application web non installée sur ce serveur.')
    const root = resolve(base)
    let decoded: string
    try {
      decoded = decodeURIComponent(path)
    } catch {
      throw new HttpError(400, 'Adresse invalide.')
    }
    let file = normalize(join(root, decoded))
    // Le fichier doit être DANS le dossier web (et pas dans un dossier voisin au nom proche).
    if (file !== root && !file.startsWith(root + sep)) throw new HttpError(403, 'Accès refusé.')
    // Un dossier (ou la racine) rend sa page index.html.
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (!existsSync(file)) {
      // Application monopage : toute route inconnue rend l'index (le routage se fait côté client).
      if (spa) file = join(root, 'index.html')
      // Site de présentation : une adresse inconnue est une vraie erreur 404 (pas un repli silencieux).
      else return serve404(req, res, root)
    }
    if (!existsSync(file)) throw new HttpError(404, 'Page introuvable.')
    const ext = extname(file)
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      // Les fichiers compilés portent une empreinte dans leur nom : cache long, sauf les pages et les installateurs.
      'Cache-Control': ext === '.html' || download ? 'no-cache' : 'public, max-age=31536000, immutable',
      ...(ext === '.html' ? { 'Content-Security-Policy': fileCsp(file) } : {}),
      ...(download ? { 'Content-Disposition': `attachment; filename="${encodeURIComponent(file.split(sep).pop()!)}"`, 'Content-Length': String(statSync(file).size) } : {})
    })
    if (req.method === 'HEAD') return res.end()
    createReadStream(file).pipe(res)
  }

  /** Vraie page 404 d'un site : sa page 404.html si elle existe, sinon une page minimale ; statut 404. */
  function serve404(req: IncomingMessage, res: ServerResponse, root: string) {
    const page = join(root, '404.html')
    if (existsSync(page) && statSync(page).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Content-Security-Policy': fileCsp(page) })
      if (req.method === 'HEAD') return res.end()
      return createReadStream(page).pipe(res)
    }
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' })
    if (req.method === 'HEAD') return res.end()
    res.end('<!doctype html><html lang="fr"><meta charset="utf-8"><title>Page introuvable</title><body style="font-family:system-ui,sans-serif;text-align:center;padding:14vh 24px;color:#1e293b"><h1 style="font-size:3rem;margin:0">404</h1><p>Cette page est introuvable.</p><p><a href="/" style="color:#2563eb">Retour à l’accueil</a></p></body></html>')
  }

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = url.pathname
    securityHeaders(req, res)
    if (path.startsWith('/api/')) {
      if (flood.hit(clientIp(req))) {
        res.setHeader('Retry-After', '60')
        return send(res, 429, { ok: false, error: 'Trop de requêtes. Patientez une minute.' })
      }
      res.setHeader('Access-Control-Allow-Origin', opts.corsOrigin ?? '*')
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      res.setHeader('Access-Control-Max-Age', '86400')
    }
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        return res.end()
      }
      if (path === '/health') {
        res.writeHead(200, { 'Content-Type': 'text/plain' })
        return res.end('ok')
      }
      if (await integrations.handle(req, res, path)) return
      if (await recovery.handle(req, res, path, clientIp(req))) return
      if (path.startsWith('/api/')) return await api(req, res, path, url)
      if (path.startsWith('/print/')) return await printPage(res, path.slice('/print/'.length))
      if (/^\/sign\/[A-Za-z0-9_-]{20,}$/.test(path)) return await signPage(res, path.slice('/sign/'.length))
      const verify = /^\/verify(?:\/([A-Za-z0-9-]{1,40}))?\/?$/.exec(path)
      if (verify && (req.method === 'GET' || req.method === 'HEAD')) return await verifyPage(req, res, verify[1] ?? url.searchParams.get('code') ?? '')
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Méthode non autorisée.')
      // Fichiers d'installation
      if (path.startsWith('/telechargements/')) return serveStatic(req, res, path.slice('/telechargements'.length), opts.downloadsDir, false, true)
      const site = opts.siteRoot && existsSync(join(opts.siteRoot, 'index.html')) ? opts.siteRoot : null
      if (!site) return serveStatic(req, res, path)
      // Site de présentation à la racine, application sous /app/
      if (path === '/app') {
        res.writeHead(301, { Location: '/app/' + url.search })
        return res.end()
      }
      if (path.startsWith('/app/')) return serveStatic(req, res, path.slice('/app'.length))
      // Site de présentation : pas une application monopage → une adresse inconnue renvoie une vraie 404.
      return serveStatic(req, res, path, site, false)
    } catch (e) {
      if (res.headersSent) return res.end()
      // Requête refusée avant d'être lue en entier : la connexion n'est pas réutilisée
      if (e instanceof HttpError && e.status === 413) res.setHeader('Connection', 'close')
      if (e instanceof HttpError) return send(res, e.status, { ok: false, error: e.message })
      if (e instanceof AppError) return send(res, 200, { ok: false, error: e.message })
      console.error(`[${req.method} ${path}]`, e)
      return send(res, 500, { ok: false, error: 'Erreur interne du serveur.' })
    }
  }
}
