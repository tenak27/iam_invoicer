// Graphique en direct des tableaux de bord (base commune des applications IAM : la source est
// iam-erp/tools/socle, recopiée dans chaque application par sync.mjs ; ne pas modifier ici).
//
// L'interface (renderer/livechart.tsx) dessine le cumul de la période en cours contre celui de la
// période précédente : la journée heure par heure contre la veille, ou le mois jour par jour contre le
// mois d'avant. Ce fichier prépare ces deux séries à partir des lignes que l'application lit dans SA
// base, et de rien d'autre : pas de valeur inventée, une période sans activité donne des zéros.
//
// Dans l'application, un appel du routeur suffit (une lecture : son nom doit être reconnu comme tel par
// l'interface, sans quoi elle se relirait sans fin) :
//
//   const b = liveBounds('day')
//   const rows = await ctx.db.query(
//     `SELECT paid_at AS at, amount AS value FROM payments
//       WHERE company_id = $1 AND paid_at >= $2 AND paid_at < $3`,
//     [me.company_id, b.previous, b.end]
//   )
//   return liveSeries('day', rows)
//
// Les lignes couvrent les deux périodes (de b.previous à b.end). Elles peuvent être brutes, comme
// ci-dessus, ou déjà regroupées : elles sont additionnées par intervalle. L'écart affiché compare avec la
// période précédente au même instant ; il n'est exact que si les lignes gardent leur heure (brutes, ou
// regroupées à la minute : date_trunc('minute', paid_at)).
// Une colonne DATE, sans heure, se compare à des jours et se lit en texte :
//
//   const b = liveBounds('month')
//   … `SELECT date::text AS at, SUM(amount) AS value FROM transactions
//       WHERE company_id = $1 AND date >= $2::date AND date < $3::date GROUP BY 1`,
//     [me.company_id, liveDay(b.previous), liveDay(b.end)]
//   return liveSeries('month', rows)
//
// Lue sans « ::text », le pilote en fait un objet Date à minuit, heure du serveur : liveSeries le
// reconnaît quand toutes les lignes sont ainsi. À l'inverse, des horodatages regroupés (date_trunc) rendus
// en objets Date pour un suivi par jour se disent en dernier argument, pour qu'aucun ne passe pour un jour :
//
//   return liveSeries('month', rows, new Date(), 0, 'instant')

export type LivePeriod = 'day' | 'month'

/**
 * Lecture des lignes datées par un objet Date (ce que rend le pilote de la base) : « civil », des jours
 * lus d'une colonne DATE ; « instant », des horodatages ; « auto », déduit des lignes (voir liveSeries).
 */
export type LiveDates = 'auto' | 'civil' | 'instant'

export interface LiveRow {
  /** Instant de la ligne (horodatage) ou jour civil « AAAA-MM-JJ » */
  at: string | Date
  value: number | string | null
}

export interface LiveSeries {
  period: LivePeriod
  /** Nombre d'intervalles de l'axe : 24 heures, ou les jours du plus long des deux mois */
  size: number
  /** Cumul de la période en cours à chaque borne franchie : current[0] = 0 au départ, current[k] à la fin du k-ième intervalle */
  current: number[]
  /** Instant présent : position sur l'axe (en intervalles, avec fraction) et cumul à cet instant */
  now: { x: number; value: number }
  /** Cumul de la période précédente à chaque borne : previous[0] = 0, la dernière valeur est son total */
  previous: number[]
  /** Cumul de la période précédente au même instant (hier à la même heure, le mois dernier à la même date) */
  reference: number
  /** Heure du serveur à la préparation de la série (ISO) */
  at: string
}

const MINUTE = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000

/**
 * Bornes à passer aux requêtes : début de la période précédente, début de la période en cours, fin de
 * la période en cours (exclue). `offsetMinutes` : décalage de l'heure locale sur l'heure universelle
 * (0 au Burkina Faso, 60 au Bénin ou au Niger).
 */
export function liveBounds(period: LivePeriod, now: Date = new Date(), offsetMinutes = 0): { previous: Date; start: Date; end: Date } {
  const local = new Date(now.getTime() + offsetMinutes * MINUTE)
  const y = local.getUTCFullYear()
  const m = local.getUTCMonth()
  const d = local.getUTCDate()
  const at = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd) - offsetMinutes * MINUTE)
  return period === 'day' ? { previous: at(y, m, d - 1), start: at(y, m, d), end: at(y, m, d + 1) } : { previous: at(y, m - 1, 1), start: at(y, m, 1), end: at(y, m + 1, 1) }
}

/** Jour civil « AAAA-MM-JJ » d'une borne, pour comparer à une colonne DATE (même décalage que liveBounds). */
export function liveDay(at: Date, offsetMinutes = 0): string {
  return new Date(at.getTime() + offsetMinutes * MINUTE).toISOString().slice(0, 10)
}

const midnight = (d: Date) => d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0

/** Instant d'une ligne en millisecondes (null : date illisible). `civil` : un objet Date est un jour civil. */
function instant(at: unknown, civil: boolean, offsetMinutes: number): number | null {
  if (at instanceof Date) {
    const t = at.getTime()
    if (Number.isNaN(t)) return null
    // Colonne DATE lue par le pilote : minuit, heure du serveur. C'est un jour civil, pris tel quel
    // (sans le convertir, il glisserait à la veille sur un serveur décalé)
    return civil ? Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) - offsetMinutes * MINUTE : t
  }
  const s = String(at ?? '').trim()
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (day) return Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])) - offsetMinutes * MINUTE
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : t
}

// Arrondi au centime : pas de « 0,30000000000000004 » dans l'infobulle
const cents = (v: number) => Math.round(v * 100) / 100
const cumulate = (steps: number[]) => {
  let sum = 0
  return steps.map((v) => cents((sum += v)))
}

/**
 * Séries cumulées de la période en cours et de la précédente. Sont ignorées : les lignes hors de ces
 * deux périodes, celles datées après `now` (saisies à l'avance) et celles dont la date ou la valeur est
 * illisible.
 *
 * `dates` dit comment lire les lignes datées par un objet Date. Sans consigne (« auto »), elles sont
 * des jours civils quand le suivi est par jour et que chacune est à minuit, heure du serveur — ce que
 * donne une colonne DATE. Une seule autre heure et ce sont des horodatages : regroupés à la minute ou à
 * l'heure, l'un d'eux tombe parfois pile à minuit et ne doit pas changer de jour pour autant.
 */
export function liveSeries(period: LivePeriod, rows: readonly LiveRow[], now: Date = new Date(), offsetMinutes = 0, dates: LiveDates = 'auto'): LiveSeries {
  const stamps = (rows ?? []).filter((r) => r?.at instanceof Date && !Number.isNaN(r.at.getTime())).map((r) => r.at as Date)
  const civil = dates === 'civil' || (dates === 'auto' && period === 'month' && stamps.length > 0 && stamps.every(midnight))
  const b = liveBounds(period, now, offsetMinutes)
  const step = period === 'day' ? HOUR : DAY
  const count = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / step)
  const before = Array<number>(count(b.previous, b.start)).fill(0)
  const during = Array<number>(count(b.start, b.end)).fill(0)
  const p0 = b.previous.getTime()
  const t0 = b.start.getTime()
  const t = now.getTime()
  // Même instant de la période précédente : le même temps écoulé depuis son début, sans dépasser sa fin
  // (le 31 mars se compare à tout février)
  const cut = Math.min(p0 + (t - t0), t0 - 1)
  let reference = 0
  for (const r of rows ?? []) {
    if (r?.value === null || r?.value === undefined || r.value === '') continue
    const v = Number(r.value)
    if (!Number.isFinite(v)) continue
    const at = instant(r.at, civil, offsetMinutes)
    if (at === null || at < p0 || at >= b.end.getTime() || at > t) continue
    if (at >= t0) during[Math.floor((at - t0) / step)] += v
    else {
      before[Math.floor((at - p0) / step)] += v
      if (at <= cut) reference += v
    }
  }
  // Intervalles entièrement écoulés ; celui qui suit est en cours
  const done = Math.min(during.length - 1, Math.max(0, Math.floor((t - t0) / step)))
  const sums = cumulate(during)
  return {
    period,
    size: Math.max(during.length, before.length),
    current: [0, ...sums.slice(0, done)],
    now: { x: Math.round(((t - t0) / step) * 10_000) / 10_000, value: sums[done] ?? 0 },
    previous: [0, ...cumulate(before)],
    reference: cents(reference),
    at: now.toISOString()
  }
}
