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

describe('règles métier des documents', () => {
  let clientId = 0
  let otherId = 0
  const line = (productId: number | null, qty: number, price = 1000) => ({ product_id: productId, description: 'Article', quantity: qty, unit_price: price, tva_rate: 18 })
  const stockOf = async (id: number) => Number((await db.one('SELECT stock_qty FROM products WHERE id = $1', [id]))!.stock_qty)
  beforeAll(async () => {
    clientId = (await ok(admin, 'parties.save', { kind: 'client', name: 'Client audit' })).id
    otherId = (await ok(admin, 'parties.save', { kind: 'client', name: 'Autre client' })).id
  })

  it('devis transformé en bon de livraison puis en facture : le stock ne sort qu’une fois', async () => {
    const p = await ok(admin, 'products.save', { name: 'Ciment', sale_price: 1000, tva_rate: 18 })
    await ok(admin, 'stock.adjust', { productId: p.id, quantity: 10, note: 'stock initial' })
    const dev = await ok(admin, 'documents.save', { type: 'DEV', party_id: clientId, lines: [line(p.id, 3)] })
    await ok(admin, 'documents.validate', { id: dev.id })
    const bl = await ok(admin, 'documents.convert', { id: dev.id, to: 'BL' })
    await ok(admin, 'documents.validate', { id: bl.id })
    const fac = await ok(admin, 'documents.convert', { id: dev.id, to: 'FAC' })
    await ok(admin, 'documents.validate', { id: fac.id })
    expect(await stockOf(p.id)).toBe(7)
    // Dans l'autre ordre (facture d'abord) : pareil
    const dev2 = await ok(admin, 'documents.save', { type: 'DEV', party_id: clientId, lines: [line(p.id, 2)] })
    await ok(admin, 'documents.validate', { id: dev2.id })
    const fac2 = await ok(admin, 'documents.convert', { id: dev2.id, to: 'FAC' })
    await ok(admin, 'documents.validate', { id: fac2.id })
    const bl2 = await ok(admin, 'documents.convert', { id: dev2.id, to: 'BL' })
    await ok(admin, 'documents.validate', { id: bl2.id })
    expect(await stockOf(p.id)).toBe(5)
  })

  it('avoirs plafonnés au montant de la facture', async () => {
    const fac = await ok(admin, 'documents.save', { type: 'FAC', party_id: clientId, lines: [line(null, 2)] })
    await ok(admin, 'documents.validate', { id: fac.id })
    const av1 = await ok(admin, 'documents.convert', { id: fac.id, to: 'AV' })
    await ok(admin, 'documents.validate', { id: av1.id })
    const av2 = await ok(admin, 'documents.convert', { id: fac.id, to: 'AV' })
    expect(await err(admin, 'documents.validate', { id: av2.id })).toMatch(/dépasseraient/)
    // Avoir partiel tant qu'il reste à créditer : accepté
    const fac2 = await ok(admin, 'documents.save', { type: 'FAC', party_id: clientId, lines: [line(null, 4)] })
    await ok(admin, 'documents.validate', { id: fac2.id })
    const part = await ok(admin, 'documents.convert', { id: fac2.id, to: 'AV' })
    await ok(admin, 'documents.save', { id: part.id, type: 'AV', party_id: clientId, lines: [line(null, 1)] })
    await ok(admin, 'documents.validate', { id: part.id })
  })

  it('facture ou avoir numéroté : jamais supprimé, même annulé', async () => {
    const fac = await ok(admin, 'documents.save', { type: 'FAC', party_id: clientId, lines: [line(null, 1)] })
    await ok(admin, 'documents.validate', { id: fac.id })
    await ok(admin, 'documents.cancel', { id: fac.id, password: 'secret123' })
    expect(await err(admin, 'documents.purge', { id: fac.id, password: 'secret123' })).toMatch(/numéroté/)
    // Un devis annulé peut toujours être supprimé
    const dev = await ok(admin, 'documents.save', { type: 'DEV', party_id: clientId, lines: [line(null, 1)] })
    await ok(admin, 'documents.validate', { id: dev.id })
    await ok(admin, 'documents.cancel', { id: dev.id, password: 'secret123' })
    expect(await ok(admin, 'documents.purge', { id: dev.id, password: 'secret123' })).toBe(true)
  })

  it('document d’origine imposé à la main : refusé', async () => {
    const dev = await ok(admin, 'documents.save', { type: 'DEV', party_id: otherId, lines: [line(null, 1)] })
    await ok(admin, 'documents.validate', { id: dev.id })
    // Autre client, brouillon, ou type qui n'est pas la suite de l'origine
    expect(await err(admin, 'documents.save', { type: 'FAC', party_id: clientId, source_id: dev.id, lines: [line(null, 1)] })).toMatch(/origine invalide/)
    const draft = await ok(admin, 'documents.save', { type: 'DEV', party_id: clientId, lines: [line(null, 1)] })
    expect(await err(admin, 'documents.save', { type: 'FAC', party_id: clientId, source_id: draft.id, lines: [line(null, 1)] })).toMatch(/origine invalide/)
    expect(await err(admin, 'documents.save', { type: 'FF', party_id: otherId, source_id: dev.id, lines: [line(null, 1)] })).toBeTruthy()
  })

  it('facture à total nul : message clair', async () => {
    const fac = await ok(admin, 'documents.save', { type: 'FAC', party_id: clientId, lines: [line(null, 1, 0)] })
    expect(await err(admin, 'documents.validate', { id: fac.id })).toMatch(/total du document est nul/)
  })

  it('factures récurrentes : jamais émises au-delà du jour réel', async () => {
    const { addDays, todayISO } = await import('../src/shared/format')
    await ok(admin, 'recurring.save', { label: 'Maintenance', party_id: clientId, frequency: 'mensuel', next_date: addDays(todayISO(), -3), lines: [{ description: 'Maintenance', quantity: 1, unit_price: 5000, tva_rate: 0 }] })
    const r = await ok(admin, 'recurring.runDue', { today: '2099-01-01' })
    expect(r.created).toHaveLength(1)
  })

  it('date impossible refusée', async () => {
    expect(await err(admin, 'budget.saveForecast', { date: '2026-02-31', label: 'Loyer', amount: -100000 })).toMatch(/Date invalide/)
  })
})

describe('adresses de serveur (application de bureau)', () => {
  it('http seulement sur le réseau local ; copie en ligne toujours en https', async () => {
    const { normalizeServerUrl } = await import('../src/main/backend')
    const { mirrorEndpoint } = await import('../src/main/mirror')
    const { plainHttpAllowed } = await import('../src/shared/format')
    expect(normalizeServerUrl('http://192.168.1.10:8080')).toBe('http://192.168.1.10:8080')
    expect(normalizeServerUrl('http://serveur-bureau:3000')).toBe('http://serveur-bureau:3000')
    expect(() => normalizeServerUrl('http://facturation.exemple.bf')).toThrow(/https/)
    expect(() => normalizeServerUrl('http://41.78.1.2')).toThrow(/https/)
    expect(normalizeServerUrl('facturation.exemple.bf')).toBe('https://facturation.exemple.bf')
    expect(() => mirrorEndpoint('http://invoice.exemple.bf/t/ma_societe')).toThrow(/https/)
    expect(plainHttpAllowed('10.0.0.5')).toBe(true)
    expect(plainHttpAllowed('172.32.0.1')).toBe(false)
    expect(plainHttpAllowed('caisse.local')).toBe(true)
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
