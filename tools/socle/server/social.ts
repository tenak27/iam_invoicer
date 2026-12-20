// Connexion et inscription avec Google, Facebook ou Microsoft (Hotmail, Outlook, Live) — base commune des
// applications IAM : source iam-erp/tools/socle, recopiée par sync.mjs ; ne pas modifier ici.
//
// Chaque fournisseur n'apparaît que si ses deux clés sont posées dans l'environnement du serveur :
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET          console.cloud.google.com (identifiants OAuth « Application Web »)
//   FACEBOOK_APP_ID, FACEBOOK_APP_SECRET            developers.facebook.com (produit « Facebook Login »)
//   MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET    portal.azure.com (inscription d'application, comptes Microsoft personnels)
// Adresse de retour à déclarer chez le fournisseur : <PUBLIC_URL>/api/socle/social/<google|facebook|microsoft>/retour
//
// Déroulé (navigateur seulement : Google refuse les fenêtres intégrées des applications installées) :
//   1. GET /api/socle/social                    fournisseurs prêts { providers: ['google', …], signup }
//   2. GET /api/socle/social/<p>/start?back=…   état aléatoire (base + cookie du navigateur, PKCE) → page du fournisseur
//   3. GET /api/socle/social/<p>/retour         code échangé côté serveur, profil lu (e-mail vérifié exigé), puis :
//        compte déjà relié → connexion ; sinon compte réel du même e-mail → relié et connecté ;
//        sinon, inscription ouverte → compte (et espace) créé par l'application ; sinon refus lisible.
//      Retour à l'application avec ?social=<code à usage unique, 2 minutes> (jamais la session dans l'adresse).
//   4. POST /api/socle/social/echange { code } → { token } : session ouverte par l'application.
// Jamais pour un compte de démonstration (c'est l'application qui exclut ces comptes de findByEmail).

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { SocleDb } from './notify'

export type SocialProvider = 'google' | 'facebook' | 'microsoft'

export interface SocialProfile {
  provider: SocialProvider
  /** Identifiant du compte chez le fournisseur (stable). */
  subject: string
  /** E-mail vérifié par le fournisseur, en minuscules. */
  email: string
  name: string
}

export interface SocialConfig {
  /** Compte actif et réel (jamais de démonstration) portant cet e-mail ; null s'il n'y en a aucun ou plusieurs. */
  findByEmail: (email: string) => Promise<number | null | undefined>
  /** Compte encore actif (pour un lien déjà enregistré). */
  active: (userId: number) => Promise<boolean>
  /** Crée le compte (et son espace) ; absent ou renvoie null quand l'inscription libre est fermée. */
  signup?: (profile: SocialProfile) => Promise<number | null | undefined>
  /** Ouvre une session de l'application pour ce compte. */
  token: (userId: number, device: string) => Promise<string>
  /** Journal d'activité de l'application. */
  log?: (userId: number, details: string) => Promise<void>
  /** Adresse de l'interface dans le serveur (« /app/ » par défaut, « / » quand l'application est à la racine). */
  appPath?: string
}

const TABLES = [
  `CREATE TABLE IF NOT EXISTS socle_social_links (
    provider TEXT NOT NULL,
    subject TEXT NOT NULL,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, subject)
  )`,
  `CREATE TABLE IF NOT EXISTS socle_social_states (
    state_hash TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    verifier TEXT NOT NULL,
    back TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`
]

export const PROVIDER_NAMES: Record<SocialProvider, string> = { google: 'Google', facebook: 'Facebook', microsoft: 'Microsoft' }
const COOKIE = 'socle_social'
const STATE_MINUTES = 10
const FB = 'v21.0'

interface ProviderKeys { id: string; secret: string }

/** Clés d'un fournisseur d'après l'environnement (null tant qu'elles ne sont pas posées). */
export function providerKeys(p: SocialProvider, env: NodeJS.ProcessEnv = process.env): ProviderKeys | null {
  const [a, b] = p === 'google' ? ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] : p === 'facebook' ? ['FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET'] : ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET']
  const id = String(env[a] ?? '').trim()
  const secret = String(env[b] ?? '').trim()
  return id && secret ? { id, secret } : null
}

export function readyProviders(env: NodeJS.ProcessEnv = process.env): SocialProvider[] {
  return (['google', 'facebook', 'microsoft'] as SocialProvider[]).filter((p) => providerKeys(p, env))
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}
const httpError = (status: number, message: string) => Object.assign(new Error(message), { status })
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const b64url = (b: Buffer) => b.toString('base64url')

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > 8 * 1024) throw httpError(413, 'Requête trop volumineuse.')
    chunks.push(c as Buffer)
  }
  try {
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
  } catch {
    throw httpError(400, 'JSON invalide.')
  }
}

/** Chemin de retour dans l'application : relatif au serveur seulement (jamais une autre adresse). */
export function safeBack(raw: unknown, fallback: string): string {
  const s = String(raw ?? '')
  if (!s.startsWith('/') || s.startsWith('//') || s.startsWith('/\\') || /[\r\n]/.test(s) || s.length > 300) return fallback
  return s
}

/** Ajoute un paramètre à un chemin, avant le fragment (#/…) des applications. */
export function withParam(back: string, key: string, value: string): string {
  const hash = back.indexOf('#')
  const base = hash >= 0 ? back.slice(0, hash) : back
  const frag = hash >= 0 ? back.slice(hash) : ''
  const clean = base.replace(/([?&])(social|social_error)=[^&]*/g, '$1').replace(/[?&]+$/, '').replace(/\?&/, '?')
  return `${clean}${clean.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(value)}${frag}`
}

function cookieValue(req: IncomingMessage, name: string): string {
  const raw = String(req.headers.cookie ?? '')
  for (const part of raw.split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return ''
}

/** Adresse publique du serveur : PUBLIC_URL, sinon l'hôte de la requête (le fournisseur refuse toute adresse non déclarée). */
export function publicOrigin(req: IncomingMessage, env: NodeJS.ProcessEnv = process.env): string {
  const fixed = String(env.PUBLIC_URL ?? '').trim().replace(/\/+$/, '')
  if (/^https?:\/\//.test(fixed)) return fixed
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim()
  const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() || 'https'
  return `${proto === 'http' ? 'http' : 'https'}://${host}`
}

class Window {
  private hits = new Map<string, number[]>()
  constructor(private max: number, private ms: number) {}
  take(key: string): boolean {
    const now = Date.now()
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.ms)
    const ok = list.length < this.max
    if (ok) list.push(now)
    this.hits.set(key, list)
    if (this.hits.size > 20_000) this.hits.delete(this.hits.keys().next().value!)
    return ok
  }
}

type Fetch = typeof fetch

/** Échange du code et lecture du profil chez le fournisseur ; null si l'e-mail manque ou n'est pas vérifié. */
export async function fetchProfile(p: SocialProvider, keys: ProviderKeys, code: string, verifier: string, redirect: string, f: Fetch = fetch): Promise<SocialProfile | { error: string }> {
  const post = async (url: string, form: Record<string, string>) => {
    const r = await f(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams(form).toString() })
    const body: any = await r.json().catch(() => ({}))
    if (!r.ok || !body.access_token) throw new Error(`échange refusé par ${PROVIDER_NAMES[p]} (${r.status})`)
    return String(body.access_token)
  }
  const get = async (url: string, bearer?: string) => {
    const r = await f(url, { headers: { Accept: 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) } })
    const body: any = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(`profil refusé par ${PROVIDER_NAMES[p]} (${r.status})`)
    return body
  }
  const common = { client_id: keys.id, client_secret: keys.secret, code, redirect_uri: redirect, code_verifier: verifier }
  if (p === 'google') {
    const at = await post('https://oauth2.googleapis.com/token', { ...common, grant_type: 'authorization_code' })
    const u = await get('https://openidconnect.googleapis.com/v1/userinfo', at)
    if (!u.sub) return { error: 'Google n’a pas renvoyé de compte.' }
    if (!u.email || u.email_verified === false || u.email_verified === 'false') return { error: 'Votre adresse Google n’est pas vérifiée : vérifiez-la chez Google, puis réessayez.' }
    return { provider: p, subject: String(u.sub), email: String(u.email).toLowerCase(), name: String(u.name ?? '').slice(0, 120) }
  }
  if (p === 'microsoft') {
    const at = await post('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', { ...common, grant_type: 'authorization_code', scope: 'openid email profile User.Read' })
    const u = await get('https://graph.microsoft.com/oidc/userinfo', at)
    let email = String(u.email ?? '')
    if (!email) {
      const me = await get('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName,displayName', at)
      email = String(me.mail || me.userPrincipalName || '')
    }
    if (!u.sub) return { error: 'Microsoft n’a pas renvoyé de compte.' }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Votre compte Microsoft ne partage pas d’adresse e-mail.' }
    return { provider: p, subject: String(u.sub), email: email.toLowerCase(), name: String(u.name ?? '').slice(0, 120) }
  }
  // Facebook : jeton d'accès puis profil, signé par appsecret_proof
  const r = await f(`https://graph.facebook.com/${FB}/oauth/access_token?${new URLSearchParams(common).toString()}`, { headers: { Accept: 'application/json' } })
  const tok: any = await r.json().catch(() => ({}))
  if (!r.ok || !tok.access_token) throw new Error(`échange refusé par Facebook (${r.status})`)
  const proof = createHmac('sha256', keys.secret).update(String(tok.access_token)).digest('hex')
  const u = await get(`https://graph.facebook.com/${FB}/me?${new URLSearchParams({ fields: 'id,name,email', access_token: String(tok.access_token), appsecret_proof: proof }).toString()}`)
  if (!u.id) return { error: 'Facebook n’a pas renvoyé de compte.' }
  if (!u.email) return { error: 'Votre compte Facebook ne partage pas d’adresse e-mail : autorisez l’e-mail, ou utilisez une autre méthode.' }
  return { provider: p, subject: String(u.id), email: String(u.email).toLowerCase(), name: String(u.name ?? '').slice(0, 120) }
}

/** Adresse de la page du fournisseur. */
export function authorizeUrl(p: SocialProvider, keys: ProviderKeys, state: string, challenge: string, redirect: string): string {
  const q = { client_id: keys.id, redirect_uri: redirect, response_type: 'code', state, code_challenge: challenge, code_challenge_method: 'S256' }
  if (p === 'google') return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ ...q, scope: 'openid email profile', prompt: 'select_account' })}`
  if (p === 'microsoft') return `https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?${new URLSearchParams({ ...q, scope: 'openid email profile User.Read', response_mode: 'query', prompt: 'select_account' })}`
  return `https://www.facebook.com/${FB}/dialog/oauth?${new URLSearchParams({ ...q, scope: 'email,public_profile' })}`
}

export class SocialService {
  private ready: Promise<void> | null = null
  private codes = new Map<string, { token: string; exp: number }>()
  private starts = new Window(20, 10 * 60_000)
  private exchanges = new Window(30, 10 * 60_000)

  constructor(private opts: { db: SocleDb; app: string; config: SocialConfig; env?: NodeJS.ProcessEnv; fetch?: Fetch }) {}

  private get env() {
    return this.opts.env ?? process.env
  }

  init(): Promise<void> {
    this.ready ??= (async () => {
      for (const sql of TABLES) await this.opts.db.query(sql)
    })()
    return this.ready
  }

  private appPath() {
    return this.opts.config.appPath ?? '/app/'
  }

  /** Code à usage unique remis à la page (la session ne passe jamais dans l'adresse). */
  private issueCode(token: string): string {
    const now = Date.now()
    for (const [k, v] of this.codes) if (v.exp < now) this.codes.delete(k)
    const code = b64url(randomBytes(24))
    this.codes.set(sha(code), { token, exp: now + 2 * 60_000 })
    return code
  }

  takeCode(code: string): string | null {
    const k = sha(String(code ?? ''))
    const v = this.codes.get(k)
    this.codes.delete(k)
    return v && v.exp >= Date.now() ? v.token : null
  }

  /** Compte à connecter pour ce profil : lien existant, compte du même e-mail, ou inscription. */
  async resolve(profile: SocialProfile): Promise<{ userId: number; created: boolean } | { error: string }> {
    await this.init()
    const c = this.opts.config
    const name = PROVIDER_NAMES[profile.provider]
    const link = await this.opts.db.one<{ user_id: number }>('SELECT user_id FROM socle_social_links WHERE provider = $1 AND subject = $2', [profile.provider, profile.subject])
    if (link) {
      if (!(await c.active(link.user_id))) return { error: 'Ce compte est désactivé : adressez-vous à l’administrateur de votre espace.' }
      await this.opts.db.query('UPDATE socle_social_links SET last_used_at = now(), email = $3 WHERE provider = $1 AND subject = $2', [profile.provider, profile.subject, profile.email])
      return { userId: link.user_id, created: false }
    }
    const existing = await c.findByEmail(profile.email)
    if (existing) {
      await this.link(existing, profile)
      await c.log?.(existing, `Connexion avec ${name} reliée au compte (${profile.email})`).catch(() => {})
      return { userId: existing, created: false }
    }
    const created = c.signup ? await c.signup(profile) : null
    if (!created) return { error: `Aucun compte ${this.opts.app} ne porte l’adresse ${profile.email}, et l’inscription libre est fermée : demandez un accès à l’administrateur de votre espace.` }
    await this.link(created, profile)
    await c.log?.(created, `Compte créé avec ${name} (${profile.email})`).catch(() => {})
    return { userId: created, created: true }
  }

  private async link(userId: number, p: SocialProfile) {
    await this.opts.db.query(
      `INSERT INTO socle_social_links (provider, subject, user_id, email) VALUES ($1, $2, $3, $4)
       ON CONFLICT (provider, subject) DO UPDATE SET user_id = EXCLUDED.user_id, email = EXCLUDED.email, last_used_at = now()`,
      [p.provider, p.subject, userId, p.email]
    )
  }

  async handle(req: IncomingMessage, res: ServerResponse, path: string, ip: string): Promise<boolean> {
    if (path !== '/api/socle/social' && !path.startsWith('/api/socle/social/')) return false
    const back0 = this.appPath()
    try {
      if (path === '/api/socle/social' && req.method === 'GET') {
        return json(res, 200, { ok: true, data: { providers: readyProviders(this.env), signup: !!this.opts.config.signup } }), true
      }
      if (path === '/api/socle/social/echange' && req.method === 'POST') {
        if (!this.exchanges.take(ip)) throw httpError(429, 'Trop d’essais : patientez quelques minutes.')
        const b = await readJson(req)
        const token = this.takeCode(String(b.code ?? ''))
        if (!token) throw httpError(400, 'Lien de connexion expiré : recommencez.')
        return json(res, 200, { ok: true, data: { token } }), true
      }
      const m = /^\/api\/socle\/social\/(google|facebook|microsoft)\/(start|retour)$/.exec(path)
      if (!m || req.method !== 'GET') return json(res, 404, { ok: false, error: 'Ressource inconnue.' }), true
      const p = m[1] as SocialProvider
      const keys = providerKeys(p, this.env)
      const url = new URL(req.url ?? path, 'http://x')
      const origin = publicOrigin(req, this.env)
      const redirect = `${origin}/api/socle/social/${p}/retour`
      const go = (to: string, cookie?: string) => {
        res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', ...(cookie ? { 'Set-Cookie': cookie } : {}) })
        res.end()
        return true
      }
      const secure = origin.startsWith('https:') ? '; Secure' : ''
      if (!keys) return go(withParam(back0, 'social_error', `La connexion avec ${PROVIDER_NAMES[p]} n’est pas encore activée.`))
      await this.init()
      if (m[2] === 'start') {
        if (!this.starts.take(ip)) return go(withParam(back0, 'social_error', 'Trop d’essais : patientez quelques minutes.'))
        const back = safeBack(url.searchParams.get('back'), back0)
        const state = b64url(randomBytes(24))
        const verifier = b64url(randomBytes(32))
        const challenge = b64url(createHash('sha256').update(verifier).digest())
        await this.opts.db.query(`DELETE FROM socle_social_states WHERE created_at < now() - interval '${STATE_MINUTES} minutes'`)
        await this.opts.db.query('INSERT INTO socle_social_states (state_hash, provider, verifier, back) VALUES ($1, $2, $3, $4)', [sha(state), p, verifier, back])
        return go(authorizeUrl(p, keys, state, challenge, redirect), `${COOKIE}=${state}; Path=/api/socle/social; Max-Age=${STATE_MINUTES * 60}; HttpOnly; SameSite=Lax${secure}`)
      }
      // Retour du fournisseur
      const clear = `${COOKIE}=; Path=/api/socle/social; Max-Age=0; HttpOnly; SameSite=Lax${secure}`
      const state = String(url.searchParams.get('state') ?? '')
      const cookie = cookieValue(req, COOKIE)
      const row = state
        ? await this.opts.db.one<{ verifier: string; back: string; provider: string }>(
            `DELETE FROM socle_social_states WHERE state_hash = $1 AND created_at > now() - interval '${STATE_MINUTES} minutes' RETURNING verifier, back, provider`,
            [sha(state)]
          )
        : undefined
      const sameBrowser = !!cookie && cookie.length === state.length && timingSafeEqual(Buffer.from(cookie), Buffer.from(state))
      const back = row?.back || back0
      if (!row || row.provider !== p || !sameBrowser) return go(withParam(back, 'social_error', 'Connexion expirée ou ouverte dans un autre navigateur : recommencez.'), clear)
      if (url.searchParams.get('error')) return go(withParam(back, 'social_error', `Connexion avec ${PROVIDER_NAMES[p]} annulée.`), clear)
      const code = String(url.searchParams.get('code') ?? '')
      if (!code) return go(withParam(back, 'social_error', `${PROVIDER_NAMES[p]} n’a pas confirmé la connexion : recommencez.`), clear)
      let profile: SocialProfile | { error: string }
      try {
        profile = await fetchProfile(p, keys, code, row.verifier, redirect, this.opts.fetch)
      } catch (e: any) {
        console.warn(`Connexion ${PROVIDER_NAMES[p]} :`, e?.message ?? e)
        return go(withParam(back, 'social_error', `${PROVIDER_NAMES[p]} ne répond pas comme prévu : réessayez dans un instant.`), clear)
      }
      if ('error' in profile) return go(withParam(back, 'social_error', profile.error), clear)
      const r = await this.resolve(profile)
      if ('error' in r) return go(withParam(back, 'social_error', r.error), clear)
      const token = await this.opts.config.token(r.userId, `${PROVIDER_NAMES[p]} (navigateur)`)
      return go(withParam(back, 'social', this.issueCode(token)), clear)
    } catch (e: any) {
      const status = e?.status ?? 500
      if (status >= 500) console.error('Connexion externe :', e)
      if (path.endsWith('/start') || path.endsWith('/retour')) {
        res.writeHead(302, { Location: withParam(back0, 'social_error', status >= 500 ? 'Connexion impossible pour le moment : réessayez.' : e.message), 'Cache-Control': 'no-store' })
        res.end()
        return true
      }
      return json(res, status, { ok: false, error: status >= 500 ? 'Service indisponible pour le moment.' : e.message }), true
    }
  }
}
