// IAM INVOICER : corrections de l'audit de sécurité du 2026-12-05 (serveur et comptes).
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDb, type Db } from '../src/main/db'
import { call } from '../src/main/router'
import { guardedFetch, restrictOutbound } from '../src/main/outbound'
import type { Ctx, SessionUser } from '../src/main/services/context'
import { createHandler } from '../src/server/app'
import { signPageHtml } from '../src/server/signPage'
import { TenantManager, type Provisioner } from '../src/server/tenants'

let db: Db
let admin: Ctx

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
async function userCtx(username: string, password: string): Promise<Ctx> {
  // Évaluation : 2 comptes actifs au plus ; les comptes des tests précédents sont mis de côté
  await db.query('UPDATE users SET active = FALSE WHERE id <> $1', [admin.user!.id])
  await ok(admin, 'users.save', { username, full_name: username, role: 'commercial', password })
  const { login } = await import('../src/main/services/auth')
  return { db, user: await login(db, username, password) }
}

beforeAll(async () => {
  db = await openDb({ mode: 'local' })
  const user = await ok<SessionUser>({ db, user: null }, 'auth.setup', { company: { name: 'Audit SARL', city: 'Ouagadougou' }, username: 'admin', full_name: 'Admin', password: 'secret123' })
  admin = { db, user }
})
afterAll(async () => {
  await db?.close()
})

describe('mot de passe de confirmation : essais limités', () => {
  it('5 échecs par quart d’heure, puis refus même avec le bon mot de passe', async () => {
    const awa = await userCtx('awa', 'motdepasse9')
    for (let i = 0; i < 5; i++) expect(await err(awa, 'auth.changePassword', { current: 'mauvais' + i, next: 'nouveau-mot-1' })).toMatch(/incorrect/)
    expect(await err(awa, 'auth.changePassword', { current: 'motdepasse9', next: 'nouveau-mot-1' })).toMatch(/Trop d’essais/)
    // Les autres comptes ne sont pas touchés
    const issa = await userCtx('issa', 'motdepasse8')
    expect(await ok(issa, 'auth.changePassword', { current: 'motdepasse8', next: 'nouveau-mot-2' })).toBe(true)
  })
})

describe('clés d’accès (Face ID / empreinte)', () => {
  it('ajout d’une clé : mot de passe exigé', async () => {
    const moussa = await userCtx('moussa', 'motdepasse7')
    expect(await err(moussa, 'auth.passkey.registerStart', {})).toMatch(/Mot de passe incorrect/)
    const options = await ok<any>(moussa, 'auth.passkey.registerStart', { password: 'motdepasse7' })
    expect(options.challenge).toBeTruthy()
  })
  it('origine attendue sans le chemin d’une société hébergée (/t/<client>)', async () => {
    const fatou = await userCtx('fatou', 'motdepasse6')
    const options = await ok<any>({ ...fatou, origin: 'https://invoice.example.com/t/pharmacie' }, 'auth.passkey.registerStart', { password: 'motdepasse6' })
    expect(options.rp.id).toBe('invoice.example.com')
  })
  it('mot de passe réinitialisé par l’administrateur : clés de l’utilisateur retirées', async () => {
    const ali = await userCtx('ali', 'motdepasse5')
    await db.query("INSERT INTO webauthn_credentials (user_id, credential_id, public_key, counter) VALUES ($1, 'cle-intrus', 'x', 0)", [ali.user!.id])
    await ok(admin, 'users.save', { id: ali.user!.id, username: 'ali', full_name: 'ali', role: 'commercial', password: 'remis-a-neuf-1' })
    expect(await db.query('SELECT 1 FROM webauthn_credentials WHERE user_id = $1', [ali.user!.id])).toEqual([])
  })
})

describe('modification d’un compte', () => {
  it('mot de passe refusé : rien n’est modifié', async () => {
    const binta = await userCtx('binta', 'motdepasse4')
    expect(await err(admin, 'users.save', { id: binta.user!.id, username: 'binta2', full_name: 'Binta', role: 'commercial', password: 'court' })).toMatch(/8 caractères/)
    expect((await db.one('SELECT username FROM users WHERE id = $1', [binta.user!.id]))?.username).toBe('binta')
  })
})

describe('inscription en ligne : identifiants réservés', () => {
  it('« IAM Technology » ne prend pas l’identifiant de la base de l’éditeur', async () => {
    const dbs = new Map<string, Db>()
    const prov: Provisioner = {
      endpoint: () => ({ host: 'db', port: 5432 }),
      protectDatabase: async () => {},
      createDatabase: async () => {},
      setPassword: async () => {},
      dropDatabase: async () => {},
      databaseSize: async () => 1,
      async open(name) {
        if (!dbs.has(name)) dbs.set(name, await openDb({ mode: 'local' }))
        return { ...dbs.get(name)!, close: async () => {} }
      }
    } as Provisioner
    const control = await openDb({ mode: 'local' })
    const manager = new TenantManager(control, prov)
    await manager.init()
    const t = await manager.create({ name: 'IAM Technology' })
    expect(t.slug).not.toBe('iam_technology')
    expect(t.slug).toMatch(/^iam_technology_\d+$/)
    const d = await manager.create({ name: 'Demonstration' })
    expect(d.slug).not.toBe('demonstration')
    await control.close()
    for (const x of dbs.values()) await x.close()
  })
})

describe('opérations hors ligne rejouées', () => {
  let server: Server
  let base = ''
  let token = ''
  const webRoot = join(tmpdir(), `iam-audit-web-${process.pid}`)
  beforeAll(async () => {
    mkdirSync(webRoot, { recursive: true })
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>t</title>')
    const sdb = await openDb({ mode: 'local' })
    server = createServer(createHandler({ db: sdb, version: 't', webRoot, ratePerMinute: 1_000_000 }))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    const r = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company: { name: 'Hors ligne' }, username: 'gerant', full_name: 'Gérant', password: 'Tr3s-solide!' }) })
    token = (await r.json()).data.token
  })
  afterAll(() => server?.close())
  const post = (body: unknown) => fetch(`${base}/api/call`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }))

  it('deux envois simultanés de la même opération ne l’exécutent qu’une fois', async () => {
    const op = { name: 'parties.save', args: { kind: 'client', name: 'Client unique' }, opId: 'op-unique-0001' }
    await Promise.all([post(op), post(op), post(op)])
    const list = await post({ name: 'parties.list', args: { kind: 'client' } })
    expect(list.json.data.filter((p: any) => p.name === 'Client unique')).toHaveLength(1)
    // Rejeu ultérieur : résultat gardé
    expect((await post(op)).json.replayed).toBe(true)
    // Même identifiant pour un autre appel : refusé
    expect((await post({ name: 'parties.save', args: { kind: 'supplier', name: 'Autre' }, opId: 'op-unique-0001' })).status).toBe(200)
    expect((await post({ name: 'products.save', args: { kind: 'prestation', name: 'X' }, opId: 'op-unique-0001' })).status).toBe(409)
  })
})

describe('appels sortants du serveur multi-sociétés', () => {
  it('adresse interne refusée à la connexion (nom ou adresse littérale)', async () => {
    restrictOutbound(true)
    try {
      await expect(guardedFetch('http://localhost:9/')).rejects.toThrow(/interne/)
      await expect(guardedFetch('http://127.0.0.1:9/')).rejects.toThrow(/interne/)
      await expect(guardedFetch('file:///etc/passwd')).rejects.toThrow(/http/)
    } finally {
      restrictOutbound(false)
    }
  })
})

describe('page publique de signature', () => {
  it('logo non image refusé, nom de société inoffensif dans le script', () => {
    const html = signPageHtml({
      company: { name: "Ets \\ « Test »\n</script><script>alert(1)</script>", logo: 'javascript:alert(1)' },
      doc: { number: 'FAC-1', typeLabel: 'Facture', amount: '1 000 F', party: { name: 'Client' } },
      docHtml: '<p>x</p>',
      state: 'ok',
      token: 'jeton'
    })
    expect(html).not.toContain('javascript:alert')
    expect(html).not.toContain('<script>alert(1)')
    expect(html).toContain('\\u003c/script>')
  })
})
