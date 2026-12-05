// États financiers et déclarations :
//  - bilan SYSCOHADA (présentation simplifiée par rubriques) à une date ;
//  - déclarations du mois : TVA, retenues à la source, salaires (CNSS / IUTS).
// Les montants viennent des écritures (bilan) ou des pièces validées (TVA,
// retenues), qui sont la source des écritures automatiques.

import { WITHHOLDING_METHOD, type AppliedTax } from '@shared/taxes'
import { countryProfile } from '@shared/countries'
import { fail, type Ctx } from './context'

const round = (n: number) => Math.round(n)
const str = (v: unknown) => String(v ?? '').trim()

type Line = { number: string; label: string; amount: number }
export interface Section { code: string; label: string; lines: Line[]; total: number }

/** Comptes de charges et de produits (classes 6, 7 et 8 HAO). */
export function isCharge(n: string) {
  return n.startsWith('6') || /^8[13579]/.test(n)
}
export function isProduct(n: string) {
  return n.startsWith('7') || /^8[2468]/.test(n)
}

/** Bilan à une date : soldes cumulés de toutes les écritures jusqu'à cette date. */
export async function balanceSheet(ctx: Ctx, args: { to?: string } = {}) {
  const to = str(args.to)
  if (to && !/^\d{4}-\d{2}-\d{2}$/.test(to)) fail('Date invalide.')
  const rows = await ctx.db.query<{ number: string; label: string; balance: number }>(
    `SELECT a.number, a.label, SUM(l.debit - l.credit) AS balance
     FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.number = l.account
     WHERE ($1 = '' OR e.date <= $1)
     GROUP BY a.number, a.label HAVING ABS(SUM(l.debit - l.credit)) >= 0.5
     ORDER BY a.number`,
    [to]
  )
  // Résultat : produits − charges (classes 6, 7, 8) non encore affectés.
  const result = round(rows.filter((r) => isProduct(r.number) || isCharge(r.number)).reduce((s, r) => s - r.balance, 0))

  const actif: Section[] = [
    { code: 'AI', label: 'Actif immobilisé', lines: [], total: 0 },
    { code: 'AS', label: 'Stocks et encours', lines: [], total: 0 },
    { code: 'AC', label: 'Créances et emplois assimilés', lines: [], total: 0 },
    { code: 'AT', label: 'Trésorerie – actif', lines: [], total: 0 }
  ]
  const passif: Section[] = [
    { code: 'CP', label: 'Capitaux propres et ressources assimilées', lines: [], total: 0 },
    { code: 'DF', label: 'Dettes financières et ressources assimilées', lines: [], total: 0 },
    { code: 'PC', label: 'Passif circulant', lines: [], total: 0 },
    { code: 'PT', label: 'Trésorerie – passif', lines: [], total: 0 }
  ]
  const add = (sections: Section[], code: string, r: { number: string; label: string }, amount: number) => {
    sections.find((s) => s.code === code)!.lines.push({ number: r.number, label: r.label, amount: round(amount) })
  }
  for (const r of rows) {
    const n = r.number
    const b = r.balance
    if (isCharge(n) || isProduct(n)) continue
    if (n.startsWith('1')) {
      // Capitaux propres (10 à 15) ; emprunts et dettes assimilées (16 à 19)
      add(passif, /^1[6-9]/.test(n) ? 'DF' : 'CP', r, -b)
    } else if (n.startsWith('2')) {
      // Immobilisations, amortissements (28) et dépréciations (29) en moins
      add(actif, 'AI', r, b)
    } else if (n.startsWith('3')) {
      add(actif, 'AS', r, b)
    } else if (n.startsWith('4')) {
      // Tiers : débiteur à l'actif, créditeur au passif
      if (b > 0) add(actif, 'AC', r, b)
      else add(passif, 'PC', r, -b)
    } else if (n.startsWith('5')) {
      if (b > 0) add(actif, 'AT', r, b)
      else add(passif, 'PT', r, -b)
    }
  }
  if (result !== 0) passif[0].lines.push({ number: '13', label: result >= 0 ? 'Résultat net : bénéfice' : 'Résultat net : perte', amount: result })
  for (const s of [...actif, ...passif]) s.total = s.lines.reduce((t, l) => t + l.amount, 0)
  const totalActif = actif.reduce((t, s) => t + s.total, 0)
  const totalPassif = passif.reduce((t, s) => t + s.total, 0)
  return { to, actif, passif, totalActif, totalPassif, result, balanced: Math.abs(totalActif - totalPassif) < 1 }
}

/** Déclarations d'un mois (AAAA-MM) : TVA, retenues à la source, salaires. */
export async function monthlyDeclarations(ctx: Ctx, args: { month: string }) {
  const month = str(args.month)
  if (!/^\d{4}-\d{2}$/.test(month)) fail('Mois invalide (AAAA-MM).')
  const from = `${month}-01`
  const to = `${month}-31`

  // TVA collectée par taux (factures moins avoirs) et TVA déductible (factures fournisseurs)
  const collected = await ctx.db.query<{ rate: number; base: number; tva: number }>(
    `SELECT l.tva_rate AS rate,
            SUM(CASE WHEN d.type = 'AV' THEN -l.total_ht ELSE l.total_ht END) AS base,
            SUM(CASE WHEN d.type = 'AV' THEN -l.total_ht ELSE l.total_ht END * l.tva_rate / 100) AS tva
     FROM document_lines l JOIN documents d ON d.id = l.document_id
     WHERE d.status = 'valide' AND d.type IN ('FAC','AV') AND d.date BETWEEN $1 AND $2
     GROUP BY l.tva_rate ORDER BY l.tva_rate DESC`,
    [from, to]
  )
  const totals = await ctx.db.one<{ collected: number; deductible: number; purchases_ht: number }>(
    `SELECT COALESCE(SUM(CASE WHEN type = 'FAC' THEN total_tva WHEN type = 'AV' THEN -total_tva ELSE 0 END), 0) AS collected,
            COALESCE(SUM(CASE WHEN type = 'FF' THEN total_tva ELSE 0 END), 0) AS deductible,
            COALESCE(SUM(CASE WHEN type = 'FF' THEN total_ht ELSE 0 END), 0) AS purchases_ht
     FROM documents WHERE status = 'valide' AND type IN ('FAC','AV','FF') AND date BETWEEN $1 AND $2`,
    [from, to]
  )

  // Retenues à la source : subies (sur nos factures) et opérées (sur les factures fournisseurs).
  // Seules comptent les retenues toujours enregistrées en règlement : une retenue retirée (le tiers ne
  // l'a pas appliquée, la pièce redevient due) ne figure plus dans la déclaration.
  const rows = await ctx.db.query<{ type: string; number: string; date: string; party_name: string; taxes: AppliedTax[]; recorded: string[] | null }>(
    `SELECT d.type, d.number, d.date, p.name AS party_name, d.taxes,
            (SELECT array_agg(py.reference) FROM payments py WHERE py.document_id = d.id AND py.method = $3 AND py.tax_account IS NOT NULL) AS recorded
     FROM documents d JOIN parties p ON p.id = d.party_id
     WHERE d.status = 'valide' AND d.type IN ('FAC','FF') AND d.total_withheld > 0 AND d.date BETWEEN $1 AND $2 ORDER BY d.date, d.number`,
    [from, to, WITHHOLDING_METHOD]
  )
  const docs = rows.map((d) => ({ ...d, taxes: (d.taxes ?? []).filter((t) => t.kind !== 'withholding' || (d.recorded ?? []).includes(t.code)) }))
  const withholding = (type: 'FAC' | 'FF') => {
    const byTax = new Map<string, { code: string; label: string; basis: number; amount: number; documents: { number: string; date: string; party: string; basis: number; amount: number }[] }>()
    for (const d of docs.filter((x) => x.type === type)) {
      for (const t of (d.taxes ?? []).filter((x) => x.kind === 'withholding' && x.value > 0)) {
        const g = byTax.get(t.code) ?? { code: t.code, label: t.label, basis: 0, amount: 0, documents: [] }
        g.basis += t.basis
        g.amount += t.value
        g.documents.push({ number: d.number, date: d.date, party: d.party_name, basis: t.basis, amount: t.value })
        byTax.set(t.code, g)
      }
    }
    return [...byTax.values()]
  }
  const suffered = withholding('FAC')
  const operated = withholding('FF')
  // TVA déjà retenue par les clients (retenue sur la TVA) : vient en déduction de la TVA à payer.
  const vatWithheld = docs
    .filter((d) => d.type === 'FAC')
    .flatMap((d) => d.taxes ?? [])
    .filter((t) => t.kind === 'withholding' && t.base === 'tva')
    .reduce((sum, t) => sum + t.value, 0)

  const vat = {
    rows: collected.map((r) => ({ rate: r.rate, base: round(r.base), tva: round(r.tva) })),
    collected: round(totals!.collected),
    deductible: round(totals!.deductible),
    purchasesHt: round(totals!.purchases_ht),
    withheldByClients: round(vatWithheld),
    // Positif : TVA à payer ; négatif : crédit de TVA à reporter
    net: round(totals!.collected - totals!.deductible - vatWithheld)
  }

  // Salaires : paie du mois (validée ou en préparation)
  const run = await ctx.db.one<{ id: number; status: string }>('SELECT id, status FROM payroll_runs WHERE period = $1', [month])
  let payroll: null | {
    status: string; employees: number; gross: number; cnssEmployee: number; cnssEmployer: number; iuts: number; net: number
    tpa: number; cnssFamily: number; cnssRisk: number; cnssPension: number; contributions: { label: string; employee: number; employer: number }[]
  } = null
  if (run) {
    const slips = await ctx.db.query<{ detail: string; gross: number; cnss_employee: number; cnss_employer: number; iuts: number; net: number }>(
      'SELECT detail, gross, cnss_employee, cnss_employer, iuts, net FROM payslips WHERE run_id = $1',
      [run.id]
    )
    const sum = (f: (s: any) => number) => round(slips.reduce((t, s) => t + (f(s) || 0), 0))
    const details = slips.map((s) => JSON.parse(s.detail))
    const contrib = new Map<string, { label: string; employee: number; employer: number }>()
    for (const d of details) for (const c of d.contributions ?? []) {
      const g = contrib.get(c.code) ?? { label: c.label, employee: 0, employer: 0 }
      g.employee += c.employee
      g.employer += c.employer
      contrib.set(c.code, g)
    }
    payroll = {
      status: run.status, employees: slips.length, gross: sum((s) => s.gross), cnssEmployee: sum((s) => s.cnss_employee), cnssEmployer: sum((s) => s.cnss_employer),
      iuts: sum((s) => s.iuts), net: sum((s) => s.net), tpa: round(details.reduce((t, d) => t + (d.tpa ?? 0), 0)),
      cnssFamily: round(details.reduce((t, d) => t + (d.cnssEmployerDetail?.family ?? 0), 0)),
      cnssRisk: round(details.reduce((t, d) => t + (d.cnssEmployerDetail?.risk ?? 0), 0)),
      cnssPension: round(details.reduce((t, d) => t + (d.cnssEmployerDetail?.pension ?? 0), 0)),
      contributions: [...contrib.values()].map((g) => ({ ...g, employee: round(g.employee), employer: round(g.employer) }))
    }
  }

  // Impôt sur les bénéfices (BIC / IS) : estimation sur le résultat de l'année jusqu'à la fin du mois
  const settings = await ctx.db.query<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key IN ('is_rate', 'country_code', 'country')")
  const setting = (k: string) => { const r = settings.find((x) => x.key === k); return r ? JSON.parse(r.value) : '' }
  const isRate = Number(setting('is_rate')) || countryProfile(setting('country_code'), setting('country')).isRate
  const ytd = await ctx.db.query<{ number: string; balance: number }>(
    `SELECT l.account AS number, SUM(l.debit - l.credit) AS balance FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
     WHERE e.date BETWEEN $1 AND $2 AND (l.account LIKE '6%' OR l.account LIKE '7%' OR l.account LIKE '8%') AND COALESCE(e.source, '') <> 'fiscal_close' GROUP BY l.account`,
    [`${month.slice(0, 4)}-01-01`, to]
  )
  // Résultat avant impôt (hors comptes 89 d'impôt sur le résultat)
  const resultBeforeTax = round(ytd.filter((r) => !r.number.startsWith('89')).reduce((s, r) => s - (isProduct(r.number) || isCharge(r.number) ? r.balance : 0), 0))
  const advances = await ctx.db.one<{ amount: number }>(
    `SELECT COALESCE(SUM(l.debit - l.credit), 0) AS amount FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
     WHERE l.account LIKE '4413%' AND e.date BETWEEN $1 AND $2`,
    [`${month.slice(0, 4)}-01-01`, to]
  )
  const profitTax = {
    rate: isRate,
    resultBeforeTax,
    estimated: Math.max(0, round((resultBeforeTax * isRate) / 100)),
    advancesPaid: round(advances?.amount ?? 0)
  }

  // Taxes ajoutées aux factures (prélèvement à la source, timbre…) : collectées sur les ventes
  // (à reverser), payées sur les achats (acompte ou charge). Un avoir vient en moins.
  const addDocs = await ctx.db.query<{ type: string; number: string; date: string; party_name: string; taxes: AppliedTax[] }>(
    `SELECT d.type, d.number, d.date, p.name AS party_name, d.taxes FROM documents d JOIN parties p ON p.id = d.party_id
     WHERE d.status = 'valide' AND d.type IN ('FAC','AV','FF') AND d.total_taxes > 0 AND d.date BETWEEN $1 AND $2 ORDER BY d.date, d.number`,
    [from, to]
  )
  const additionsOf = (types: string[]) => {
    const byTax = new Map<string, { code: string; label: string; basis: number; amount: number; documents: { number: string; date: string; party: string; basis: number; amount: number }[] }>()
    for (const d of addDocs.filter((x) => types.includes(x.type))) {
      const sign = d.type === 'AV' ? -1 : 1
      for (const t of (d.taxes ?? []).filter((x) => x.kind === 'addition' && x.value > 0)) {
        const g = byTax.get(t.code) ?? { code: t.code, label: t.label, basis: 0, amount: 0, documents: [] }
        g.basis += sign * t.basis
        g.amount += sign * t.value
        g.documents.push({ number: d.number, date: d.date, party: d.party_name, basis: sign * t.basis, amount: sign * t.value })
        byTax.set(t.code, g)
      }
    }
    return [...byTax.values()]
  }
  const addCollected = additionsOf(['FAC', 'AV'])
  const addPaid = additionsOf(['FF'])
  const additions = { collected: addCollected, paid: addPaid, totalCollected: round(addCollected.reduce((s, g) => s + g.amount, 0)), totalPaid: round(addPaid.reduce((s, g) => s + g.amount, 0)) }

  // Chiffre d'affaires hors taxes du mois (factures moins avoirs) : base du minimum forfaitaire
  const sales = await ctx.db.one<{ ht: number }>(
    `SELECT COALESCE(SUM(CASE WHEN type = 'FAC' THEN total_ht ELSE -total_ht END), 0) AS ht FROM documents
     WHERE status = 'valide' AND type IN ('FAC','AV') AND date BETWEEN $1 AND $2`,
    [from, to]
  )
  const turnover = round(sales?.ht ?? 0)

  // Échéancier : ce qui est à déclarer et à payer pour ce mois, avec la date limite habituelle
  const country = countryProfile(setting('country_code'), setting('country'))
  const regime = String((await ctx.db.one<{ value: string }>("SELECT value FROM settings WHERE key = 'regime_fiscal'"))?.value ?? '').replace(/"/g, '')
  const [y, m] = month.split('-').map(Number)
  const next = new Date(Date.UTC(y, m, 1)) // premier jour du mois suivant
  const due20 = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-20`
  const bf = country.code === 'BF'
  const schedule: { code: string; label: string; basis: string; amount: number | null; due: string | null; note: string }[] = []
  schedule.push({
    code: 'TVA', label: 'TVA', basis: `Collectée ${vat.collected} − déductible ${vat.deductible}${vat.withheldByClients ? ` − retenue par les clients ${vat.withheldByClients}` : ''}`,
    amount: Math.max(0, vat.net), due: bf ? due20 : null, note: vat.net < 0 ? `Crédit de TVA de ${-vat.net} à reporter sur le mois suivant.` : regime === 'RSI' ? 'Réel simplifié : déclaration trimestrielle.' : ''
  })
  const totalOperated = round(operated.reduce((s, g) => s + g.amount, 0))
  schedule.push({ code: 'RAS', label: 'Retenues à la source opérées', basis: `${operated.reduce((n, g) => n + g.documents.length, 0)} facture(s) fournisseur`, amount: totalOperated, due: bf ? due20 : null, note: totalOperated ? '' : 'Aucune retenue opérée ce mois-ci.' })
  if (additions.totalCollected) schedule.push({ code: 'PREL', label: 'Taxes ajoutées collectées (prélèvement à la source, timbre…)', basis: addCollected.map((g) => g.code).join(', '), amount: additions.totalCollected, due: bf ? due20 : null, note: '' })
  if (payroll) {
    const others = round(payroll.contributions.reduce((s, c) => s + c.employee + c.employer, 0))
    schedule.push({ code: 'IUTS', label: `${country.wageTax} et taxe patronale`, basis: `Salaires bruts ${payroll.gross}`, amount: round(payroll.iuts + payroll.tpa), due: bf ? due20 : null, note: payroll.status === 'valide' ? '' : 'Paie en préparation : montant provisoire.' })
    schedule.push({ code: 'CNSS', label: `Cotisations ${country.socialSecurity}`, basis: `Part salariale ${payroll.cnssEmployee} + part patronale ${payroll.cnssEmployer}${others ? ` + autres ${others}` : ''}`, amount: round(payroll.cnssEmployee + payroll.cnssEmployer + others), due: null, note: bf ? 'Mensuelle ou trimestrielle selon l’effectif : date fixée par la CNSS.' : '' })
  } else schedule.push({ code: 'IUTS', label: `${country.wageTax}, taxe patronale et ${country.socialSecurity}`, basis: 'Paie du mois', amount: null, due: bf ? due20 : null, note: 'Pas de paie pour ce mois : préparez-la dans RH et paie.' })
  if (bf && (regime === 'RNI' || regime === 'RSI')) {
    // Minimum forfaitaire de perception : 0,5 % du chiffre d'affaires, avec un plancher annuel
    const floor = regime === 'RNI' ? Math.ceil(1_000_000 / 12) : Math.ceil(300_000 / 12)
    schedule.push({
      code: 'MFP', label: 'Minimum forfaitaire de perception (acompte)', basis: `0,5 % du chiffre d’affaires HT du mois (${turnover})`,
      amount: Math.max(round(turnover * 0.005), floor), due: due20,
      note: `Plancher : ${floor} par mois (${regime === 'RNI' ? '1 000 000' : '300 000'} par an).${regime === 'RSI' ? ' Réel simplifié : versement trimestriel.' : ''} S’impute sur l’impôt sur les bénéfices.`
    })
  }

  return {
    month,
    country: { code: country.code, name: country.name, regime },
    vat,
    withholdings: { suffered, operated, totalSuffered: round(suffered.reduce((s, g) => s + g.amount, 0)), totalOperated },
    additions,
    turnover,
    schedule,
    scheduleTotal: round(schedule.reduce((s, x) => s + (x.amount ?? 0), 0)),
    payroll,
    profitTax
  }
}
