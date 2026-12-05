// IAM INVOICER : décisions de l'audit du 2026-12-05 (points laissés à décider).
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { listBackups, readBackupConfig, runBackup } from '../src/main/autoBackup'
import { BACKUP_MAGIC, BackupPasswordError, decryptBackup, encryptBackup, isEncryptedBackup, openBackup } from '../src/main/backupCrypto'
import { openDb, restoreLocal, type Db } from '../src/main/db'
import { Enterprise, readEnterpriseConfig } from '../src/main/enterprise'
import { call } from '../src/main/router'
import type { Ctx, SessionUser } from '../src/main/services/context'
import { todayISO } from '../src/shared/format'

let db: Db
let admin: Ctx
let clientId = 0
let supplierId = 0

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
const line = (productId: number | null, qty: number, price = 10000, lot_refs = '') => ({ product_id: productId, description: 'Article', quantity: qty, unit_price: price, tva_rate: 18, lot_refs })
const balanceOf = async (prefix: string) =>
  (await ok<any[]>(admin, 'accounting.balance', {})).filter((r) => r.number.startsWith(prefix)).reduce((s, r) => s + r.balance, 0)

beforeAll(async () => {
  db = await openDb({ mode: 'local' })
  const user = await ok<SessionUser>({ db, user: null }, 'auth.setup', { company: { name: 'Décisions SARL', city: 'Ouagadougou' }, username: 'admin', full_name: 'Admin', password: 'secret123' })
  admin = { db, user }
  clientId = (await ok(admin, 'parties.save', { kind: 'client', name: 'Client décisions' })).id
  supplierId = (await ok(admin, 'parties.save', { kind: 'supplier', name: 'Fournisseur décisions' })).id
})
afterAll(async () => {
  await db?.close()
})

describe('M5 — numérotation chronologique', () => {
  const doc = async (type: string, date: string) => (await ok(admin, 'documents.save', { type, date, party_id: type === 'FF' ? supplierId : clientId, lines: [line(null, 1)] })).id

  it('facture datée avant la dernière facture numérotée : refusée, avec la date à respecter', async () => {
    await ok(admin, 'documents.validate', { id: await doc('FAC', '2024-03-10') })
    const early = await doc('FAC', '2024-03-05')
    expect(await err(admin, 'documents.validate', { id: early })).toBe('La date doit être postérieure ou égale au 10/03/2024, date de la dernière facture numérotée.')
    // Toujours brouillon, sans numéro consommé
    expect((await ok(admin, 'documents.get', { id: early })).number).toBeNull()
    // Même jour : accepté, à la suite
    const same = await ok(admin, 'documents.validate', { id: await doc('FAC', '2024-03-10') })
    expect(same.number).toBe('FAC-2024-0002')
    // Autre année = autre série
    await ok(admin, 'documents.validate', { id: await doc('FAC', '2023-12-20') })
  })

  it('avoirs et factures fournisseurs : même règle ; devis et bons de livraison libres', async () => {
    await ok(admin, 'documents.validate', { id: await doc('AV', '2024-05-02') })
    expect(await err(admin, 'documents.validate', { id: await doc('AV', '2024-05-01') })).toMatch(/postérieure ou égale au 02\/05\/2024, date du dernier avoir numéroté/)
    await ok(admin, 'documents.validate', { id: await doc('FF', '2024-04-10') })
    expect(await err(admin, 'documents.validate', { id: await doc('FF', '2024-04-01') })).toMatch(/10\/04\/2024, date de la dernière facture fournisseur numérotée/)
    await ok(admin, 'documents.validate', { id: await doc('DEV', '2024-02-01') })
    await ok(admin, 'documents.validate', { id: await doc('DEV', '2024-01-01') })
  })
})

describe('M7 — cession d’une immobilisation', () => {
  it('cession sans dotation antérieure : rattrapage unique, jamais plus que la base amortissable', async () => {
    const a = await ok(admin, 'assets.save', { name: 'Groupe électrogène', account: '245', acquisition_date: '2024-01-01', value: 1000000, duration_years: 2, post_acquisition: '481' })
    const d = await ok(admin, 'assets.dispose', { id: a.id, date: '2025-06-30', scrap: true })
    expect(d.net).toBe(250000)
    // L'exercice 2024 a été doté par la sortie : il ne l'est pas une seconde fois
    expect(await err(admin, 'assets.postYear', { year: 2024 })).toMatch(/Aucune dotation/)
    expect(await balanceOf('2845')).toBe(0)
    expect(await balanceOf('245')).toBe(0)
    expect(await balanceOf('681')).toBe(750000)
  })

  it('sortie en cours d’exercice après la dotation de l’année entière : excédent contre-passé', async () => {
    const a = await ok(admin, 'assets.save', { name: 'Camion benne', account: '245', acquisition_date: '2024-01-01', value: 1000000, duration_years: 2, post_acquisition: '481' })
    expect((await ok(admin, 'assets.postYear', { year: 2024 })).total).toBe(500000)
    expect((await ok(admin, 'assets.postYear', { year: 2025 })).total).toBe(500000)
    const d = await ok(admin, 'assets.dispose', { id: a.id, date: '2025-06-30', price: 300000, method: 'Virement' })
    expect(d).toMatchObject({ net: 250000, result: 50000 })
    expect(await balanceOf('2845')).toBe(0)
    expect(await balanceOf('245')).toBe(0)
    // 750 000 pour le groupe électrogène + 750 000 pour le camion (500 000 + 250 000)
    expect(await balanceOf('681')).toBe(1500000)
    expect(await balanceOf('812')).toBe(500000)
    const posted = await db.one<{ s: number }>('SELECT SUM(amount)::float AS s FROM asset_postings WHERE asset_id = $1', [a.id])
    expect(posted!.s).toBe(750000)
  })
})

describe('M9 — lots et numéros de série à la vente', () => {
  it('numéro de série : exigé, un par unité, jamais deux fois', async () => {
    const p = await ok(admin, 'products.save', { kind: 'produit', name: 'Onduleur 3 kVA', sale_price: 100000, purchase_price: 60000, tva_rate: 18, tracking: 'serie' })
    const br = await ok(admin, 'documents.save', { type: 'BR', party_id: supplierId, lines: [line(p.id, 2, 60000, 'OND-01, OND-02')] })
    await ok(admin, 'documents.validate', { id: br.id })
    const bl = await ok(admin, 'documents.save', { type: 'BL', party_id: clientId, lines: [line(p.id, 1, 100000)] })
    expect(await err(admin, 'documents.validate', { id: bl.id })).toMatch(/Onduleur 3 kVA » est suivi par numéro de série : saisissez 1 numéro/)
    const twice = await ok(admin, 'documents.save', { type: 'BL', party_id: clientId, lines: [line(p.id, 2, 100000, 'OND-01, OND-01')] })
    expect(await err(admin, 'documents.validate', { id: twice.id })).toMatch(/OND-01 .* deux fois/)
    const good = await ok(admin, 'documents.save', { type: 'BL', party_id: clientId, lines: [line(p.id, 1, 100000, 'OND-02')] })
    await ok(admin, 'documents.validate', { id: good.id })
    const lots = await ok<any[]>(admin, 'stock.lots', { productId: p.id, withEmpty: true })
    expect(lots.find((l) => l.lot === 'OND-02').qty).toBe(0)
  })

  it('lot : exigé et existant dans le dépôt', async () => {
    const p = await ok(admin, 'products.save', { kind: 'produit', name: 'Peinture 20 L', sale_price: 30000, purchase_price: 20000, tva_rate: 18, tracking: 'lot' })
    await ok(admin, 'stock.adjust', { productId: p.id, quantity: 5, note: 'Stock initial', lots: [{ lot: 'PT-2026-01', qty: 5, expiry: '2027-06-30' }] })
    const none = await ok(admin, 'documents.save', { type: 'FAC', party_id: clientId, lines: [line(p.id, 2, 30000)] })
    expect(await err(admin, 'documents.validate', { id: none.id })).toMatch(/suivi par lot : indiquez le lot/)
    const unknown = await ok(admin, 'documents.save', { type: 'FAC', party_id: clientId, lines: [line(p.id, 2, 30000, 'PT-INCONNU')] })
    expect(await err(admin, 'documents.validate', { id: unknown.id })).toMatch(/introuvable ou insuffisant/)
    const good = await ok(admin, 'documents.save', { type: 'FAC', party_id: clientId, lines: [line(p.id, 2, 30000, 'PT-2026-01')] })
    await ok(admin, 'documents.validate', { id: good.id })
  })
})

describe('M12 — retenue à la source', () => {
  it('mode réservé : un règlement ordinaire ne peut pas se faire passer pour une retenue', async () => {
    const fac = await ok(admin, 'documents.save', { type: 'FAC', party_id: clientId, lines: [line(null, 1)] })
    await ok(admin, 'documents.validate', { id: fac.id })
    for (const method of ['Retenue à la source', 'retenue a la source', ' RETENUE À LA SOURCE. '])
      expect(await err(admin, 'payments.add', { document_id: fac.id, amount: 1000, method })).toMatch(/réservé aux retenues/)
    await ok(admin, 'payments.add', { document_id: fac.id, amount: 1000, method: 'Espèces' })
  })

  it('retenue retirée : tracée au journal, la facture redevient due et la retenue sort de la déclaration', async () => {
    await ok(admin, 'taxes.save', { code: 'RAS-DEC', label: 'Retenue décisions', kind: 'withholding', base: 'ht', rate: 5, account_sale: '449', account_purchase: '447', applies_to: 'both' })
    const fac = await ok(admin, 'documents.save', { type: 'FAC', party_id: clientId, lines: [{ ...line(null, 1, 100000), tva_rate: 0 }], taxes: ['RAS-DEC'] })
    const doc = await ok(admin, 'documents.validate', { id: fac.id })
    const retenue = doc.payments.find((p: any) => p.method === 'Retenue à la source')
    expect(retenue.amount).toBe(5000)
    const month = todayISO().slice(0, 7)
    const suffered = async () => (await ok(admin, 'declarations.month', { month })).withholdings.suffered.find((g: any) => g.code === 'RAS-DEC')?.amount ?? 0
    expect(await suffered()).toBe(5000)
    await ok(admin, 'payments.delete', { id: retenue.id, password: 'secret123' })
    expect(await suffered()).toBe(0)
    expect((await ok(admin, 'documents.get', { id: fac.id })).paid).toBe(0)
    const log = await ok<any[]>(admin, 'reports.audit', {})
    expect(log.some((l) => l.entity === 'paiement' && l.action === 'suppression' && /Retenue à la source RAS-DEC de 5000 sur FAC-/.test(l.details))).toBe(true)
  })
})

describe('M14 — divers', () => {
  it('devis créé depuis une opportunité : taux de TVA des réglages de la société', async () => {
    await ok(admin, 'settings.save', { default_tva: 10 })
    try {
      const o = await ok(admin, 'crm.save', { title: 'Équipement salle informatique', prospect_name: 'Lycée Wendpanga', amount: 110000 })
      const q = await ok(admin, 'crm.createQuote', { id: o.id })
      const dev = await ok(admin, 'documents.get', { id: q.documentId })
      expect(dev.lines[0].tva_rate).toBe(10)
      expect(dev.total_ttc).toBe(110000)
    } finally {
      await ok(admin, 'settings.save', { default_tva: 18 })
    }
  })

  it('marge des ventes : coût enregistré à la sortie, pas le coût moyen d’aujourd’hui', async () => {
    const p = await ok(admin, 'products.save', { kind: 'produit', name: 'Câble réseau 305 m', sale_price: 3000, tva_rate: 18 })
    await ok(admin, 'stock.adjust', { productId: p.id, quantity: 10, unitCost: 1000, note: 'Achat' })
    const fac = await ok(admin, 'documents.save', { type: 'FAC', party_id: clientId, lines: [{ ...line(p.id, 2, 3000), description: 'Câble réseau 305 m' }] })
    await ok(admin, 'documents.validate', { id: fac.id })
    // Achat suivant plus cher : le coût moyen du stock monte, pas le coût de la vente déjà faite
    await ok(admin, 'stock.adjust', { productId: p.id, quantity: 10, unitCost: 3000, note: 'Achat' })
    const today = todayISO()
    const r = await ok(admin, 'reports.sales', { from: today, to: today })
    expect(r.byProduct.find((x: any) => x.name === 'Câble réseau 305 m')).toMatchObject({ qty: 2, ht: 6000, cost: 2000 })
  })

  it('transfert entre dépôts : le lot garde sa date de péremption', async () => {
    const p = await ok(admin, 'products.save', { kind: 'produit', name: 'Vaccin aviaire', sale_price: 5000, tva_rate: 0, tracking: 'lot' })
    await ok(admin, 'stock.adjust', { productId: p.id, quantity: 6, note: 'Réception', lots: [{ lot: 'VA-77', qty: 6, expiry: '2027-01-31' }] })
    const w = await ok(admin, 'stock.saveWarehouse', { code: 'KDG', name: 'Dépôt de Koudougou' })
    await ok(admin, 'stock.transfer', { from: 1, to: w.id, lines: [{ productId: p.id, quantity: 2, lot: 'VA-77' }] })
    const there = await ok<any[]>(admin, 'stock.lots', { productId: p.id, warehouseId: w.id })
    expect(there[0]).toMatchObject({ lot: 'VA-77', qty: 2, expiry: '2027-01-31' })
  })

  it('import : cellules vides ou numériques ne font plus planter l’import', async () => {
    const p = await ok(admin, 'products.save', { kind: 'produit', name: 'Clous 10 cm', sale_price: 500, tva_rate: 18 })
    const ref = (await db.one<{ ref: string }>('SELECT ref FROM products WHERE id = $1', [p.id]))!.ref
    const r = await ok(admin, 'imports.run', { kind: 'stock', rows: [{ ref, quantity: 4, warehouse: null, unit_cost: null }, { ref, quantity: '2', warehouse: 77 }, 'texte'] })
    expect(r.created).toBe(1)
    expect(r.errors).toEqual([{ line: 3, message: 'dépôt « 77 » inconnu.' }, { line: 4, message: 'ligne illisible.' }])
    const e = await ok(admin, 'imports.run', { kind: 'employees', rows: [{ first_name: 'Awa', last_name: 'Sawadogo', hire_date: '2025-01-06', base_salary: 150000, category: 2, housing: null }] })
    expect(e.created).toBe(1)
  })

  it('brouillon modifié sans préciser le dépôt : il garde le sien (duplication comprise)', async () => {
    const w = await ok(admin, 'stock.saveWarehouse', { code: 'BOBO', name: 'Dépôt de Bobo-Dioulasso' })
    const d = await ok(admin, 'documents.save', { type: 'DEV', party_id: clientId, warehouse_id: w.id, lines: [line(null, 1)] })
    await ok(admin, 'documents.save', { id: d.id, type: 'DEV', party_id: clientId, lines: [line(null, 2)] })
    expect((await ok(admin, 'documents.get', { id: d.id })).warehouse_id).toBe(w.id)
    const copy = await ok(admin, 'documents.duplicate', { id: d.id })
    expect((await ok(admin, 'documents.get', { id: copy.id })).warehouse_id).toBe(w.id)
  })

  it('expression de besoin commandée deux fois en même temps : un seul bon de commande', async () => {
    const req = await ok(admin, 'requests.save', { title: 'Cartouches d’encre', lines: [{ description: 'Cartouche noire', quantity: 4, unit_price: 15000 }], submit: true })
    await ok(admin, 'requests.decide', { id: req.id, approve: true })
    await ok(admin, 'requests.decide', { id: req.id, approve: true })
    const r = await ok(admin, 'requests.get', { id: req.id })
    const results = await Promise.all([1, 2].map(() => call(admin, 'requests.order', { id: req.id, supplier_id: supplierId })))
    expect(results.filter((x) => x.ok)).toHaveLength(1)
    expect(await db.query("SELECT id FROM documents WHERE type = 'BC' AND reference = $1", [r.number])).toHaveLength(1)
  })
})

describe('B4 — serveur de l’entreprise', () => {
  it('« Seulement cet ordinateur » : écoute sur 127.0.0.1 et n’annonce que cette adresse', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iam-ent-'))
    const ent = new Enterprise({ configPath: join(dir, 'serveur.json'), db: () => db, version: 't', webRoot: dir })
    const port = 20000 + Math.floor(Math.random() * 20000)
    try {
      const on = await ent.save({ serve: true, port, localOnly: true })
      expect(on).toMatchObject({ listening: true, localOnly: true, host: '127.0.0.1', addresses: [`http://127.0.0.1:${port}`], error: null })
      expect((await fetch(`http://127.0.0.1:${port}/api/status`)).status).toBe(200)
      expect(readEnterpriseConfig(join(dir, 'serveur.json')).localOnly).toBe(true)
      // Retour au partage sur le réseau : écoute sur toutes les interfaces
      const net = await ent.save({ localOnly: false })
      expect(net).toMatchObject({ listening: true, localOnly: false, host: '0.0.0.0' })
    } finally {
      await ent.stop()
    }
  })
})

describe('B7 — sauvegardes chiffrées', () => {
  const plain = Buffer.from('archive de la base : données de la société')

  it('chiffrement : aller-retour, mauvais mot de passe et fichier modifié refusés', async () => {
    const enc = await encryptBackup(plain, 'phrase-secrète')
    expect(enc.subarray(0, 8).equals(BACKUP_MAGIC)).toBe(true)
    expect(isEncryptedBackup(enc)).toBe(true)
    expect(enc.includes(plain)).toBe(false)
    expect((await decryptBackup(enc, 'phrase-secrète')).equals(plain)).toBe(true)
    await expect(decryptBackup(enc, 'autre-phrase')).rejects.toBeInstanceOf(BackupPasswordError)
    await expect(decryptBackup(enc, 'autre-phrase')).rejects.toThrow('Mot de passe incorrect, ou sauvegarde endommagée.')
    // Sel, vecteur ou données modifiés : refusés (en-tête authentifié avec les données)
    for (const at of [20, 30, enc.length - 1]) {
      const bad = Buffer.from(enc)
      bad[at] ^= 1
      await expect(decryptBackup(bad, 'phrase-secrète')).rejects.toThrow(/Mot de passe incorrect/)
    }
    // Paramètres de dérivation forgés pour épuiser la mémoire : refusés avant tout calcul
    const forged = Buffer.from(enc)
    forged[8] = 30
    await expect(decryptBackup(forged, 'phrase-secrète')).rejects.toThrow(/format inconnu/)
    // Mot de passe trop court : refusé au chiffrement
    await expect(encryptBackup(plain, 'court')).rejects.toThrow(/au moins 8 caractères/)
  })

  it('sauvegarde en clair : reconnue comme telle et restaurable sans mot de passe', async () => {
    const gz = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 1, 2, 3])
    expect(isEncryptedBackup(gz)).toBe(false)
    expect((await openBackup(gz)).equals(gz)).toBe(true)
    await expect(openBackup(await encryptBackup(plain, 'phrase-secrète'))).rejects.toThrow(/Saisissez le mot de passe/)
  })

  it('sauvegarde automatique avec mot de passe : fichier .enc illisible sans lui, restaurable avec lui', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iam-bk-enc-'))
    const cfg = { ...readBackupConfig(join(dir, 'absent.json'), dir), keep: 5 }
    const { file } = await runBackup(db, cfg, 'phrase-secrète')
    expect(file).toMatch(/iam-invoicer-\d{8}-\d{4}\.tar\.gz\.enc$/)
    expect(listBackups(dir).map((f) => f.name)).toEqual([file.split(/[\\/]/).pop()])
    const bytes = readFileSync(file)
    expect(isEncryptedBackup(bytes)).toBe(true)
    expect(bytes[0] === 0x1f && bytes[1] === 0x8b).toBe(false) // pas une archive gzip en clair
    const archive = await openBackup(bytes, 'phrase-secrète')
    expect(archive[0] === 0x1f && archive[1] === 0x8b).toBe(true)
    const restored = join(dir, 'data')
    await restoreLocal(new Blob([new Uint8Array(archive)]), restored)
    const copy = await openDb({ mode: 'local', dataDir: restored })
    try {
      expect((await copy.query<{ username: string }>('SELECT username FROM users')).map((u) => u.username)).toContain('admin')
    } finally {
      await copy.close()
    }
  })
})
