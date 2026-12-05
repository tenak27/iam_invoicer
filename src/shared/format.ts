// Formatage des montants (FCFA, sans décimales) et des dates.

export function formatNumber(n: number, decimals = 0): string {
  const fixed = Math.abs(n).toFixed(decimals)
  const [int, dec] = fixed.split('.')
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return (n < 0 ? '-' : '') + grouped + (dec ? ',' + dec : '')
}

/** Devise par défaut des montants affichés (celle de la société). */
let defaultCurrency = 'FCFA'
let defaultCurrencyWords = 'francs CFA'
export function setDefaultCurrency(currency: string, words?: string): void {
  defaultCurrency = currency || 'FCFA'
  defaultCurrencyWords = words || (defaultCurrency === 'FCFA' ? 'francs CFA' : defaultCurrency)
}

export function formatMoney(n: number, currency = defaultCurrency): string {
  return `${formatNumber(Math.round(n))} ${currency}`
}

export function formatQty(n: number): string {
  return Number.isInteger(n) ? formatNumber(n) : formatNumber(n, 2)
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

export function todayISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Texte comparable dans une recherche : minuscules, sans accents ni ligatures (« Œuvre » → « oeuvre »). */
export function searchKey(s: string): string {
  return String(s ?? '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').normalize('NFD').replace(/\p{M}/gu, '')
}

/** Comme `searchKey`, sans ponctuation : « Wi-Fi » et « wifi », « main d’œuvre » et « main-d'oeuvre » se rejoignent. */
export function searchText(s: string): string {
  return searchKey(s).replace(/[^\p{L}\p{N}\s]/gu, '')
}

/**
 * Une adresse en http (sans chiffrement) n'est acceptée que sur le réseau local : poste lui-même,
 * adresses privées, nom sans point ou en .local. Ailleurs, mots de passe et données passeraient en clair.
 */
export function plainHttpAllowed(hostname: string): boolean {
  const h = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home.arpa')) return true
  if (h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h)) return true
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
  }
  return !h.includes('.') && !h.includes(':')
}

export function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T12:00:00')
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix',
  'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf']
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt']

function below100(n: number): string {
  if (n < 20) return UNITS[n]
  const t = Math.floor(n / 10)
  let u = n % 10
  if (t === 7 || t === 9) u += 10
  if (u === 0) return t === 8 ? 'quatre-vingts' : TENS[t]
  const sep = (u === 1 || u === 11) && t !== 8 && t !== 9 ? ' et ' : '-'
  return TENS[t] + sep + UNITS[u]
}

function below1000(n: number): string {
  const h = Math.floor(n / 100)
  const r = n % 100
  if (h === 0) return below100(r)
  const head = h === 1 ? 'cent' : UNITS[h] + (r === 0 ? ' cents' : ' cent')
  return r === 0 ? head : head + ' ' + below100(r)
}

/** Nombre entier en toutes lettres (orthographe traditionnelle). */
export function numberToFrenchWords(value: number): string {
  let n = Math.round(Math.abs(value))
  if (n === 0) return 'zéro'
  const parts: string[] = []
  const scales: [number, string, string][] = [
    [1e9, 'milliard', 'milliards'],
    [1e6, 'million', 'millions']
  ]
  for (const [size, one, many] of scales) {
    const q = Math.floor(n / size)
    if (q > 0) {
      parts.push(`${below1000Big(q)} ${q > 1 ? many : one}`)
      n %= size
    }
  }
  const thousands = Math.floor(n / 1000)
  if (thousands > 0) {
    // « cent » et « vingt » ne prennent pas de s devant « mille »
    parts.push(thousands === 1 ? 'mille' : below1000(thousands).replace(/(cent|vingt)s$/, '$1') + ' mille')
    n %= 1000
  }
  if (n > 0) parts.push(below1000(n))
  return (value < 0 ? 'moins ' : '') + parts.join(' ')
}

function below1000Big(n: number): string {
  return n < 1000 ? below1000(n) : numberToFrenchWords(n)
}

export function amountInWords(n: number, currency = defaultCurrencyWords): string {
  const words = numberToFrenchWords(n)
  return words.charAt(0).toUpperCase() + words.slice(1) + ' ' + currency
}
