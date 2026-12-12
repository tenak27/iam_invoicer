// Espace de revue d'IAM INVOICER (examen Google Play) : société fictive à part (/t/revue), comptes « revue »
// et « revue-<rôle> » ouverts par le mot de passe REVUE_PASSWORD, recréée à neuf ; jamais de rôle éditeur,
// jamais une vraie société touchée, identifiant réservé à l'inscription. Base locale, aucun réseau.
import { createServer, type Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Role } from '../src/shared/domain'
import { openDb, type Db } from '../src/main/db'
import { setup } from '../src/main/services/auth'
import { isDemoDb, isReviewDb } from '../src/main/services/demoMode'
import { createHandler } from '../src/server/app'
import { createCloudHandler } from '../src/server/cloud'
import { InvoicerReview, REVIEW_SLUG, reviewLogin, reviewRoles } from '../src/server/review'
import { TenantManager, type Provisioner } from '../src/server/tenants'

// PostgreSQL simulé : une base intégrée par client, mot de passe vérifié à l'ouverture (comme tests/demo.test.ts)
function fakeProvisioner() {
  const dbs = new Map<string, { password: string; db: Db | null }>()
  const prov: Provisioner = {
    endpoint: () => ({ host: 'db', port: 5432 }),
    protectDatabase: async () => {},
    async createDatabase(name, password) {
      if (dbs.has(name)) throw new Error('existe déjà')
      dbs.set(name, { password, db: null })
    },
    async setPassword(name, password) {
      dbs.get(name)!.password = password
    },
    async dropDatabase(name) {
      await dbs.get(name)?.db?.close()
      dbs.delete(name)
    },
    async databaseSize(name) {
      return dbs.has(name) ? 8_000_000 : null
    },
    async open(name, password) {
      const e = dbs.get(name)
      if (!e) throw new Error(`base ${name} absente`)
      if (e.password !== password) throw new Error('authentification refusée')
      e.db ??= await openDb({ mode: 'local' })
      const real = e.db
      let closed = false
      const guard = <F extends (...a: any[]) => any>(fn: F) => ((...a: any[]) => (closed ? Promise.reject(new Error('connexion fermée')) : fn(...a))) as F
      return { ...real, query: guard(real.query), one: guard(real.one), tx: guard(real.tx), close: async () => void (closed = true) }
    }
  }
  return { prov, dbs }
}

// Mot de passe de test seulement (le vrai vient de l'environnement du serveur)
const PASSWORD = 'essai-revue-2026-xyz'
const ROLES: Role[] = ['admin', 'directeur', 'daf', 'comptable', 'commercial', 'acheteur', 'magasinier', 'caissier', 'rh', 'chef_service', 'employe']

let control: Db
let manager: TenantManager
let server: Server
let base = ''
let review: InvoicerReview
const fake = fakeProvisioner()

const http = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, json: await r.json().catch(() => null) }
}
const login = (username: string, password = PASSWORD) => http('POST', `/t/${REVIEW_SLUG}/api/login`, { username, password, device: 'IAM INVOICER android', device_id: `appareil-${username}` })
const call = (token: string, name: string, args?: unknown, slug = REVIEW_SLUG) => http('POST', `/t/${slug}/api/call`, { name, args }, { Authorization: `Bearer ${token}` })
const reviewDb = async () => manager.db((await manager.get(REVIEW_SLUG))!)

beforeAll(async () => {
  control = await openDb({ mode: 'local' })
  manager = new TenantManager(control, fake.prov)
  await manager.init()
  // Une vraie société hébergée, configurée, à côté de l'espace de revue
  await manager.create({ name: 'Société réelle', slug: 'societe_reelle' })
  await setup({ db: await manager.db((await manager.get('societe_reelle'))!), user: null }, { company: { name: 'Société réelle' }, username: 'gerant', full_name: 'Gérant réel', password: 'mot-de-passe-reel-1' })
  await manager.consumeSetupCode('societe_reelle')
  const root = createHandler({ db: control, version: 't' })
  // Sans reviewPassword : aucun minuteur, l'espace est préparé par les tests eux-mêmes
  server = createServer(createCloudHandler({ root, manager, rootDb: control, selfSignup: true, shared: { version: 't' } }))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  review = InvoicerReview.create(manager, () => {}, PASSWORD)!
})
afterAll(async () => {
  await new Promise((r) => server.close(r))
  await manager.closeAll()
  await control.close()
})

describe('IAM INVOICER : espace de revue (Google Play)', () => {
  it('sans REVUE_PASSWORD, ou avec un mot de passe trop court, rien n’est créé', async () => {
    expect(InvoicerReview.create(manager, () => {}, undefined)).toBeNull()
    expect(InvoicerReview.create(manager, () => {}, '')).toBeNull()
    expect(InvoicerReview.create(manager, () => {}, 'onze-signes')).toBeNull()
    expect(review).not.toBeNull()
    expect(await manager.get(REVIEW_SLUG)).toBeNull()
  })

  it('création : société fictive marquée démonstration, un compte par rôle, jamais le rôle éditeur', async () => {
    const opened = await review.reset()
    expect(reviewRoles()).toEqual(ROLES)
    expect(opened).toEqual(ROLES.map((role) => ({ role, login: role === 'admin' ? 'revue' : `revue-${role}` })))
    const t = (await manager.get(REVIEW_SLUG))!
    expect(t.setup_code).toBeNull()
    const db = await reviewDb()
    expect(await isDemoDb(db)).toBe(true)
    expect(await isReviewDb(db)).toBe(true)
    const users = await db.query<{ username: string; role: string; password_hash: string; active: boolean }>('SELECT username, role, password_hash, active FROM users ORDER BY id')
    expect(users.map((u) => u.username)).toEqual(ROLES.map(reviewLogin))
    expect(users.some((u) => u.role === 'licences')).toBe(false)
    // Haché comme à la connexion, jamais en clair
    for (const u of users) {
      expect(u.active).toBe(true)
      expect(u.password_hash).toMatch(/^scrypt\$/)
      expect(u.password_hash).not.toContain(PASSWORD)
    }
    // Mêmes données fictives que la démonstration du site, nom affiché avant la connexion
    expect((await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM documents WHERE type = 'FAC'"))!.n).toBeGreaterThan(5)
    expect((await http('GET', `/t/${REVIEW_SLUG}/api/brand`)).json.data.name).toMatch(/démonstration/)
  }, 120_000)

  it('chaque compte se connecte par son identifiant et le mot de passe, sans autre étape', async () => {
    for (const role of ROLES) {
      const r = await login(reviewLogin(role))
      expect(r.json.ok, `${reviewLogin(role)} : ${r.json.error}`).toBe(true)
      expect(r.json.data.user).toMatchObject({ username: reviewLogin(role), role })
      const st = await http('GET', `/t/${REVIEW_SLUG}/api/status`, undefined, { Authorization: `Bearer ${r.json.data.token}` })
      expect(st.json.data.user).toMatchObject({ username: reviewLogin(role), role })
    }
    expect((await login('revue', 'mauvais-mot-de-passe')).json.ok).toBe(false)
    expect((await login('revue-licences')).json.ok).toBe(false)
    // Majuscules tolérées comme à toute connexion
    expect((await login('Revue-Commercial')).json.ok).toBe(true)
    const token = (await login('revue')).json.data.token
    expect(JSON.stringify((await call(token, 'documents.list', { types: ['FAC'] })).json.data)).toMatch(/FAC/)
    expect((await call(token, 'licence.status')).json.data).toMatchObject({ label: 'Démonstration', canWrite: true, message: expect.stringMatching(/Espace de revue/) })
    // Comme la démonstration : rien ne part vers l'extérieur
    expect((await call(token, 'messages.sendEmail', { to: 'quelquun@exemple.bf', subject: 'Essai', body: 'Bonjour' })).json.error).toMatch(/démonstration/)
  }, 120_000)

  it('les comptes de revue restent ouverts : mot de passe, identifiant, rôle et état fixes', async () => {
    const token = (await login('revue')).json.data.token
    expect((await call(token, 'auth.changePassword', { current: PASSWORD, next: 'nouveau-mot-de-passe-1' })).json.error).toMatch(/espace de revue/)
    const db = await reviewDb()
    const c = (await db.one<{ id: number }>("SELECT id FROM users WHERE username = 'revue-commercial'"))!
    const save = (patch: Record<string, unknown>) => call(token, 'users.save', { id: c.id, username: 'revue-commercial', full_name: 'Commercial', role: 'commercial', ...patch })
    expect((await save({ password: 'nouveau-mot-de-passe-1' })).json.error).toMatch(/espace de revue/)
    expect((await save({ active: false })).json.error).toMatch(/espace de revue/)
    expect((await save({ username: 'autre-nom' })).json.error).toMatch(/espace de revue/)
    expect((await save({ role: 'employe' })).json.error).toMatch(/espace de revue/)
    // Le reste se modifie librement (nom affiché, nouveaux comptes)
    expect((await save({})).json.ok).toBe(true)
    expect((await call(token, 'users.save', { username: 'nouveau', full_name: 'Nouveau', role: 'employe', password: 'mot-de-passe-du-nouveau' })).json.ok).toBe(true)
    expect((await login('revue-commercial')).json.ok).toBe(true)
  }, 120_000)

  it('renouvellement : un seul espace de revue, remis à neuf, anciennes sessions fermées', async () => {
    const old = (await login('revue')).json.data.token
    expect((await call(old, 'parties.save', { kind: 'client', name: 'Client de l’examinateur' })).json.ok).toBe(true)
    await review.reset()
    await review.reset()
    expect((await call(old, 'parties.list', { kind: 'client' })).status).toBe(401)
    const token = (await login('revue')).json.data.token
    expect((await call(token, 'parties.list', { kind: 'client', search: 'Client de l’examinateur' })).json.data).toEqual([])
    expect((await (await reviewDb()).query("SELECT 1 FROM users WHERE username = 'nouveau'")).length).toBe(0)
    expect((await manager.list()).filter((t) => /espace de revue/.test(t.name))).toHaveLength(1)
    expect([...fake.dbs.keys()].filter((n) => n.startsWith('iam_revue'))).toEqual(['iam_revue'])
  }, 180_000)

  it('aucune vraie société n’est touchée, pas même une base réelle nommée « revue »', async () => {
    const real = await manager.db((await manager.get('societe_reelle'))!)
    expect(await isDemoDb(real)).toBe(false)
    expect((await real.query<{ username: string }>('SELECT username FROM users')).map((u) => u.username)).toEqual(['gerant'])
    expect((await http('POST', '/t/societe_reelle/api/login', { username: 'revue', password: PASSWORD, device_id: 'appareil-reel' })).json.ok).toBe(false)
    expect((await http('POST', '/t/societe_reelle/api/login', { username: 'gerant', password: 'mot-de-passe-reel-1', device_id: 'appareil-reel' })).json.ok).toBe(true)
    // Base « revue » qui n'est pas l'espace de revue (créée par l'éditeur) : jamais effacée
    await manager.remove(REVIEW_SLUG)
    await manager.create({ name: 'Vraie société Revue', slug: REVIEW_SLUG })
    await expect(review.reset()).rejects.toThrow(/pas l'espace de revue/)
    expect((await manager.get(REVIEW_SLUG))!.name).toBe('Vraie société Revue')
    await manager.remove(REVIEW_SLUG)
  }, 120_000)

  it('inscription : l’identifiant « revue » est réservé', async () => {
    const r = await http('POST', '/api/inscription', { company: 'Revue', full_name: 'Awa Traoré', email: 'awa@revue.exemple', password: 'un-mot-de-passe-solide' })
    expect(r.json.ok, r.json.error).toBe(true)
    expect(r.json.data.slug).not.toBe(REVIEW_SLUG)
    expect(r.json.data.slug).toMatch(/^revue_\d+$/)
    expect((await manager.create({ name: 'Revue SARL' })).slug).toMatch(/^revue_\d+$/)
    expect(await manager.get(REVIEW_SLUG)).toBeNull()
  }, 120_000)
})
