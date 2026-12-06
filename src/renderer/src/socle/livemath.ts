// Calculs du graphique en direct des tableaux de bord (base commune des applications IAM : la source est
// iam-erp/tools/socle, recopiée dans chaque application par sync.mjs ; ne pas modifier ici).
// Rien ici ne touche à l'écran : livechart.tsx dessine avec ces résultats.

export type LivePeriod = 'day' | 'month'

/** Série préparée par le serveur de l'application (server/live.ts) */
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

export interface LiveScale {
  lo: number
  hi: number
  step: number
}

/** Au-delà, la série n'est pas une journée ni un mois : le reste est ignoré */
const LONGEST = 400

/** Nombre fini, sinon undefined (null, texte vide et absence ne comptent pas pour zéro). */
const finite = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

/**
 * Série reçue du serveur, remise d'aplomb : nombres finis, départ à zéro, séries coupées à la longueur de
 * l'axe, instant présent placé entre la dernière borne franchie et la fin de l'axe.
 */
export function liveClean(raw: unknown): LiveSeries {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const numbers = (list: unknown): number[] => (Array.isArray(list) ? list.slice(0, LONGEST + 1).map((v) => finite(v) ?? 0) : [])
  const period: LivePeriod = r.period === 'month' ? 'month' : 'day'
  let current = numbers(r.current)
  let previous = numbers(r.previous)
  if (!current.length) current = [0]
  if (!previous.length) previous = [0]
  const given = finite(r.size)
  const size = given !== undefined && given >= 1 ? Math.min(LONGEST, Math.round(given)) : Math.max(period === 'month' ? 31 : 24, current.length - 1, previous.length - 1)
  current = current.slice(0, size + 1)
  previous = previous.slice(0, size + 1)
  const last = current.length - 1
  const now = (r.now && typeof r.now === 'object' ? r.now : {}) as Record<string, unknown>
  const x = Math.min(size, Math.max(last, finite(now.x) ?? last))
  return {
    period,
    size,
    current,
    now: { x, value: finite(now.value) ?? current[last] },
    previous,
    reference: finite(r.reference) ?? previous[Math.min(Math.floor(x), previous.length - 1)],
    at: typeof r.at === 'string' ? r.at : ''
  }
}

const sameList = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((v, i) => v === b[i])

/** Même contenu (l'heure de préparation ne compte pas) : inutile de redessiner. */
export function liveSame(a: LiveSeries, b: LiveSeries): boolean {
  return (
    a.period === b.period &&
    a.size === b.size &&
    a.reference === b.reference &&
    a.now.x === b.now.x &&
    a.now.value === b.now.value &&
    sameList(a.current, b.current) &&
    sameList(a.previous, b.previous)
  )
}

/**
 * La série qui vient d'arriver est-elle une lecture déjà vue, rejouée par l'application ? Une application
 * qui garde ses lectures pour le hors-ligne rend la dernière série connue quand le réseau tombe : elle porte
 * l'heure de préparation (`at`, horloge du serveur) d'une lecture passée, pas celle du moment.
 *
 * `stamp` : heure de préparation de la série reçue ; `last` : celle de la lecture précédente de la même
 * période ; `newest` : celle de la dernière lecture neuve, toutes périodes confondues (en millisecondes,
 * NaN quand il n'y en a pas). Pour une période déjà lue, la même heure deux fois de suite est une redite ;
 * une heure qui change est une réponse du serveur, même si son horloge a reculé. Pour une période pas
 * encore lue, une série pas plus récente que la dernière lecture neuve sort de la réserve.
 */
export function liveReplay(stamp: number, last: number, newest: number): boolean {
  if (Number.isNaN(stamp)) return false
  if (!Number.isNaN(last)) return stamp === last
  return !Number.isNaN(newest) && stamp <= newest
}

/**
 * Échelle ronde couvrant les valeurs : pas en 1, 2, 2,5 ou 5 × 10ⁿ, bornes sur des multiples du pas, zéro
 * toujours compris. `integers` : les valeurs sont entières (un nombre d'éléments, des francs CFA) — le pas
 * ne descend alors jamais sous 1, ce qui évite les graduations « 1, 1, 1 » quand il y a peu à compter.
 */
export function liveScale(lowest: number, highest: number, integers: boolean): LiveScale {
  const lo0 = Math.min(0, Number.isFinite(lowest) ? lowest : 0)
  const hi0 = Math.max(0, Number.isFinite(highest) ? highest : 0)
  const span = hi0 - lo0
  if (!(span > 0)) return { lo: 0, hi: 1, step: 1 }
  const raw = span / 4
  let p = Math.pow(10, Math.floor(Math.log10(raw)))
  // Math.log10 arrondit parfois du mauvais côté d'une puissance de dix
  if (raw >= p * 10) p *= 10
  else if (raw < p) p /= 10
  const steps = integers && p <= 1 ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10]
  let step = (steps.find((k) => raw <= k * p * (1 + 1e-9)) ?? 10) * p
  if (integers && step < 1) step = 1
  // « || 0 » : jamais de zéro négatif dans les bornes
  return { lo: Math.floor(lo0 / step + 1e-9) * step || 0, hi: Math.ceil(hi0 / step - 1e-9) * step || 0, step }
}

/** Valeurs des graduations, de la borne basse à la borne haute ; zéro est la ligne de base, sans libellé. */
export function liveTicks(s: LiveScale): number[] {
  const out: number[] = []
  const count = Math.round((s.hi - s.lo) / s.step)
  for (let i = 0; i <= count && out.length < 12; i++) {
    // Arrondi à douze chiffres : 0,2 × 3 ne doit pas donner 0,6000000000000001
    const v = Number((s.lo + i * s.step).toPrecision(12))
    if (Math.abs(v) > s.step / 1e6) out.push(v)
  }
  return out
}

const formats = new Map<number, Intl.NumberFormat>()
const number = (digits: number) => {
  let f = formats.get(digits)
  if (!f) formats.set(digits, (f = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits })))
  return f
}
/** Décimales nécessaires pour écrire exactement les multiples de `s` (trois au plus) */
const decimals = (s: number) => {
  for (let d = 0; d < 3; d++) if (Math.abs(s * 10 ** d - Math.round(s * 10 ** d)) < 1e-6) return d
  return 3
}

/**
 * Libellé court d'une graduation : « 250 k », « 1,5 M », « 2 Md ». La précision suit le pas de l'échelle :
 * deux graduations voisines ne portent jamais le même libellé.
 */
export function liveShort(n: number, step: number): string {
  const a = Math.abs(n)
  const [unit, suffix] = a >= 1e9 ? [1e9, ' Md'] : a >= 1e6 ? [1e6, ' M'] : a >= 1e3 ? [1e3, ' k'] : [1, '']
  return liveSpaced(number(decimals(step / unit)).format(n / unit)) + suffix
}

/** Espace des milliers lisible partout : l'espace fine de fr-FR (U+202F) disparaît dans certaines polices (« 1259026 »). */
export const liveSpaced = (s: string) => s.replace(/ /g, ' ')

/**
 * Écart du moment : le cumul à l'instant présent contre celui de la période précédente au même instant.
 * `pct` (au dixième) vaut null quand il n'y avait rien à comparer.
 */
export function liveDelta(s: LiveSeries): { now: number; ref: number; diff: number; pct: number | null } {
  const now = s.now.value
  const ref = s.reference
  const diff = Math.round((now - ref) * 100) / 100 || 0
  return { now, ref, diff, pct: ref > 0 ? Math.round((diff / ref) * 1000) / 10 || 0 : null }
}

const r2 = (v: number) => Math.round(v * 100) / 100

/**
 * Chemin SVG d'une courbe lisse passant par les points, sans jamais dépasser les valeurs voisines
 * (interpolation monotone de Fritsch et Carlson) : un cumul ne redescend pas entre deux points et un
 * palier reste plat, ce qu'un lissage ordinaire ne garantit pas. Les abscisses doivent être croissantes.
 */
export function livePath(points: readonly (readonly [number, number])[]): string {
  const n = points.length
  if (!n) return ''
  let d = `M${r2(points[0][0])},${r2(points[0][1])}`
  if (n === 1) return d
  const dx: number[] = []
  const m: number[] = []
  for (let i = 0; i < n - 1; i++) {
    dx[i] = points[i + 1][0] - points[i][0]
    m[i] = dx[i] ? (points[i + 1][1] - points[i][1]) / dx[i] : 0
  }
  // Pente en chaque point : nulle à un sommet ou au bord d'un palier, sinon la moyenne des deux côtés
  const t: number[] = [m[0]]
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2
  t[n - 1] = m[n - 2]
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = 0
      t[i + 1] = 0
      continue
    }
    const a = t[i] / m[i]
    const b = t[i + 1] / m[i]
    const s = a * a + b * b
    if (s > 9) {
      const k = 3 / Math.sqrt(s)
      t[i] = k * a * m[i]
      t[i + 1] = k * b * m[i]
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const [xa, ya] = points[i]
    const [xb, yb] = points[i + 1]
    const h = dx[i] / 3
    d += `C${r2(xa + h)},${r2(ya + t[i] * h)} ${r2(xb - h)},${r2(yb - t[i + 1] * h)} ${r2(xb)},${r2(yb)}`
  }
  return d
}

/**
 * Ressort à amortissement critique (aucun rebond) : position et vitesse après `dt` secondes, en partant
 * de la position `x` et de la vitesse `v` vers la cible `to`. `w` est la pulsation (2π / temps de réponse).
 * Solution exacte : le résultat ne dépend pas de la cadence d'affichage, et une cible qui change en route
 * reprend la position et la vitesse du moment, sans à-coup.
 */
export function liveSettle(x: number, v: number, to: number, w: number, dt: number): [number, number] {
  const y = x - to
  const c = v + w * y
  const e = Math.exp(-w * dt)
  return [to + (y + c * dt) * e, (v - w * c * dt) * e]
}
