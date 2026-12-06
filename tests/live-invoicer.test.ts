// Graphique en direct du tableau de bord d'IAM INVOICER : les encaissements de la journée (heure par
// heure, contre la veille) et du mois (jour par jour, contre le mois précédent).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDb, type Db } from '../src/main/db'
import { call } from '../src/main/router'
import type { Ctx, SessionUser } from '../src/main/services/context'

let db: Db
let admin: Ctx
let factureId: number
let achatId: number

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

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const last = (list: number[]) => list[list.length - 1]

beforeAll(async () => {
  db = await openDb({ mode: 'local' })
  const anon: Ctx = { db, user: null }
  const user = await ok<SessionUser>(anon, 'auth.setup', {
    company: { name: 'Essai en direct', city: 'Ouagadougou' },
    username: 'Admin',
    full_name: 'Administrateur',
    password: 'secret123'
  })
  admin = { db, user }
  const client = await ok(admin, 'parties.save', { kind: 'client', name: 'Client essai' })
  const fournisseur = await ok(admin, 'parties.save', { kind: 'supplier', name: 'Fournisseur essai' })
  const prestation = await ok(admin, 'products.save', { kind: 'prestation', name: 'Prestation', sale_price: 100000, purchase_price: 0, tva_rate: 18 })
  const fac = await ok(admin, 'documents.save', { type: 'FAC', party_id: client.id, lines: [{ product_id: prestation.id, description: 'Prestation', quantity: 10, unit_price: 100000, tva_rate: 18 }] })
  await ok(admin, 'documents.validate', { id: fac.id })
  factureId = fac.id
  const ff = await ok(admin, 'documents.save', { type: 'FF', party_id: fournisseur.id, lines: [{ product_id: prestation.id, description: 'Sous-traitance', quantity: 1, unit_price: 400000, tva_rate: 18 }] })
  await ok(admin, 'documents.validate', { id: ff.id })
  achatId = ff.id
})

afterAll(async () => {
  await db?.close()
})

describe('INVOICER — graphique en direct des encaissements', () => {
  it('journée : les encaissements du jour, la veille en comparaison, les décaissements à part', async () => {
    const now = new Date()
    const hier = iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
    const avant = await ok(admin, 'live.stats', { period: 'day' })
    expect(avant.period).toBe('day')
    expect(avant.size).toBe(24)
    expect(avant.current[0]).toBe(0)
    expect(avant.previous).toHaveLength(25)

    await ok(admin, 'payments.add', { document_id: factureId, amount: 200000, method: 'Orange Money' })
    // Saisi aujourd'hui pour la veille : il compte dans la veille, dès sa première heure
    await ok(admin, 'payments.add', { document_id: factureId, amount: 50000, method: 'Virement', date: hier })
    // Règlement d'un fournisseur : une sortie, pas un encaissement
    await ok(admin, 'payments.add', { document_id: achatId, amount: 90000, method: 'Virement' })

    const apres = await ok(admin, 'live.stats', { period: 'day' })
    expect(apres.now.value - avant.now.value).toBe(200000)
    expect(last(apres.previous) - last(avant.previous)).toBe(50000)
    expect(apres.reference - avant.reference).toBe(50000)
    expect(apres.previous[1] - avant.previous[1]).toBe(50000)
    // L'instant présent est sur l'axe de la journée, après la dernière heure franchie
    expect(apres.now.x).toBeGreaterThanOrEqual(apres.current.length - 1)
    expect(apres.now.x).toBeLessThanOrEqual(24)
    // Sans période précisée : la journée
    expect((await ok(admin, 'live.stats')).period).toBe('day')
  })

  it('mois : le cumul du mois est celui du tableau de bord, le mois précédent en comparaison', async () => {
    const now = new Date()
    const debutMoisDernier = iso(new Date(now.getFullYear(), now.getMonth() - 1, 1))
    const avant = await ok(admin, 'live.stats', { period: 'month' })
    await ok(admin, 'payments.add', { document_id: factureId, amount: 70000, method: 'Chèque', date: debutMoisDernier })
    const apres = await ok(admin, 'live.stats', { period: 'month' })
    expect(apres.period).toBe('month')
    expect(apres.size).toBeGreaterThanOrEqual(28)
    expect(apres.size).toBeLessThanOrEqual(31)
    expect(last(apres.previous) - last(avant.previous)).toBe(70000)
    // Encaissé le 1er du mois dernier : déjà là « à la même date », quel que soit le jour
    expect(apres.reference - avant.reference).toBe(70000)
    expect(apres.now.value).toBe(avant.now.value)
    const board = await ok(admin, 'reports.dashboard')
    expect(apres.now.value).toBe(board.cashIn)
  })

  it('réservé à une session ouverte', async () => {
    expect(await err({ db, user: null }, 'live.stats', { period: 'day' })).toMatch(/Session/)
  })
})
