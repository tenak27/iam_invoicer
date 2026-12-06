// Tableau de bord et rapports.

import { todayISO } from '@shared/format'
import { can } from '@shared/domain'
import { liveBounds, liveDay, liveSeries, type LiveRow } from '../../../tools/socle/server/live'
import { str, type Ctx } from './context'

/**
 * Graphique en direct du tableau de bord : le cumul des encaissements de la journée (heure par heure,
 * contre la veille) ou du mois (jour par jour, contre le mois précédent).
 *
 * Un règlement appartient au jour de sa date, comme dans le journal de caisse et le tableau de bord. Dans
 * la journée, il est placé à l'heure de sa saisie ; saisi après coup pour un autre jour, il compte dès la
 * première heure de son jour. Le jour est celui de l'appareil ou du serveur, comme todayISO().
 */
export async function live(ctx: Ctx, args?: { period?: string }) {
  const period = args?.period === 'month' ? 'month' : 'day'
  const now = new Date()
  const offset = -now.getTimezoneOffset()
  const b = liveBounds(period, now, offset)
  const range = [liveDay(b.previous, offset), liveDay(b.end, offset)]
  if (period === 'month') {
    const rows = await ctx.db.query<LiveRow>(
      `SELECT date AS at, SUM(amount) AS value FROM payments WHERE direction = 'in' AND date >= $1 AND date < $2 GROUP BY 1`,
      range
    )
    return liveSeries('month', rows, now, offset)
  }
  const rows = await ctx.db.query<{ date: string; created_at: Date | string; amount: number }>(
    `SELECT date, created_at, amount FROM payments WHERE direction = 'in' AND date >= $1 AND date < $2`,
    range
  )
  return liveSeries(
    'day',
    rows.map((r): LiveRow => {
      const saved = new Date(r.created_at)
      const sameDay = !Number.isNaN(saved.getTime()) && liveDay(saved, offset) === r.date
      // Horloge de la base en avance de quelques instants : le règlement tout juste saisi compte quand même
      return { at: sameDay ? (saved > now ? now : saved) : r.date, value: r.amount }
    }),
    now,
    offset
  )
}

// Chiffre d'affaires HT net des avoirs.
const NET_HT = "SUM(CASE WHEN d.type = 'AV' THEN -d.total_ht ELSE d.total_ht END)"

export async function dashboard(ctx: Ctx) {
  const today = todayISO()
  const month = today.slice(0, 7)
  const year = today.slice(0, 4)
  const db = ctx.db
  const [kpi, receivable, payable, overdue, lowStock, monthly, topClients, recent] = await Promise.all([
    db.one(
      `SELECT
         COALESCE(SUM(CASE WHEN d.date LIKE $1 THEN (CASE WHEN d.type='AV' THEN -d.total_ht ELSE d.total_ht END) END), 0) AS sales_month,
         COALESCE(SUM(CASE WHEN d.date LIKE $2 THEN (CASE WHEN d.type='AV' THEN -d.total_ht ELSE d.total_ht END) END), 0) AS sales_year
       FROM documents d WHERE d.status = 'valide' AND d.type IN ('FAC','AV')`,
      [month + '%', year + '%']
    ),
    db.one(
      `SELECT COALESCE(SUM(d.total_ttc - COALESCE((SELECT SUM(amount) FROM payments WHERE document_id = d.id), 0)), 0) AS amount
       FROM documents d WHERE d.status = 'valide' AND d.type = 'FAC'`
    ),
    db.one(
      `SELECT COALESCE(SUM(d.total_ttc - COALESCE((SELECT SUM(amount) FROM payments WHERE document_id = d.id), 0)), 0) AS amount
       FROM documents d WHERE d.status = 'valide' AND d.type = 'FF'`
    ),
    db.query(
      `SELECT d.id, d.number, d.due_date, d.total_ttc, p.name AS party_name,
              d.total_ttc - COALESCE((SELECT SUM(amount) FROM payments WHERE document_id = d.id), 0) AS remaining
       FROM documents d JOIN parties p ON p.id = d.party_id
       WHERE d.status = 'valide' AND d.type = 'FAC' AND d.due_date < $1
         AND d.total_ttc > COALESCE((SELECT SUM(amount) FROM payments WHERE document_id = d.id), 0) + 0.5
       ORDER BY d.due_date LIMIT 50`,
      [today]
    ),
    db.query(
      `SELECT id, ref, name, stock_qty, min_stock, unit FROM products
       WHERE active AND kind = 'produit' AND stock_qty <= min_stock ORDER BY name LIMIT 50`
    ),
    db.query(
      `SELECT substr(d.date, 1, 7) AS month, ${NET_HT} AS sales
       FROM documents d WHERE d.status = 'valide' AND d.type IN ('FAC','AV') AND d.date >= $1
       GROUP BY 1 ORDER BY 1`,
      [`${Number(year) - 1}-${today.slice(5, 7)}-01`]
    ),
    db.query(
      `SELECT p.id, p.name, ${NET_HT} AS sales
       FROM documents d JOIN parties p ON p.id = d.party_id
       WHERE d.status = 'valide' AND d.type IN ('FAC','AV') AND d.date LIKE $1
       GROUP BY p.id, p.name ORDER BY sales DESC LIMIT 5`,
      [year + '%']
    ),
    db.query(
      `SELECT d.id, d.type, d.number, d.status, d.date, d.total_ttc, p.name AS party_name
       FROM documents d JOIN parties p ON p.id = d.party_id ORDER BY d.updated_at DESC LIMIT 8`
    )
  ])
  const cash = await db.one(
    `SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount ELSE 0 END), 0) AS cash_in,
            COALESCE(SUM(CASE WHEN direction='out' THEN amount ELSE 0 END), 0) AS cash_out
     FROM payments WHERE date LIKE $1`,
    [month + '%']
  )
  // Données complémentaires des cartes du tableau de bord.
  const prev = new Date(Number(year), Number(today.slice(5, 7)) - 2, 1)
  const prevMonth = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`
  const since = new Date(Date.now() - 13 * 86400000)
  const sinceISO = `${since.getFullYear()}-${String(since.getMonth() + 1).padStart(2, '0')}-${String(since.getDate()).padStart(2, '0')}`
  const [counts, prevSales, daily, byMethod, topProducts, transactions, invoices] = await Promise.all([
    db.one(
      `SELECT (SELECT COUNT(*)::int FROM parties WHERE kind = 'client' AND active AND code <> 'COMPTOIR') AS clients,
              (SELECT COUNT(*)::int FROM products WHERE active) AS products,
              (SELECT COUNT(*)::int FROM documents WHERE type = 'FAC' AND status = 'valide' AND date LIKE $1) AS invoices_month`,
      [month + '%']
    ),
    db.one(`SELECT COALESCE(${NET_HT}, 0) AS sales FROM documents d WHERE d.status = 'valide' AND d.type IN ('FAC','AV') AND d.date LIKE $1`, [prevMonth + '%']),
    db.query(
      `SELECT d.date, ${NET_HT} AS sales FROM documents d
       WHERE d.status = 'valide' AND d.type IN ('FAC','AV') AND d.date >= $1 GROUP BY d.date ORDER BY d.date`,
      [sinceISO]
    ),
    db.query(
      `SELECT method, SUM(amount) AS total, COUNT(*)::int AS n FROM payments
       WHERE direction = 'in' AND date LIKE $1 GROUP BY method ORDER BY total DESC`,
      [month + '%']
    ),
    db.query(
      `SELECT p.id, p.name, p.ref, p.kind, SUM(CASE WHEN d.type = 'AV' THEN -l.quantity ELSE l.quantity END) AS qty,
              SUM(CASE WHEN d.type = 'AV' THEN -l.total_ht ELSE l.total_ht END) AS sales
       FROM document_lines l JOIN documents d ON d.id = l.document_id JOIN products p ON p.id = l.product_id
       WHERE d.status = 'valide' AND d.type IN ('FAC','AV') AND d.date LIKE $1
       GROUP BY p.id, p.name, p.ref, p.kind HAVING SUM(l.total_ht) > 0 ORDER BY sales DESC LIMIT 6`,
      [year + '%']
    ),
    db.query(
      `SELECT py.id, py.direction, py.method, py.amount, py.date, pa.name AS party_name, d.number AS document_number
       FROM payments py JOIN parties pa ON pa.id = py.party_id LEFT JOIN documents d ON d.id = py.document_id
       ORDER BY py.date DESC, py.id DESC LIMIT 7`
    ),
    db.query(
      `SELECT d.id, d.number, d.date, d.due_date, d.total_ttc, p.name AS party_name,
              COALESCE((SELECT SUM(amount) FROM payments WHERE document_id = d.id), 0) AS paid
       FROM documents d JOIN parties p ON p.id = d.party_id
       WHERE d.type = 'FAC' AND d.status = 'valide' ORDER BY d.date DESC, d.id DESC LIMIT 8`
    )
  ])
  // Chaque bloc n'est rendu qu'aux rôles qui ont le droit correspondant (ventes, achats, stock, encaissements)
  const role = ctx.user?.role
  const all = !role || role === 'admin' || can(role, 'accounting') || can(role, 'reports')
  const sales = all || can(role!, 'sales')
  const purchases = all || can(role!, 'purchases')
  const stock = all || can(role!, 'stock') || can(role!, 'products')
  const money = all || can(role!, 'payments') || can(role!, 'cash')
  if (!sales || !purchases || !stock || !money) {
    const saleTypes = new Set(['DEV', 'BL', 'FAC', 'AV'])
    return {
      salesPrevMonth: sales ? prevSales?.sales ?? 0 : 0,
      counts: sales ? counts : { clients: 0, products: stock ? counts?.products ?? 0 : 0, invoices_month: 0 },
      daily: sales ? daily : [],
      byMethod: money ? byMethod : [],
      topProducts: sales ? topProducts : [],
      transactions: money ? transactions : [],
      invoices: sales ? invoices : [],
      salesMonth: sales ? kpi.sales_month : 0,
      salesYear: sales ? kpi.sales_year : 0,
      receivable: sales ? receivable.amount : 0,
      payable: purchases ? payable.amount : 0,
      cashIn: money ? cash.cash_in : 0,
      cashOut: money ? cash.cash_out : 0,
      overdue: sales ? overdue : [],
      lowStock: stock ? lowStock : [],
      monthly: sales ? monthly : [],
      topClients: sales ? topClients : [],
      recent: (recent as any[]).filter((d) => (saleTypes.has(d.type) ? sales : purchases))
    }
  }
  return {
    salesPrevMonth: prevSales?.sales ?? 0,
    counts,
    daily,
    byMethod,
    topProducts,
    transactions,
    invoices,
    salesMonth: kpi.sales_month,
    salesYear: kpi.sales_year,
    receivable: receivable.amount,
    payable: payable.amount,
    cashIn: cash.cash_in,
    cashOut: cash.cash_out,
    overdue,
    lowStock,
    monthly,
    topClients,
    recent
  }
}

export async function salesReport(ctx: Ctx, args: { from: string; to: string }) {
  const from = str(args.from)
  const to = str(args.to)
  const range = [from, to]
  const [byMonth, byClient, byProduct, tva, purchases] = await Promise.all([
    ctx.db.query(
      `SELECT substr(d.date, 1, 7) AS month, ${NET_HT} AS ht,
              SUM(CASE WHEN d.type='AV' THEN -d.total_ttc ELSE d.total_ttc END) AS ttc, COUNT(*)::int AS count
       FROM documents d WHERE d.status='valide' AND d.type IN ('FAC','AV') AND d.date BETWEEN $1 AND $2
       GROUP BY 1 ORDER BY 1`,
      range
    ),
    ctx.db.query(
      `SELECT p.code, p.name, ${NET_HT} AS ht, COUNT(*)::int AS count
       FROM documents d JOIN parties p ON p.id = d.party_id
       WHERE d.status='valide' AND d.type IN ('FAC','AV') AND d.date BETWEEN $1 AND $2
       GROUP BY p.code, p.name ORDER BY ht DESC`,
      range
    ),
    // Marge : coût = coût moyen enregistré sur les sorties de stock de ces ventes (mouvement de la facture,
    // ou du bon de livraison de la même chaîne), pas le coût moyen d'aujourd'hui qui change à chaque achat.
    // Sans mouvement retrouvé (stock non suivi, données anciennes), repli sur le coût moyen actuel.
    // Un avoir sans retour en stock (geste commercial) ne diminue pas le coût des ventes.
    ctx.db.query(
      `WITH sold AS (
         SELECT l.product_id, l.description,
                CASE WHEN d.type='AV' THEN -l.quantity ELSE l.quantity END AS qty,
                CASE WHEN d.type='AV' THEN -l.total_ht ELSE l.total_ht END AS ht,
                CASE WHEN d.type='AV' AND NOT d.stock_applied THEN 0
                     ELSE (CASE WHEN d.type='AV' THEN -l.quantity ELSE l.quantity END) * COALESCE(mc.unit_cost, pr.avg_cost, 0) END AS cost
         FROM document_lines l
         JOIN documents d ON d.id = l.document_id
         LEFT JOIN products pr ON pr.id = l.product_id
         LEFT JOIN LATERAL (
           SELECT SUM(ABS(m.quantity) * m.unit_cost) / NULLIF(SUM(ABS(m.quantity)), 0) AS unit_cost
           FROM stock_movements m
           WHERE l.product_id IS NOT NULL AND m.product_id = l.product_id AND m.kind = 'document'
             AND (m.document_id = d.id OR m.document_id = d.source_id
                  OR m.document_id IN (SELECT b.id FROM documents b WHERE d.source_id IS NOT NULL AND b.source_id = d.source_id AND b.type = 'BL' AND b.status = 'valide'))
         ) mc ON TRUE
         WHERE d.status='valide' AND d.type IN ('FAC','AV') AND d.date BETWEEN $1 AND $2
       )
       SELECT COALESCE(pr.ref, '') AS ref, COALESCE(pr.name, s.description) AS name, pr.kind,
              SUM(s.qty) AS qty, SUM(s.ht) AS ht, SUM(s.cost) AS cost
       FROM sold s LEFT JOIN products pr ON pr.id = s.product_id
       GROUP BY pr.ref, COALESCE(pr.name, s.description), pr.kind
       ORDER BY ht DESC`,
      range
    ),
    ctx.db.query(
      `SELECT substr(d.date, 1, 7) AS month,
              SUM(CASE WHEN d.type='FAC' THEN d.total_tva WHEN d.type='AV' THEN -d.total_tva ELSE 0 END) AS collected,
              SUM(CASE WHEN d.type='FF' THEN d.total_tva ELSE 0 END) AS deductible
       FROM documents d WHERE d.status='valide' AND d.type IN ('FAC','AV','FF') AND d.date BETWEEN $1 AND $2
       GROUP BY 1 ORDER BY 1`,
      range
    ),
    ctx.db.query(
      `SELECT p.code, p.name, SUM(d.total_ht) AS ht, COUNT(*)::int AS count
       FROM documents d JOIN parties p ON p.id = d.party_id
       WHERE d.status='valide' AND d.type = 'FF' AND d.date BETWEEN $1 AND $2
       GROUP BY p.code, p.name ORDER BY ht DESC`,
      range
    )
  ])
  return { byMonth, byClient, byProduct, tva, purchases }
}

export async function stockValuation(ctx: Ctx) {
  return ctx.db.query(
    `SELECT ref, name, category, unit, stock_qty, avg_cost, stock_qty * avg_cost AS value, sale_price
     FROM products WHERE kind = 'produit' AND active ORDER BY category, name`
  )
}

export async function auditLog(ctx: Ctx, args: { limit?: number } = {}) {
  return ctx.db.query(
    `SELECT a.*, u.full_name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
     ORDER BY a.id DESC LIMIT $1`,
    [Math.min(args.limit ?? 300, 2000)]
  )
}
