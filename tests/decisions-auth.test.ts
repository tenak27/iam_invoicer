// IAM INVOICER : décisions de l'audit de sécurité du 2026-12-05 (A6, A7, A10, A13, A15, S11).
import { createHmac, generateKeyPairSync, randomBytes, scryptSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type RequestListener, type Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TIERS, type LicencePayload } from '../src/shared/licence'
import { openDb, type Db } from '../src/main/db'
import { call } from '../src/main/router'
import { checkUserPassword, hashPassword, login } from '../src/main/services/auth'
import type { Ctx, SessionUser } from '../src/main/services/context'
import { useTestLicenceKey } from '../src/main/services/licence'
import { createHandler, type ServerOptions } from '../src/server/app'

const PASS = 'Tr3s-solide!'
const servers: Server[] = []
const dbs: Db[] = []

async function ok<T = any>(ctx: Ctx, name: string, args?: unknown): Promise<T> {
  const r = await call(ctx, name, args)
  if (!r.ok) throw new Error(r.error)
  return r.data as T
}
async function err(ctx: Ctx, name: string, args?: unknown): Promise<string> {
  const r = await call(ctx, name, args)
  if (r.ok) throw new Error(`${name} aurait dû échouer`)
  return r.error
}
async function listen(handler: RequestListener) {
  const s = createServer(handler)
  servers.push(s)
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`
}
async function newDb() {
  const db = await openDb({ mode: 'local' })
  dbs.push(db)
  return db
}
/** Serveur derrière un proxy de confiance par défaut : l'adresse du visiteur est la dernière de X-Forwarded-For. */
async function start(opts: Partial<ServerOptions> = {}) {
  const db = await newDb()
  return { db, base: await listen(createHandler({ db, version: 't', ratePerMinute: 1_000_000, trustProxy: true, ...opts })) }
}
async function post(base: string, path: string, body: unknown, from?: string, token?: string) {
  const r = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(from ? { 'X-Forwarded-For': from } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body)
  })
  return { status: r.status, json: (await r.json()) as any }
}

afterAll(async () => {
  for (const s of servers) await new Promise((r) => s.close(r))
  for (const db of dbs) await db.close()
})

describe('connexion : verrou par compte et par adresse (A6, A7)', () => {
  let base = ''
  beforeAll(async () => {
    ;({ base } = await start())
    const admin = (await post(base, '/api/setup', { company: { name: 'Verrou SARL' }, username: 'gerant', full_name: 'Gérant', password: PASS })).json.data.token
    expect((await post(base, '/api/call', { name: 'users.save', args: { username: 'awa', full_name: 'Awa', role: 'commercial', password: 'motdepasse9' } }, undefined, admin)).json.ok).toBe(true)
  })
  const tryLogin = (username: string, password: string, ip: string) => post(base, '/api/login', { username, password }, ip)
  const fails = async (username: string, ip: string, n: number) => {
    for (let i = 0; i < n; i++) {
      const r = await tryLogin(username, 'faux-' + i, ip)
      expect(r.status, `${username} depuis ${ip}, essai ${i + 1}`).toBe(200)
      expect(r.json.error).toMatch(/incorrect/)
    }
  }

  it('30 échecs depuis 3 adresses ne bloquent plus l’administrateur', async () => {
    await Promise.all(['198.51.100.1', '198.51.100.2', '198.51.100.3'].map((ip) => fails('gerant', ip, 10)))
    // Chaque adresse fautive est arrêtée sur ce compte, même avec le bon mot de passe…
    expect((await tryLogin('gerant', PASS, '198.51.100.1')).status).toBe(429)
    // … mais l'administrateur entre depuis la sienne
    expect((await tryLogin('gerant', PASS, '203.0.113.10')).json.ok).toBe(true)
  })

  it('un collègue derrière la même adresse entre toujours ; se connecter ne rouvre pas les essais contre l’autre compte (A7)', async () => {
    const bureau = '198.51.100.20'
    await fails('gerant', bureau, 10)
    expect((await tryLogin('gerant', PASS, bureau)).status).toBe(429)
    expect((await tryLogin('awa', 'motdepasse9', bureau)).json.ok).toBe(true)
    expect((await tryLogin('gerant', PASS, bureau)).status).toBe(429)
  })

  it('plafond large par compte : 100 échecs répartis sur 10 adresses bloquent ce compte, pas les autres', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => fails('moussa', `192.0.2.${i + 1}`, 10)))
    const r = await tryLogin('moussa', 'faux', '192.0.2.200')
    expect(r.status).toBe(429)
    expect(r.json.error).toMatch(/ce compte/)
    expect((await tryLogin('awa', 'motdepasse9', '192.0.2.200')).json.ok).toBe(true)
  })

  it('une même adresse qui essaie de nombreux comptes est freinée (30 échecs)', async () => {
    const ip = '198.51.100.99'
    for (const u of ['ali', 'binta', 'issa']) await fails(u, ip, 10)
    const r = await tryLogin('awa', 'motdepasse9', ip)
    expect(r.status).toBe(429)
    expect(r.json.error).toMatch(/cette adresse/)
  })
})

describe('installation initiale (A10)', () => {
  const CODE = 'ABCD-EFGH-JKLM'
  const form = (username: string, extra: object = {}) => ({ company: { name: 'Installation SARL' }, username, full_name: username, password: PASS, ...extra })
  const status = async (base: string, from?: string) => (await (await fetch(base + '/api/status', { headers: from ? { 'X-Forwarded-For': from } : {} })).json()).data

  it('depuis Internet, sans SETUP_CODE : code d’installation exigé, puis sans usage', async () => {
    const { base } = await start({ installCode: CODE })
    const internet = '203.0.113.50'
    expect(await status(base, internet)).toMatchObject({ needsSetup: true, setupCode: true })
    const sans = await post(base, '/api/setup', form('intrus'), internet)
    expect(sans.status).toBe(403)
    expect(sans.json.error).toMatch(/code d'installation/)
    const faux = await post(base, '/api/setup', form('intrus', { setup_code: 'ZZZZ-ZZZZ-ZZZZ' }), internet)
    expect(faux.status).toBe(403)
    expect(faux.json.error).toMatch(/incorrect/)
    // Saisi en minuscules, sans tirets : accepté
    expect((await post(base, '/api/setup', form('gerant', { setup_code: 'abcd efgh jklm' }), internet)).json.ok).toBe(true)
    expect((await post(base, '/api/setup', form('second', { setup_code: CODE }), internet)).json.error).toMatch(/déjà configurée/)
  })

  it('depuis le poste ou le réseau local : aucun code ; sans proxy de confiance, X-Forwarded-For ne compte pas', async () => {
    const local = await start({ installCode: CODE })
    expect((await status(local.base)).setupCode).toBe(false)
    expect((await post(local.base, '/api/setup', form('gerant'), '192.168.1.20')).json.ok).toBe(true)
    // TRUST_PROXY=0 : l'adresse réelle est celle de la connexion (ici le poste lui-même)
    const direct = await start({ installCode: CODE, trustProxy: false })
    expect((await post(direct.base, '/api/setup', form('gerant'), '203.0.113.50')).json.ok).toBe(true)
  })

  it('demandes simultanées : un seul administrateur créé', async () => {
    const db = await newDb()
    const results = await Promise.all(['awa', 'issa', 'ali'].map((u) => call({ db, user: null }, 'auth.setup', form(u))))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    for (const r of results.filter((x) => !x.ok)) expect(r.error).toMatch(/déjà configurée/)
    expect((await db.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM users'))!.n).toBe(1)
  })
})

describe('licence liée à un identifiant fiscal (A13)', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const licenceKey = (p: Partial<LicencePayload>) => {
    const payload: LicencePayload = { v: 1, id: 'LIC-T-1', company: 'Vista Énergie SARL', tier: 'pro', modules: TIERS.pro.modules, users: 0, issued: '2026-01-01', expires: null, whiteLabel: false, ...p }
    const data = Buffer.from(JSON.stringify(payload)).toString('base64url')
    return `${data}.${sign(null, Buffer.from(data), privateKey).toString('base64url')}`
  }
  let ctx: Ctx
  beforeAll(async () => {
    useTestLicenceKey(publicKey.export({ type: 'spki', format: 'pem' }) as string)
    const db = await newDb()
    const user = await ok<SessionUser>({ db, user: null }, 'auth.setup', { company: { name: 'Vista Énergie SARL', tax_id: '00012345 A' }, username: 'admin', full_name: 'Admin', password: PASS })
    ctx = { db, user }
  })
  const state = async () => (await ok<any>(ctx, 'licence.status')).state
  const setTaxId = (tax_id: string) => ok(ctx, 'settings.save', { tax_id })

  it('IFU vidé ou modifié : licence plus valable ; rétabli : de nouveau active', async () => {
    expect((await ok(ctx, 'licence.activate', { key: licenceKey({ taxId: '00012345A' }) })).state).toBe('active')
    await setTaxId('')
    const st = await ok<any>(ctx, 'licence.status')
    expect(st.state).not.toBe('active')
    expect(st.message).toMatch(/identifiant fiscal/)
    await setTaxId('99999999Z')
    expect(await state()).not.toBe('active')
    // Espaces et casse indifférents
    await setTaxId('00012345a')
    expect(await state()).toBe('active')
  })

  it('activation refusée tant que l’IFU de la société ne correspond pas ; licence sans IFU : aucune exigence', async () => {
    await setTaxId('')
    expect(await err(ctx, 'licence.activate', { key: licenceKey({ id: 'LIC-T-2', taxId: '00012345A' }) })).toMatch(/identifiant fiscal 00012345A/)
    expect((await ok(ctx, 'licence.activate', { key: licenceKey({ id: 'LIC-T-3' }) })).state).toBe('active')
  })
})

describe('mots de passe : scrypt renforcé, anciens hachages refaits à la connexion (A15)', () => {
  let db: Db
  beforeAll(async () => {
    db = await newDb()
    await ok({ db, user: null }, 'auth.setup', { company: { name: 'Hachage SARL' }, username: 'admin', full_name: 'Admin', password: PASS })
  })
  /** Hachage écrit par les versions précédentes : « sel:empreinte », scrypt aux paramètres par défaut (N = 2^14). */
  const legacy = (password: string) => {
    const salt = randomBytes(16).toString('hex')
    return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`
  }
  const stored = async (username: string) => (await db.one<{ password_hash: string }>('SELECT password_hash FROM users WHERE username = $1', [username]))!.password_hash
  const CURRENT = /^scrypt\$32768\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/

  it('nouveaux hachages : N = 2^15, r = 8, p = 1, paramètres inscrits avec le hachage', async () => {
    expect(hashPassword('un-mot-de-passe')).toMatch(CURRENT)
    expect(await stored('admin')).toMatch(CURRENT)
  })

  it('ancien hachage : connexion acceptée puis hachage refait ; mauvais mot de passe toujours refusé', async () => {
    const old = legacy('ancien-secret-1')
    await db.query("INSERT INTO users (username, full_name, role, password_hash) VALUES ('ancien', 'Ancien', 'commercial', $1)", [old])
    await expect(login(db, 'ancien', 'mauvais-secret')).rejects.toThrow(/incorrect/)
    expect(await stored('ancien')).toBe(old)
    await login(db, 'ancien', 'ancien-secret-1')
    const upgraded = await stored('ancien')
    expect(upgraded).toMatch(CURRENT)
    await login(db, 'ancien', 'ancien-secret-1')
    expect(await stored('ancien')).toBe(upgraded)
    await expect(login(db, 'ancien', 'mauvais-secret')).rejects.toThrow(/incorrect/)
  })

  it('confirmation d’une action sensible par mot de passe : même remise à niveau', async () => {
    const id = (await db.one<{ id: number }>("INSERT INTO users (username, full_name, role, password_hash) VALUES ('confirme', 'Confirme', 'commercial', $1) RETURNING id", [legacy('ancien-secret-2')]))!.id
    expect(await checkUserPassword(db, id, 'ancien-secret-2')).toBe(true)
    expect(await stored('confirme')).toMatch(CURRENT)
    expect(await checkUserPassword(db, id, 'ancien-secret-2')).toBe(true)
  })

  it('hachage aux paramètres démesurés : refusé sans calcul', async () => {
    await db.query("INSERT INTO users (username, full_name, role, password_hash) VALUES ('altere', 'Altéré', 'commercial', $1)", [`scrypt$1073741824$8$1$${'a'.repeat(32)}$${'b'.repeat(128)}`])
    await expect(login(db, 'altere', 'peu-importe-1')).rejects.toThrow(/incorrect/)
  })
})

describe('webhooks : horodatage signé (S11)', () => {
  let base = ''
  let token = ''
  let hookUrl = ''
  const received: { headers: Record<string, any>; body: string }[] = []
  beforeAll(async () => {
    // Le logiciel qui reçoit les webhooks tourne ici sur la machine de test
    process.env.WEBHOOK_ALLOW_PRIVATE = '1'
    ;({ base } = await start())
    token = (await post(base, '/api/setup', { company: { name: 'Webhook SARL' }, username: 'admin', full_name: 'Admin', password: PASS })).json.data.token
    hookUrl =
      (await listen(async (rq, rs) => {
        let body = ''
        for await (const c of rq) body += c
        received.push({ headers: rq.headers, body })
        rs.writeHead(200)
        rs.end('ok')
      })) + '/iam'
  })
  afterAll(() => {
    delete process.env.WEBHOOK_ALLOW_PRIVATE
  })

  it('X-IAM-Timestamp et X-IAM-Signature-V2 = HMAC(secret, horodatage + "." + corps) ; X-IAM-Signature inchangée', async () => {
    const h = (await post(base, '/api/socle/integrations/webhook', { url: hookUrl, events: ['document.validated'] }, undefined, token)).json.data
    const now = Math.floor(Date.now() / 1000)
    expect((await post(base, '/api/socle/integrations/webhook/test', { id: h.id }, undefined, token)).json.data).toMatchObject({ status: 'ok', code: 200 })
    const got = received[received.length - 1]
    const ts = String(got.headers['x-iam-timestamp'])
    expect(ts).toMatch(/^\d{10}$/)
    expect(Math.abs(Number(ts) - now)).toBeLessThanOrEqual(5)
    expect(got.headers['x-iam-signature-v2']).toBe('sha256=' + createHmac('sha256', h.secret).update(`${ts}.${got.body}`).digest('hex'))
    expect(got.headers['x-iam-signature']).toBe('sha256=' + createHmac('sha256', h.secret).update(got.body).digest('hex'))
  })

  it('vérification documentée dans le panneau « API et webhooks »', () => {
    for (const f of ['../tools/socle/renderer/integrations.tsx', '../src/renderer/src/socle/integrations.tsx']) {
      const src = readFileSync(new URL(f, import.meta.url), 'utf8')
      expect(src).toContain('X-IAM-Signature-V2')
      expect(src).toContain('X-IAM-Timestamp')
      expect(src).toMatch(/300 s/)
    }
  })
})
