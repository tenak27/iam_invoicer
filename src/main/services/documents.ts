// Documents commerciaux : devis, livraisons, factures, avoirs (ventes) et
// commandes, réceptions, factures fournisseurs (achats).
//
// Cycle de vie : brouillon (modifiable, sans numéro) → validé (numéroté, figé,
// stock mis à jour) → éventuellement annulé. Les factures et avoirs validés ne
// s'annulent pas : on corrige une facture par un avoir.

import { assertPeriodOpen } from './fiscal'
import { randomBytes } from 'node:crypto'
import { DOC_TYPES, LIST_LIMITS, lineHT, type DocType, type LineInput } from '@shared/domain'
import { computeFullTotals, WITHHOLDING_METHOD, type AppliedTax, type TaxDef } from '@shared/taxes'
import { resolveTaxes } from './taxes'
import { addDays, formatDate, searchText, todayISO } from '@shared/format'
import type { Db } from '../db'
import { AppError, audit, fail, isoDate, num, str, type Ctx } from './context'
import { requireConfirm } from './auth'
import { getSettings } from './settings'
import { applyStockMovement, lineLots, lockProducts, moveLots, parseRefs } from './stock'
import { postDocument, postPayment, removeSourceEntry } from './accounting'
import { certify } from './secef'

function checkType(type: string): asserts type is DocType {
  if (!(type in DOC_TYPES)) fail('Type de document inconnu.')
}

const PAID_SQL = 'COALESCE((SELECT SUM(amount) FROM payments WHERE document_id = d.id), 0)'

export async function listDocuments(
  ctx: Ctx,
  args: { types: DocType[]; search?: string; status?: string; from?: string; to?: string; partyId?: number; unpaidOnly?: boolean }
) {
  const search = `%${str(args.search).toLowerCase()}%`
  return ctx.db.query(
    `SELECT d.id, d.type, d.number, d.status, d.date, d.due_date, d.reference, d.total_ht, d.total_tva, d.total_ttc,
            d.party_id, p.name AS party_name, p.code AS party_code, ${PAID_SQL} AS paid
     FROM documents d JOIN parties p ON p.id = d.party_id
     WHERE d.type = ANY($1)
       AND (lower(COALESCE(d.number, '')) LIKE $2 OR lower(p.name) LIKE $2 OR lower(d.reference) LIKE $2)
       AND ($3 = '' OR d.status = $3)
       AND ($4 = '' OR d.date >= $4)
       AND ($5 = '' OR d.date <= $5)
       AND ($6::int IS NULL OR d.party_id = $6)
       AND (NOT $7 OR (d.status = 'valide' AND d.total_ttc > ${PAID_SQL}))
     ORDER BY d.date DESC, d.id DESC
     LIMIT ${LIST_LIMITS.documents}`,
    [args.types, search, str(args.status), str(args.from), str(args.to), args.partyId ?? null, !!args.unpaidOnly]
  )
}

/** Texte d'une ligne ramené à la forme de `searchText` (minuscules, sans accents, « œ » ni ponctuation), côté base. */
const FOLDED_DESCRIPTION = `regexp_replace(replace(translate(lower(l.description), 'àâäáãåçéèêëíìîïñóòôöõúùûüýÿ', 'aaaaaaceeeeiiiinooooouuuuyy'), 'œ', 'oe'), '[^[:alnum:][:space:]]', '', 'g')`

/**
 * Désignations libres déjà saisies sur les documents du même côté (ventes ou achats), retrouvées
 * pendant la saisie d'une ligne : chaque mot tapé doit y figurer, accents et majuscules ignorés.
 * Renvoie le dernier prix et le dernier taux de TVA appliqués. Les lignes liées au catalogue n'y
 * sont pas : l'article se retrouve dans le catalogue.
 */
export async function searchDesignations(ctx: Ctx, args: { type: DocType; q?: string }) {
  checkType(args?.type)
  const side = DOC_TYPES[args.type].side
  const types = (Object.keys(DOC_TYPES) as DocType[]).filter((t) => DOC_TYPES[t].side === side)
  // Lettres et chiffres seulement : ni ponctuation ni jokers de LIKE (« % », « _ »)
  const words = searchText(str(args.q)).split(/\s+/).filter((w) => w.length > 1).slice(0, 6)
  if (!words.length) return []
  const params: unknown[] = [types]
  const conds = words.map((w) => {
    params.push(`%${w}%`)
    return `${FOLDED_DESCRIPTION} LIKE $${params.length}`
  })
  return ctx.db.query<{ description: string; uses: number; last_date: string; unit_price: number; tva_rate: number }>(
    `SELECT l.description, COUNT(*)::int AS uses, MAX(d.date) AS last_date,
            (array_agg(l.unit_price ORDER BY d.date DESC, l.id DESC))[1] AS unit_price,
            (array_agg(l.tva_rate ORDER BY d.date DESC, l.id DESC))[1] AS tva_rate
     FROM document_lines l JOIN documents d ON d.id = l.document_id
     WHERE d.type = ANY($1) AND d.status <> 'annule' AND l.product_id IS NULL AND ${conds.join(' AND ')}
     GROUP BY l.description
     ORDER BY MAX(d.date) DESC, COUNT(*) DESC
     LIMIT 8`,
    params
  )
}

export async function getDocument(ctx: Ctx, args: { id: number }) {
  return loadDocument(ctx.db, args.id)
}

export async function loadDocument(db: Db, id: number) {
  const doc = await db.one(
    `SELECT d.*, ${PAID_SQL} AS paid, u.full_name AS created_by_name, s.number AS source_number, s.type AS source_type
     FROM documents d
     LEFT JOIN users u ON u.id = d.created_by
     LEFT JOIN documents s ON s.id = d.source_id
     WHERE d.id = $1`,
    [id]
  )
  if (!doc) fail('Document introuvable.')
  const [party, lines, payments, children] = await Promise.all([
    db.one('SELECT * FROM parties WHERE id = $1', [doc.party_id]),
    db.query(
      `SELECT l.*, p.ref AS product_ref, p.unit AS product_unit, p.kind AS product_kind
       FROM document_lines l LEFT JOIN products p ON p.id = l.product_id
       WHERE l.document_id = $1 ORDER BY l.position`,
      [id]
    ),
    db.query('SELECT * FROM payments WHERE document_id = $1 ORDER BY date, id', [id]),
    db.query('SELECT id, type, number, status, date, total_ttc FROM documents WHERE source_id = $1 ORDER BY id', [id])
  ])
  return { ...doc, party, lines, payments, children }
}

/** Plafond d'une quantité, d'un prix et d'un montant de ligne (mille milliards). */
const MAX_AMOUNT = 1e12

function cleanLines(raw: any[]): (LineInput & { lot_refs: string })[] {
  const lines = (Array.isArray(raw) ? raw : [])
    .map((l) => ({
      product_id: l.product_id ? Number(l.product_id) : null,
      description: str(l.description),
      quantity: num(l.quantity),
      unit_price: num(l.unit_price),
      discount: Math.min(100, Math.max(0, num(l.discount))),
      tva_rate: Math.max(0, num(l.tva_rate)),
      lot_refs: str(l.lot_refs)
    }))
    .filter((l) => l.description || l.product_id)
  for (const l of lines) {
    if (!l.description) fail('Chaque ligne doit avoir une désignation.')
    if (l.quantity <= 0) fail(`Quantité invalide pour « ${l.description} ».`)
    if (l.unit_price < 0) fail(`Prix invalide pour « ${l.description} ».`)
    // Faute de frappe (un numéro de téléphone dans la quantité…) : au-delà, les totaux n'ont plus de sens
    if (l.quantity > MAX_AMOUNT || l.unit_price > MAX_AMOUNT || l.quantity * l.unit_price > MAX_AMOUNT) fail(`Montant trop élevé pour « ${l.description} » : vérifiez la quantité et le prix.`)
  }
  return lines
}

async function writeLines(db: Db, docId: number, lines: (LineInput & { lot_refs?: string })[], taxes: Omit<TaxDef, 'auto' | 'active' | 'applies_to'>[]) {
  await db.query('DELETE FROM document_lines WHERE document_id = $1', [docId])
  let pos = 0
  for (const l of lines) {
    await db.query(
      `INSERT INTO document_lines (document_id, position, product_id, description, quantity, unit_price, discount, tva_rate, total_ht, lot_refs)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [docId, pos++, l.product_id, l.description, l.quantity, l.unit_price, l.discount, l.tva_rate, lineHT(l), l.lot_refs ?? '']
    )
  }
  const t = computeFullTotals(lines, taxes)
  await db.query(
    'UPDATE documents SET total_ht=$1, total_tva=$2, total_ttc=$3, total_taxes=$4, total_withheld=$5, taxes=$6, updated_at=now() WHERE id=$7',
    [t.ht, t.tva, t.ttc, t.additions, t.withheld, JSON.stringify(t.taxes), docId]
  )
}

/** Taxes d'un document : retenues à la source seulement sur les pièces réglées par un tiers (pas sur un avoir). */
async function documentTaxes(db: Db, type: DocType, requested: unknown, existingId?: number) {
  const side = DOC_TYPES[type].side === 'purchase' ? 'purchase' : 'sale'
  let codes = requested
  if (codes === undefined && existingId) {
    // Modification sans changer les taxes : on garde celles du brouillon.
    const row = await db.one<{ taxes: AppliedTax[] }>('SELECT taxes FROM documents WHERE id = $1', [existingId])
    codes = (row?.taxes ?? []).map((t) => t.code)
  }
  const defs = await resolveTaxes(db, side, codes)
  return type === 'AV' ? defs.filter((t) => t.kind !== 'withholding') : defs
}

/**
 * Création ou modification d'un brouillon. Exception : un devis validé peut être corrigé par un
 * administrateur (il garde son numéro). Un devis n'a d'effet ni sur le stock ni en comptabilité ;
 * il reste figé dès que le client l'a signé ou qu'il a été transformé en commande ou en facture.
 */
export async function saveDocument(ctx: Ctx, input: any): Promise<{ id: number }> {
  return ctx.db.tx(async (db) => {
    let type: string = input.type
    let revised: string | null = null
    let currentWarehouse: number | null = null
    if (input.id) {
      const existing = await db.one('SELECT type, status, number, warehouse_id FROM documents WHERE id = $1 FOR UPDATE', [input.id])
      if (!existing) fail('Document introuvable.')
      currentWarehouse = existing.warehouse_id
      if (existing.status === 'valide' && existing.type === 'DEV') {
        if (ctx.user?.role !== 'admin') fail('Un devis validé ne peut être modifié que par un administrateur.')
        if (await db.one('SELECT 1 FROM signatures WHERE document_id = $1', [input.id])) fail('Ce devis a été signé par le client : il ne peut plus être modifié. Dupliquez-le pour établir un nouveau devis.')
        const child = await db.one<{ number: string | null }>("SELECT number FROM documents WHERE source_id = $1 AND status <> 'annule' ORDER BY id LIMIT 1", [input.id])
        if (child) fail(`Ce devis a déjà été transformé (${child.number ?? 'document en brouillon'}) : il ne peut plus être modifié.`)
        revised = existing.number
      } else if (existing.status !== 'brouillon') fail('Seul un brouillon peut être modifié.')
      type = existing.type
    }
    checkType(type)
    const info = DOC_TYPES[type]
    const party = await db.one('SELECT id, kind, payment_terms FROM parties WHERE id = $1', [input.party_id])
    if (!party) fail(info.side === 'sale' ? 'Choisissez un client.' : 'Choisissez un fournisseur.')
    if ((info.side === 'sale') !== (party.kind === 'client')) fail('Le tiers ne correspond pas au type de document.')
    const date = isoDate(input.date, todayISO())
    let due: string | null = isoDate(input.due_date, '') || null
    if (!due && info.payable) due = addDays(date, party.payment_terms)
    const lines = cleanLines(input.lines)
    // Dépôt non précisé à la modification (API, saisie hors ligne…) : on garde celui du brouillon
    const warehouse = Number(input.warehouse_id) || currentWarehouse || 1
    if (!(await db.one('SELECT 1 FROM warehouses WHERE id = $1 AND active', [warehouse]))) fail('Dépôt inconnu ou inactif.')
    const project = input.project_id ? Number(input.project_id) : null

    // Signataire choisi pour ce document (une des signatures enregistrées) ; vide = celui par défaut
    const signer = str(input.signatory_id).slice(0, 40) || null

    let id: number = input.id
    if (id) {
      await db.query('UPDATE documents SET party_id=$1, date=$2, due_date=$3, reference=$4, notes=$5, warehouse_id=$6, project_id=$7, signatory_id=$8 WHERE id=$9', [
        party.id, date, due, str(input.reference), str(input.notes), warehouse, project, signer, id
      ])
    } else {
      // Document d'origine : seulement une pièce validée du même tiers dont ce type est la suite (sinon le
      // lien servirait à éviter une sortie de stock ou à bloquer l'annulation d'un document sans rapport)
      let sourceId: number | null = null
      if (input.source_id != null && input.source_id !== '') {
        const src = await db.one<{ id: number; type: DocType; status: string; party_id: number }>('SELECT id, type, status, party_id FROM documents WHERE id = $1', [Number(input.source_id) || 0])
        if (!src || src.status !== 'valide' || !DOC_TYPES[src.type]?.convertsTo.includes(type as DocType) || src.party_id !== party.id)
          fail("Document d'origine invalide : utilisez « Transformer » depuis le document validé.")
        sourceId = src.id
      }
      const row = await db.one<{ id: number }>(
        `INSERT INTO documents (type, party_id, date, due_date, reference, notes, source_id, created_by, warehouse_id, project_id, signatory_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [type, party.id, date, due, str(input.reference), str(input.notes), sourceId, ctx.user?.id ?? null, warehouse, project, signer]
      )
      id = row!.id
      await audit(db, ctx, 'creation', type, id)
    }
    await writeLines(db, id, lines, await documentTaxes(db, type as DocType, input.taxes, input.id ? id : undefined))
    if (revised) await audit(db, ctx, 'modification', type, id, `${revised} modifié après validation`)
    return { id }
  })
}

/**
 * Enregistre le brouillon puis, si `validate` est demandé, le valide dans la foulée (un seul appel :
 * une saisie faite hors connexion est ainsi envoyée et validée à la synchronisation).
 * Si la validation est refusée, le brouillon reste enregistré et le motif est renvoyé.
 */
export async function saveAndMaybeValidate(ctx: Ctx, input: any): Promise<{ id: number; validated?: boolean; error?: string }> {
  const { id } = await saveDocument(ctx, input)
  if (!input?.validate) return { id }
  // Devis validé corrigé par un administrateur : il est déjà validé, rien à refaire
  if ((await ctx.db.one<{ status: string }>('SELECT status FROM documents WHERE id = $1', [id]))?.status === 'valide') return { id, validated: true }
  try {
    await validateDocument(ctx, { id, applyStock: input.applyStock })
    return { id, validated: true }
  } catch (e) {
    if (!(e instanceof AppError)) throw e
    return { id, validated: false, error: e.message }
  }
}

export async function deleteDraft(ctx: Ctx, args: { id: number }) {
  return ctx.db.tx(async (db) => {
    const doc = await db.one('SELECT status, type FROM documents WHERE id = $1 FOR UPDATE', [args.id])
    if (!doc) fail('Document introuvable.')
    if (doc.status !== 'brouillon') fail('Seul un brouillon peut être supprimé.')
    await db.query('UPDATE documents SET source_id = NULL WHERE source_id = $1', [args.id])
    await db.query('DELETE FROM documents WHERE id = $1', [args.id])
    await audit(db, ctx, 'suppression', doc.type, args.id)
    return true
  })
}

/** Administrateur : supprime définitivement un document annulé (le journal d'activité garde la trace de son numéro). */
export async function purgeDocument(ctx: Ctx, args: { id: number; password?: string; assertion?: any }) {
  if (ctx.user?.role !== 'admin') fail("Seul l'administrateur peut supprimer un document annulé.")
  await requireConfirm(ctx, { password: args?.password, assertion: args?.assertion })
  return ctx.db.tx(async (db) => {
    const doc = await db.one('SELECT status, type, number FROM documents WHERE id = $1 FOR UPDATE', [args.id])
    if (!doc) fail('Document introuvable.')
    if (doc.status !== 'annule') fail("Annulez d'abord le document avant de le supprimer.")
    // Pièce comptable numérotée : conservée même annulée (pas de trou dans la numérotation des factures)
    if (doc.number && ['FAC', 'AV', 'FF'].includes(doc.type)) fail('Une facture ou un avoir numéroté reste conservé, même annulé : la numérotation ne doit pas avoir de trou.')
    await db.query('UPDATE documents SET source_id = NULL WHERE source_id = $1', [args.id])
    await db.query('UPDATE stock_movements SET document_id = NULL WHERE document_id = $1', [args.id])
    await db.query('UPDATE payments SET document_id = NULL WHERE document_id = $1', [args.id])
    await db.query('DELETE FROM documents WHERE id = $1', [args.id])
    await audit(db, ctx, 'suppression', doc.type, args.id, `${doc.number ?? ''} (annulé) supprimé`)
    return true
  })
}

/**
 * Retenues à la source d'une facture validée : le tiers verse le net et reverse la retenue à l'État.
 * Chaque retenue est enregistrée comme un règlement « Retenue à la source » (compte de la taxe).
 */
async function recordWithholdings(db: Db, ctx: Ctx, docId: number) {
  const doc = await db.one('SELECT id, type, number, date, party_id, taxes FROM documents WHERE id = $1', [docId])
  if (!doc || (doc.type !== 'FAC' && doc.type !== 'FF')) return
  const purchase = doc.type === 'FF'
  for (const t of (doc.taxes ?? []) as AppliedTax[]) {
    if (t.kind !== 'withholding' || t.value <= 0) continue
    const row = await db.one<{ id: number }>(
      `INSERT INTO payments (direction, party_id, document_id, date, amount, method, reference, note, user_id, tax_account)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [purchase ? 'out' : 'in', doc.party_id, doc.id, doc.date, t.value, WITHHOLDING_METHOD, t.code, t.label, ctx.user?.id ?? null, purchase ? t.account_purchase : t.account_sale]
    )
    await postPayment(db, ctx, row!.id)
  }
}

// ── Authenticité : code imprimé en QR sur les documents validés ──
const AUTH_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // sans 0/O ni 1/I

/** Code tel qu'il est imprimé : XXXX-XXXX-XXXX-XXXX. */
export const formatAuthCode = (code: string) => code.match(/.{1,4}/g)?.join('-') ?? code

/** Code d'authenticité du document (créé au besoin) : 16 caractères tirés au hasard, impossibles à deviner. */
export async function ensureAuthCode(db: Db, id: number): Promise<string> {
  const row = await db.one<{ auth_code: string | null }>('SELECT auth_code FROM documents WHERE id = $1', [id])
  if (row?.auth_code) return row.auth_code
  const code = Array.from(randomBytes(16), (b) => AUTH_ALPHABET[b % AUTH_ALPHABET.length]).join('')
  // Deux impressions simultanées : la première écrit, la seconde relit
  await db.query('UPDATE documents SET auth_code = $1 WHERE id = $2 AND auth_code IS NULL', [code, id])
  return (await db.one<{ auth_code: string }>('SELECT auth_code FROM documents WHERE id = $1', [id]))!.auth_code
}

/**
 * Vérification publique d'un document par son code : ce que la société a enregistré, pour
 * comparer avec le document présenté. Rien d'autre n'est révélé (ni lignes, ni coordonnées).
 */
export async function verifyDocument(db: Db, raw: unknown) {
  const code = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (code.length !== 16) return null
  const d = await db.one<{ type: DocType; number: string; status: string; date: string; total_ttc: number; party_name: string; validated_at: string | null }>(
    `SELECT d.type, d.number, d.status, d.date, d.total_ttc, p.name AS party_name, d.validated_at
     FROM documents d JOIN parties p ON p.id = d.party_id WHERE d.auth_code = $1 AND d.status <> 'brouillon'`,
    [code]
  )
  if (!d) return null
  const paid = await db.one<{ paid: number }>(
    'SELECT COALESCE(SUM(py.amount), 0)::float AS paid FROM payments py JOIN documents d ON d.id = py.document_id WHERE d.auth_code = $1',
    [code]
  )
  const info = DOC_TYPES[d.type]
  return {
    code: formatAuthCode(code), type: d.type, label: info.label, number: d.number, cancelled: d.status === 'annule', date: d.date,
    total_ttc: Number(d.total_ttc), party: d.party_name, validated_at: d.validated_at,
    settled: info.payable ? Number(paid?.paid ?? 0) >= Number(d.total_ttc) - 0.5 : null
  }
}

/** Numéro suivant, atomique même avec plusieurs postes : FAC-2026-0001. */
export async function nextNumber(db: Db, type: DocType, date: string): Promise<string> {
  const year = date.slice(0, 4)
  const row = await db.one<{ value: number }>(
    `INSERT INTO sequences (key, value) VALUES ($1, 1)
     ON CONFLICT (key) DO UPDATE SET value = sequences.value + 1 RETURNING value`,
    [`${type}-${year}`]
  )
  return `${type}-${year}-${String(row!.value).padStart(4, '0')}`
}

/** Pièces dont la numérotation suit l'ordre des dates (factures, avoirs, factures fournisseurs). */
const CHRONOLOGICAL: Partial<Record<DocType, string>> = {
  FAC: 'date de la dernière facture numérotée',
  AV: 'date du dernier avoir numéroté',
  FF: 'date de la dernière facture fournisseur numérotée'
}

/** Date la plus récente des pièces déjà numérotées de la série (type et année), annulées comprises. */
export async function lastNumberedDate(db: Db, type: DocType, year: string, exceptId = 0): Promise<string | null> {
  const row = await db.one<{ d: string | null }>(
    'SELECT MAX(date) AS d FROM documents WHERE type = $1 AND number LIKE $2 AND id <> $3',
    [type, `${type}-${year}-%`, exceptId]
  )
  return row?.d ?? null
}

/**
 * Sortie de stock d'un article suivi par lot ou par numéro de série : la référence est obligatoire
 * (un lot par ligne ; autant de numéros de série que d'unités, chacun une seule fois sur le document).
 * Contrôle ligne par ligne, après celui du stock disponible du dépôt.
 */
function trackingRefsCheck() {
  const seen = new Set<string>()
  return (p: { id: number; name: string; tracking: string }, l: { quantity: number; lot_refs: string }) => {
    const refs = parseRefs(l.lot_refs)
    if (p.tracking === 'serie') {
      if (!Number.isInteger(l.quantity)) fail(`« ${p.name} » est suivi par numéro de série : la quantité doit être un nombre entier.`)
      if (refs.length !== l.quantity) fail(`« ${p.name} » est suivi par numéro de série : saisissez ${l.quantity} numéro(s) de série sur la ligne (${refs.length} saisi(s)).`)
      for (const r of refs) {
        if (seen.has(`${p.id}|${r}`)) fail(`Le numéro de série ${r} de « ${p.name} » figure deux fois sur ce document.`)
        seen.add(`${p.id}|${r}`)
      }
    } else {
      if (refs.length === 0) fail(`« ${p.name} » est suivi par lot : indiquez le lot sur la ligne.`)
      if (refs.length > 1) fail(`« ${p.name} » : une ligne ne porte qu'un seul lot, créez une ligne par lot.`)
    }
  }
}

/**
 * Le stock a-t-il déjà été mouvementé pour cette chaîne : par un document en amont (BL pour une facture,
 * BR pour une facture fournisseur) ou par un document frère issu de la même pièce (devis transformé à la
 * fois en bon de livraison et en facture, bon de commande en bon de réception et en facture fournisseur) ?
 */
async function upstreamMovedStock(db: Db, sourceId: number | null, selfId: number): Promise<boolean> {
  let id = sourceId
  let child = selfId
  for (let depth = 0; id && depth < 10; depth++) {
    const s = await db.one('SELECT source_id, stock_applied, status FROM documents WHERE id = $1', [id])
    if (!s) return false
    if (s.stock_applied && s.status === 'valide') return true
    const sibling = await db.one(
      "SELECT 1 FROM documents WHERE source_id = $1 AND id <> $2 AND type <> 'AV' AND stock_applied AND status = 'valide' LIMIT 1",
      [id, child]
    )
    if (sibling) return true
    child = id
    id = s.source_id
  }
  return false
}

export async function validateDocument(ctx: Ctx, args: { id: number; applyStock?: boolean }) {
  await ctx.db.tx(async (db) => {
    const doc = await db.one('SELECT * FROM documents WHERE id = $1 FOR UPDATE', [args.id])
    if (!doc) fail('Document introuvable.')
    if (doc.status !== 'brouillon') fail('Ce document est déjà validé.')
    const type = doc.type as DocType
    if (type !== 'DEV' && type !== 'BC') await assertPeriodOpen(db, doc.date)
    const info = DOC_TYPES[type]
    if (type !== 'AV' && doc.source_id) {
      const twin = await db.one<{ number: string }>("SELECT number FROM documents WHERE source_id = $1 AND type = $2 AND status = 'valide' AND id <> $3 LIMIT 1", [doc.source_id, type, doc.id])
      if (twin) fail(`Le document d'origine a déjà été transformé : ${info.label.toLowerCase()} ${twin.number}.`)
    }
    const lines = await db.query('SELECT * FROM document_lines WHERE document_id = $1 ORDER BY position', [doc.id])
    if (lines.length === 0) fail('Ajoutez au moins une ligne avant de valider.')
    // Facture, avoir ou facture fournisseur à total nul : rien à facturer ni à comptabiliser
    if (info.payable && !(Number(doc.total_ttc) > 0)) fail('Le total du document est nul : vérifiez les quantités et les prix avant de valider.')
    // Avoir : jamais plus que la facture d'origine, avoirs déjà validés compris (facture verrouillée : deux avoirs simultanés)
    if (type === 'AV' && doc.source_id) {
      const src = await db.one<{ total_ttc: number; number: string }>('SELECT total_ttc, number FROM documents WHERE id = $1 FOR UPDATE', [doc.source_id])
      const prior = await db.one<{ s: number }>(
        "SELECT COALESCE(SUM(total_ttc), 0)::float AS s FROM documents WHERE source_id = $1 AND type = 'AV' AND status = 'valide' AND id <> $2",
        [doc.source_id, doc.id]
      )
      const left = Number(src?.total_ttc ?? 0) - Number(prior?.s ?? 0)
      if (src && Number(doc.total_ttc) > left + 0.5)
        fail(`Les avoirs dépasseraient le montant de la facture ${src.number} : il reste au plus ${Math.max(0, Math.round(left)).toLocaleString('fr-FR')} à créditer.`)
    }

    // Avoir : le retour en stock est facultatif (simple geste commercial possible).
    const moveStock =
      type === 'AV' ? args.applyStock !== false : info.stock !== 0 && !(await upstreamMovedStock(db, doc.source_id, doc.id))

    if (moveStock) {
      const checkRefs = info.stock < 0 ? trackingRefsCheck() : null
      await lockProducts(db, lines.map((l) => l.product_id))
      const settings = await getSettings(db)
      for (const l of lines) {
        if (!l.product_id) continue
        const qty = info.stock * l.quantity
        const unitCost = info.stock > 0 && info.side === 'purchase' ? l.unit_price * (1 - l.discount / 100) : null
        await applyStockMovement(db, ctx, {
          productId: l.product_id,
          quantity: qty,
          unitCost,
          date: doc.date,
          kind: 'document',
          documentId: doc.id,
          warehouseId: doc.warehouse_id,
          allowNegative: settings.allow_negative_stock
        })
        const prod = await db.one<{ name: string; kind: string; tracking: string }>('SELECT name, kind, tracking FROM products WHERE id = $1', [l.product_id])
        if (!prod || prod.tracking === 'aucun') continue
        if (checkRefs && prod.kind === 'produit') checkRefs({ id: l.product_id, name: prod.name, tracking: prod.tracking }, l)
        if (l.lot_refs) await moveLots(db, l.product_id, doc.warehouse_id, lineLots(prod.tracking, l.lot_refs, l.quantity), info.stock > 0 ? 1 : -1)
      }
    }
    const number = await nextNumber(db, type, doc.date)
    // Numérotation chronologique : la série est verrouillée par l'attribution du numéro (deux validations
    // simultanées passent l'une après l'autre), puis la date est comparée aux pièces déjà numérotées.
    const chrono = CHRONOLOGICAL[type]
    if (chrono) {
      const last = await lastNumberedDate(db, type, String(doc.date).slice(0, 4), doc.id)
      if (last && doc.date < last) fail(`La date doit être postérieure ou égale au ${formatDate(last)}, ${chrono}.`)
    }
    await db.query(
      "UPDATE documents SET status='valide', number=$1, stock_applied=$2, validated_at=now(), updated_at=now() WHERE id=$3",
      [number, moveStock, doc.id]
    )
    await ensureAuthCode(db, doc.id)
    if (type === 'FAC' || type === 'AV') await certify(db, ctx, doc.id)
    await postDocument(db, ctx, doc.id)
    await recordWithholdings(db, ctx, doc.id)
    await audit(db, ctx, 'validation', type, doc.id, number)
    // CRM : la première facture validée convertit un prospect en client établi.
    if (type === 'FAC') {
      const conv = await db.query("UPDATE parties SET is_prospect = FALSE, converted_at = COALESCE(converted_at, now()) WHERE id = $1 AND kind = 'client' AND is_prospect RETURNING id", [doc.party_id])
      if (conv.length) await audit(db, ctx, 'conversion', 'client', doc.party_id, `Prospect converti par ${number}`)
    }
  })
  return loadDocument(ctx.db, args.id)
}

export async function cancelDocument(ctx: Ctx, args: { id: number; password?: string; assertion?: any }) {
  await requireConfirm(ctx, { password: args?.password, assertion: args?.assertion })
  await ctx.db.tx(async (db) => {
    const doc = await db.one('SELECT * FROM documents WHERE id = $1 FOR UPDATE', [args.id])
    if (!doc) fail('Document introuvable.')
    if (doc.status !== 'valide') fail('Seul un document validé peut être annulé.')
    if (doc.type !== 'DEV' && doc.type !== 'BC') await assertPeriodOpen(db, doc.date)
    if ((doc.type === 'FAC' || doc.type === 'AV') && ctx.user?.role !== 'admin')
      fail("Une facture ou un avoir validé ne peut pas être annulé : établissez un avoir (ou demandez à l'administrateur).")
    // Retenue à la source = règlement enregistré à la validation (mode réservé ET compte de la taxe) ;
    // tout autre règlement, même libellé « Retenue à la source », se supprime d'abord à part.
    const pay = await db.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM payments WHERE document_id = $1 AND NOT (method = $2 AND tax_account IS NOT NULL)', [doc.id, WITHHOLDING_METHOD])
    if (pay!.n > 0) fail("Supprimez d'abord les paiements liés à ce document.")
    // Retenues à la source enregistrées automatiquement : annulées avec le document (tracé au journal).
    for (const r of await db.query<{ id: number; amount: number; reference: string }>('SELECT id, amount, reference FROM payments WHERE document_id = $1 AND method = $2 AND tax_account IS NOT NULL', [doc.id, WITHHOLDING_METHOD])) {
      await removeSourceEntry(db, 'payment', r.id)
      await db.query('DELETE FROM payments WHERE id = $1', [r.id])
      await audit(db, ctx, 'suppression', 'paiement', r.id, `Retenue à la source ${r.reference} de ${r.amount} retirée avec l'annulation de ${doc.number}`)
    }
    await removeSourceEntry(db, 'document', doc.id)
    const child = await db.one("SELECT number FROM documents WHERE source_id = $1 AND status = 'valide'", [doc.id])
    if (child) fail(`Ce document a été transformé en ${child.number} ; annulez d'abord ce dernier.`)
    if (doc.stock_applied) {
      const moves = await db.query("SELECT product_id, quantity, unit_cost, warehouse_id FROM stock_movements WHERE document_id = $1 AND kind = 'document'", [doc.id])
      await lockProducts(db, moves.map((m) => m.product_id))
      for (const m of moves) {
        await applyStockMovement(db, ctx, {
          productId: m.product_id,
          quantity: -m.quantity,
          unitCost: m.quantity < 0 ? m.unit_cost : null,
          date: todayISO(),
          kind: 'annulation',
          documentId: doc.id,
          warehouseId: m.warehouse_id,
          allowNegative: true,
          note: `Annulation ${doc.number}`
        })
      }
      const tracked = await db.query(
        `SELECT l.product_id, l.quantity, l.lot_refs, p.tracking FROM document_lines l JOIN products p ON p.id = l.product_id
         WHERE l.document_id = $1 AND l.lot_refs <> '' AND p.tracking <> 'aucun'`,
        [doc.id]
      )
      const sign = DOC_TYPES[doc.type as DocType].stock > 0 ? -1 : 1
      for (const t of tracked) await moveLots(db, t.product_id, doc.warehouse_id, lineLots(t.tracking, t.lot_refs, t.quantity), sign)
    }
    await db.query("UPDATE documents SET status='annule', updated_at=now() WHERE id=$1", [doc.id])
    await audit(db, ctx, 'annulation', doc.type, doc.id, doc.number)
  })
  return loadDocument(ctx.db, args.id)
}

/**
 * Transforme un document validé en document suivant de la chaîne (brouillon pré-rempli).
 * Une seule transformation par type : si le devis a déjà donné son bon de livraison (ou sa
 * facture…), on ne crée pas de second document, qui sortirait le stock une seconde fois. Le
 * document existant est renvoyé : en brouillon, on le rouvre ; validé, on le réédite en
 * DUPLICATA (tracé dans le journal d'activité). Exception : une facture peut recevoir plusieurs avoirs.
 */
export async function convertDocument(ctx: Ctx, args: { id: number; to: DocType }): Promise<{ id: number; existing?: boolean; duplicata?: boolean; number?: string | null }> {
  const src = await loadDocument(ctx.db, args.id)
  const from = src.type as DocType
  if (!DOC_TYPES[from].convertsTo.includes(args.to)) fail('Transformation impossible pour ce type de document.')
  if (src.status !== 'valide') fail('Validez le document avant de le transformer.')
  const create = (c: Ctx) => saveDocument(c, {
    type: args.to,
    party_id: src.party_id,
    date: todayISO(),
    reference: src.reference || src.number,
    notes: args.to === 'AV' ? `Avoir sur facture ${src.number}` : src.notes,
    source_id: src.id,
    warehouse_id: src.warehouse_id,
    project_id: src.project_id,
    lines: src.lines,
    taxes: (src.taxes ?? []).map((t: AppliedTax) => t.code)
  })
  if (args.to === 'AV') return create(ctx)
  // Source verrouillée le temps de chercher et de créer : deux transformations simultanées (double appui,
  // deux postes) ne produisent qu'un seul document
  return ctx.db.tx(async (db) => {
    await db.query('SELECT id FROM documents WHERE id = $1 FOR UPDATE', [src.id])
    const done = await db.one<{ id: number; status: string; number: string | null }>(
      "SELECT id, status, number FROM documents WHERE source_id = $1 AND type = $2 AND status <> 'annule' ORDER BY id LIMIT 1",
      [src.id, args.to]
    )
    if (done) {
      const duplicata = done.status === 'valide'
      if (duplicata) await audit(db, ctx, 'duplicata', args.to, done.id, `${done.number} réédité depuis ${src.number}`)
      return { id: done.id, existing: true, duplicata, number: done.number }
    }
    return create({ ...ctx, db })
  })
}

/** Duplique n'importe quel document en nouveau brouillon du même type. */
export async function duplicateDocument(ctx: Ctx, args: { id: number }) {
  const src = await loadDocument(ctx.db, args.id)
  // Même dépôt que l'original, s'il est toujours actif
  const warehouse = (await ctx.db.one('SELECT 1 FROM warehouses WHERE id = $1 AND active', [src.warehouse_id])) ? src.warehouse_id : 1
  return saveDocument(ctx, { type: src.type, party_id: src.party_id, date: todayISO(), notes: src.notes, warehouse_id: warehouse, lines: src.lines, taxes: (src.taxes ?? []).map((t: AppliedTax) => t.code) })
}
